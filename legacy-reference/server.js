require("dotenv").config();
const express = require("express");
const cors = require("cors");
const helmet = require("helmet");
const { rateLimit } = require("express-rate-limit");
const Database = require("better-sqlite3");
const bcrypt = require("bcryptjs");
const jwt = require("jsonwebtoken");
const crypto = require("crypto");
const { buscarSimilares } = require("./vectores");

const PORT = process.env.PORT || 3000;
const SECRET = process.env.JWT_SECRET || crypto.randomBytes(32).toString("hex"); // define JWT_SECRET para que las sesiones sobrevivan reinicios
const GEMINI_KEY = process.env.GEMINI_API_KEY || "";
const MODEL = process.env.GEMINI_MODEL || "gemini-3.5-flash-lite";
const INTERACTIONS_URL = "https://generativelanguage.googleapis.com/v1beta/interactions";

// =============== 1. Base de datos (RF de datos: ids únicos, montos enteros en COP) ===============
const db = new Database(process.env.DB_FILE || "smartai.db");
db.pragma("journal_mode = WAL");
db.pragma("foreign_keys = ON");
db.exec(`
CREATE TABLE IF NOT EXISTS usuarios(
  id INTEGER PRIMARY KEY, email TEXT UNIQUE NOT NULL, nombre TEXT, hash TEXT NOT NULL,
  demo INTEGER DEFAULT 0, creado TEXT DEFAULT CURRENT_TIMESTAMP);
CREATE TABLE IF NOT EXISTS movimientos(
  id INTEGER PRIMARY KEY, usuario_id INTEGER NOT NULL REFERENCES usuarios(id) ON DELETE CASCADE,
  tipo TEXT NOT NULL CHECK(tipo IN ('ingreso','gasto')), valor INTEGER NOT NULL CHECK(valor > 0),
  moneda TEXT NOT NULL DEFAULT 'COP', fecha TEXT NOT NULL, descripcion TEXT NOT NULL,
  categoria TEXT NOT NULL, medio_pago TEXT, ficticio INTEGER DEFAULT 0);
CREATE INDEX IF NOT EXISTS ix_mov ON movimientos(usuario_id, fecha);
CREATE TABLE IF NOT EXISTS presupuestos(
  usuario_id INTEGER NOT NULL REFERENCES usuarios(id) ON DELETE CASCADE, categoria TEXT NOT NULL,
  monto INTEGER NOT NULL CHECK(monto > 0), umbral INTEGER NOT NULL DEFAULT 80 CHECK(umbral BETWEEN 1 AND 100),
  PRIMARY KEY(usuario_id, categoria));
CREATE TABLE IF NOT EXISTS metas(
  id INTEGER PRIMARY KEY, usuario_id INTEGER NOT NULL REFERENCES usuarios(id) ON DELETE CASCADE,
  nombre TEXT NOT NULL, objetivo INTEGER NOT NULL CHECK(objetivo > 0), fecha TEXT, ficticio INTEGER DEFAULT 0);
CREATE TABLE IF NOT EXISTS aportes(
  id INTEGER PRIMARY KEY, meta_id INTEGER NOT NULL REFERENCES metas(id) ON DELETE CASCADE,
  valor INTEGER NOT NULL CHECK(valor > 0), fecha TEXT NOT NULL);
`);

// =============== 2. Motor de reglas y análisis ===============
const CATS = ["Alimentación", "Transporte", "Vivienda", "Salud", "Educación", "Entretenimiento", "Servicios", "Otros"];
const RULES = {
  Alimentación: /super|mercado|restaur|almuerzo|comida|caf[eé]|domicilio|panader|[eé]xito/i,
  Transporte: /uber|taxi|bus\b|gasolina|metro|transmi|peaje|parqueadero|didi/i,
  Vivienda: /arriendo|alquiler|administraci|hipoteca|mueble/i,
  Salud: /farmacia|droguer|medic|eps\b|cl[ií]nica|dentista|salud/i,
  Educación: /matr[ií]cula|curso|libro|universidad|colegio|udemy|papeler/i,
  Entretenimiento: /cine|netflix|spotify|juego|concierto|fiesta|steam|disney/i,
  Servicios: /\bluz\b|\bagua\b|\bgas\b|internet|celular|claro|movistar|tigo|energ/i
};
const suggest = (d) => { for (const [c, r] of Object.entries(RULES)) if (r.test(d)) return c; return "Otros"; };
const pad = (n) => String(n).padStart(2, "0");
const ymd = (d) => `${d.getFullYear()}-${pad(d.getMonth() + 1)}-${pad(d.getDate())}`;
const prevYM = (ym) => { const [y, m] = ym.split("-").map(Number); return ymd(new Date(y, m - 2, 1)).slice(0, 7); };
const validYM = (s) => /^\d{4}-(0[1-9]|1[0-2])$/.test(s || "");
const validDate = (s) => /^\d{4}-\d{2}-\d{2}$/.test(s || "") && !isNaN(new Date(s + "T00:00:00"));

// IA-01 con motor vectorial propio: compara la descripción con los gastos ya categorizados del usuario.
// Aprende de sus correcciones (PATCH de categoría). Si no hay parecido suficiente, se usan las reglas.
function sugerirCategoria(uid, descripcion) {
  const docs = db.prepare("SELECT descripcion texto, categoria FROM movimientos WHERE usuario_id=? AND tipo='gasto' AND categoria<>'Otros' ORDER BY id DESC LIMIT 300").all(uid);
  const top = buscarSimilares(descripcion, docs, 3, 0.5);
  if (!top.length) return null;
  const votos = {};
  top.forEach((r) => (votos[r.categoria] = (votos[r.categoria] || 0) + r.similitud));
  const categoria = Object.entries(votos).sort((a, b) => b[1] - a[1])[0][0];
  const ref = top.find((r) => r.categoria === categoria);
  return { categoria, similitud: Math.round(ref.similitud * 100), parecido_a: ref.texto };
}

function validarMovimiento(b) {
  const valor = Number(b.valor);
  if (!["ingreso", "gasto"].includes(b.tipo)) return ["El tipo debe ser 'ingreso' o 'gasto'."];
  if (!Number.isInteger(valor) || valor <= 0) return ["El valor debe ser un entero mayor que cero (COP)."];
  if (!validDate(b.fecha)) return ["La fecha debe tener formato AAAA-MM-DD."];
  const descripcion = String(b.descripcion || "").trim().slice(0, 80);
  if (!descripcion) return ["La descripción es obligatoria."];
  let categoria = b.categoria;
  if (b.tipo === "ingreso") categoria = "Ingreso";
  else if (!categoria || categoria === "auto") categoria = suggest(descripcion);
  else if (!CATS.includes(categoria)) return [`Categoría no habilitada. Usa: ${CATS.join(", ")}.`];
  return [null, { tipo: b.tipo, valor, fecha: b.fecha, descripcion, categoria, medio_pago: b.medio_pago ? String(b.medio_pago).slice(0, 30) : null }];
}

function resumen(uid, ym) {
  const rows = db.prepare("SELECT tipo, categoria, SUM(valor) t FROM movimientos WHERE usuario_id=? AND fecha LIKE ? GROUP BY tipo, categoria").all(uid, ym + "-%");
  let ingresos = 0, gastos = 0; const por_categoria = {};
  for (const r of rows) {
    if (r.tipo === "ingreso") ingresos += r.t;
    else { gastos += r.t; por_categoria[r.categoria] = r.t; }
  }
  return { mes: ym, moneda: "COP", ingresos, gastos, diferencia: ingresos - gastos, por_categoria };
}

function alertas(uid, ym, r = resumen(uid, ym)) {
  const prev = resumen(uid, prevYM(ym)).por_categoria, out = [];
  for (const b of db.prepare("SELECT * FROM presupuestos WHERE usuario_id=?").all(uid)) {
    const gastado = b.categoria === "General" ? r.gastos : r.por_categoria[b.categoria] || 0, pc = Math.round((gastado / b.monto) * 100);
    if (pc >= 100) out.push({ nivel: "alto", mensaje: `Presupuesto ${b.categoria}: superaste el monto asignado (${pc}%).` });
    else if (pc >= b.umbral) out.push({ nivel: "medio", mensaje: `Presupuesto ${b.categoria}: llegaste al ${pc}% (umbral ${b.umbral}%).` });
  }
  for (const [k, v] of Object.entries(r.por_categoria)) {
    const pv = prev[k] || 0;
    if (pv > 0 && v > pv * 1.3) out.push({ nivel: "info", mensaje: `${k}: gastaste ${Math.round((v / pv - 1) * 100)}% más que el mes anterior. Alerta informativa; no indica fraude.` });
  }
  return out;
}

function metasDe(uid) {
  return db.prepare("SELECT * FROM metas WHERE usuario_id=? ORDER BY id").all(uid).map((m) => {
    const ahorrado = db.prepare("SELECT COALESCE(SUM(valor),0) s FROM aportes WHERE meta_id=?").get(m.id).s;
    return { ...m, ahorrado, progreso_pct: Math.round((ahorrado / m.objetivo) * 100) };
  });
}

// =============== 3. Servidor, seguridad y autenticación ===============
const app = express();
app.use(helmet({ contentSecurityPolicy: { useDefaults: true, directives: { "upgrade-insecure-requests": null } } }));
app.use(cors({ origin: process.env.CORS_ORIGIN || true }));
app.use(express.json({ limit: "100kb" }));
app.use(express.static(require("path").join(__dirname, "public"))); // sirve el frontend
const bad = (res, m, c = 400) => res.status(c).json({ error: m });
const h = (f) => (req, res, next) => Promise.resolve(f(req, res)).catch(next);
const tok = (id) => jwt.sign({ uid: id }, SECRET, { expiresIn: "8h" });
const limitAuth = rateLimit({ windowMs: 15 * 60 * 1000, limit: 30, message: { error: "Demasiados intentos. Intenta más tarde." } });
const limitIA = rateLimit({ windowMs: 60 * 1000, limit: 10, message: { error: "Demasiadas consultas a la IA. Espera un momento." } });

function auth(req, res, next) {
  try {
    req.uid = jwt.verify((req.headers.authorization || "").replace("Bearer ", ""), SECRET).uid;
    if (!db.prepare("SELECT 1 FROM usuarios WHERE id=?").get(req.uid)) throw new Error();
    next();
  } catch { bad(res, "No autorizado. Inicia sesión.", 401); }
}

app.get("/api/salud", (req, res) => res.json({ ok: true, ia: !!GEMINI_KEY }));

app.post("/api/auth/registro", limitAuth, (req, res) => {
  const { email, nombre, password } = req.body || {};
  if (!/^\S+@\S+\.\S+$/.test(email || "")) return bad(res, "Correo inválido.");
  if (String(password || "").length < 8) return bad(res, "La contraseña debe tener al menos 8 caracteres.");
  try {
    const r = db.prepare("INSERT INTO usuarios(email,nombre,hash) VALUES(?,?,?)").run(email.toLowerCase(), String(nombre || "").slice(0, 60), bcrypt.hashSync(password, 10));
    res.status(201).json({ token: tok(r.lastInsertRowid) });
  } catch { bad(res, "Ese correo ya está registrado.", 409); }
});

app.post("/api/auth/login", limitAuth, (req, res) => {
  const u = db.prepare("SELECT * FROM usuarios WHERE email=?").get(String((req.body || {}).email || "").toLowerCase());
  if (!u || !bcrypt.compareSync(String(req.body.password || ""), u.hash)) return bad(res, "Correo o contraseña incorrectos.", 401);
  res.json({ token: tok(u.id) });
});

// Modo demostración (RF-01): crea un usuario temporal con datos FICTICIOS
app.post("/api/auth/demo", limitAuth, (req, res) => {
  const id = db.prepare("INSERT INTO usuarios(email,nombre,hash,demo) VALUES(?,?,?,1)")
    .run(`demo-${crypto.randomBytes(4).toString("hex")}@demo.local`, "Usuario demo", bcrypt.hashSync(crypto.randomBytes(8).toString("hex"), 4)).lastInsertRowid;
  const cur = ymd(new Date()).slice(0, 7), prev = prevYM(cur);
  const ins = db.prepare("INSERT INTO movimientos(usuario_id,tipo,valor,fecha,descripcion,categoria,ficticio) VALUES(?,?,?,?,?,?,1)");
  [[cur, 1, "ingreso", "Salario demo", 3200000], [cur, 3, "gasto", "Arriendo apartamento", 900000], [cur, 4, "gasto", "Mercado Éxito", 310000],
   [cur, 6, "gasto", "Uber al trabajo", 85000], [cur, 8, "gasto", "Netflix y Spotify", 52000], [cur, 10, "gasto", "Farmacia", 64000],
   [cur, 12, "gasto", "Almuerzos restaurante", 240000], [cur, 15, "gasto", "Internet y celular", 130000], [cur, 18, "gasto", "Curso Udemy", 90000],
   [cur, 20, "gasto", "Cine con amigos", 70000], [prev, 1, "ingreso", "Salario demo", 3200000], [prev, 3, "gasto", "Arriendo apartamento", 900000],
   [prev, 5, "gasto", "Mercado Éxito", 250000], [prev, 9, "gasto", "Uber y gasolina", 90000], [prev, 14, "gasto", "Almuerzos restaurante", 150000],
   [prev, 20, "gasto", "Cine", 40000]
  ].forEach(([ym, d, t, desc, v]) => ins.run(id, t, v, `${ym}-${pad(d)}`, desc, t === "ingreso" ? "Ingreso" : suggest(desc)));
  const pr = db.prepare("INSERT INTO presupuestos VALUES(?,?,?,80)");
  pr.run(id, "General", 2200000); pr.run(id, "Alimentación", 500000); pr.run(id, "Entretenimiento", 100000);
  const m = db.prepare("INSERT INTO metas(usuario_id,nombre,objetivo,fecha,ficticio) VALUES(?,?,?,?,1)").run(id, "Fondo de emergencia", 2000000, cur.slice(0, 4) + "-12-31").lastInsertRowid;
  db.prepare("INSERT INTO aportes(meta_id,valor,fecha) VALUES(?,?,?)").run(m, 300000, cur + "-05");
  res.status(201).json({ token: tok(id), aviso: "Datos de demostración FICTICIOS." });
});

// =============== 4. Movimientos (RF-02 a RF-07) ===============
app.use("/api", auth);

app.get("/api/categorias", (req, res) => res.json(CATS));

app.get("/api/movimientos", (req, res) => {
  const { mes, categoria, tipo } = req.query;
  let sql = "SELECT * FROM movimientos WHERE usuario_id=?"; const p = [req.uid];
  if (mes) { if (!validYM(mes)) return bad(res, "mes debe ser AAAA-MM."); sql += " AND fecha LIKE ?"; p.push(mes + "-%"); }
  if (categoria) { sql += " AND categoria=?"; p.push(categoria); }
  if (tipo) { sql += " AND tipo=?"; p.push(tipo); }
  res.json(db.prepare(sql + " ORDER BY fecha DESC, id DESC").all(...p));
});

// Búsqueda por similitud (vectorial) entre los movimientos del usuario
app.get("/api/movimientos/similares", (req, res) => {
  const q = String(req.query.q || "").trim().slice(0, 100);
  if (!q) return bad(res, "Escribe qué quieres buscar.");
  const docs = db.prepare("SELECT id, fecha, descripcion texto, categoria, tipo, valor FROM movimientos WHERE usuario_id=? ORDER BY fecha DESC LIMIT 500").all(req.uid);
  res.json(buscarSimilares(q, docs, 8).map((r) => ({ id: r.id, fecha: r.fecha, descripcion: r.texto, categoria: r.categoria, tipo: r.tipo, valor: r.valor, similitud_pct: Math.round(r.similitud * 100) })));
});

app.post("/api/movimientos", (req, res) => {
  const [err, m] = validarMovimiento(req.body || {});
  if (err) return bad(res, err);
  const auto = m.tipo === "gasto" && (!req.body.categoria || req.body.categoria === "auto");
  const sug = auto ? sugerirCategoria(req.uid, m.descripcion) : null;
  if (sug) m.categoria = sug.categoria;
  const r = db.prepare("INSERT INTO movimientos(usuario_id,tipo,valor,fecha,descripcion,categoria,medio_pago) VALUES(?,?,?,?,?,?,?)").run(req.uid, m.tipo, m.valor, m.fecha, m.descripcion, m.categoria, m.medio_pago);
  res.status(201).json({ id: r.lastInsertRowid, ...m, moneda: "COP", categoria_sugerida: auto, metodo: auto ? (sug ? "vectorial" : "reglas") : "manual", ...(sug ? { similitud: sug.similitud, parecido_a: sug.parecido_a } : {}) });
});

app.put("/api/movimientos/:id", (req, res) => {
  const [err, m] = validarMovimiento(req.body || {});
  if (err) return bad(res, err);
  const r = db.prepare("UPDATE movimientos SET tipo=?,valor=?,fecha=?,descripcion=?,categoria=?,medio_pago=? WHERE id=? AND usuario_id=?").run(m.tipo, m.valor, m.fecha, m.descripcion, m.categoria, m.medio_pago, req.params.id, req.uid);
  r.changes ? res.json({ id: Number(req.params.id), ...m }) : bad(res, "Movimiento no encontrado.", 404);
});

app.patch("/api/movimientos/:id/categoria", (req, res) => { // corrección manual (RF-07)
  const c = (req.body || {}).categoria;
  if (!CATS.includes(c)) return bad(res, `Categoría no habilitada. Usa: ${CATS.join(", ")}.`);
  const r = db.prepare("UPDATE movimientos SET categoria=? WHERE id=? AND usuario_id=? AND tipo='gasto'").run(c, req.params.id, req.uid);
  r.changes ? res.json({ ok: true, categoria: c }) : bad(res, "Gasto no encontrado.", 404);
});

app.delete("/api/movimientos/:id", (req, res) => {
  const r = db.prepare("DELETE FROM movimientos WHERE id=? AND usuario_id=?").run(req.params.id, req.uid);
  r.changes ? res.status(204).end() : bad(res, "Movimiento no encontrado.", 404);
});

// =============== 5. Resumen, alertas y exportación (RF-08, 09, 11, 12, 18) ===============
app.get("/api/resumen", (req, res) => {
  const ym = req.query.mes || ymd(new Date()).slice(0, 7);
  if (!validYM(ym)) return bad(res, "mes debe ser AAAA-MM.");
  const r = resumen(req.uid, ym);
  res.json({ ...r, alertas: alertas(req.uid, ym, r) });
});

app.get("/api/exportar", (req, res) => {
  const ym = req.query.mes || ymd(new Date()).slice(0, 7);
  if (!validYM(ym)) return bad(res, "mes debe ser AAAA-MM.");
  const r = resumen(req.uid, ym), ms = db.prepare("SELECT * FROM movimientos WHERE usuario_id=? AND fecha LIKE ? ORDER BY fecha").all(req.uid, ym + "-%");
  const q = (s) => `"${String(s).replace(/"/g, '""')}"`;
  const csv = [["Resumen", ym], ["Ingresos", r.ingresos], ["Gastos", r.gastos], ["Diferencia", r.diferencia], [], ["fecha", "tipo", "categoria", "descripcion", "valor_COP"],
    ...ms.map((m) => [m.fecha, m.tipo, m.categoria, q(m.descripcion), m.valor])].map((x) => x.join(",")).join("\n");
  res.set({ "Content-Type": "text/csv; charset=utf-8", "Content-Disposition": `attachment; filename="resumen-${ym}.csv"` }).send("\ufeff" + csv);
});

// =============== 6. Presupuestos (RF-10 a RF-12) ===============
app.get("/api/presupuestos", (req, res) => {
  const ym = req.query.mes || ymd(new Date()).slice(0, 7), r = resumen(req.uid, ym);
  res.json(db.prepare("SELECT categoria, monto, umbral FROM presupuestos WHERE usuario_id=?").all(req.uid).map((b) => {
    const gastado = b.categoria === "General" ? r.gastos : r.por_categoria[b.categoria] || 0;
    return { ...b, gastado, ejecucion_pct: Math.round((gastado / b.monto) * 100) };
  }));
});

app.put("/api/presupuestos/:categoria", (req, res) => {
  const { categoria } = req.params, monto = Number(req.body.monto), umbral = Number(req.body.umbral ?? 80);
  if (!["General", ...CATS].includes(categoria)) return bad(res, "Categoría no habilitada.");
  if (!Number.isInteger(monto) || monto <= 0) return bad(res, "El monto debe ser un entero mayor que cero.");
  if (!Number.isInteger(umbral) || umbral < 1 || umbral > 100) return bad(res, "El umbral debe estar entre 1 y 100.");
  db.prepare("INSERT INTO presupuestos VALUES(?,?,?,?) ON CONFLICT(usuario_id,categoria) DO UPDATE SET monto=excluded.monto, umbral=excluded.umbral").run(req.uid, categoria, monto, umbral);
  res.json({ categoria, monto, umbral });
});

app.delete("/api/presupuestos/:categoria", (req, res) => {
  db.prepare("DELETE FROM presupuestos WHERE usuario_id=? AND categoria=?").run(req.uid, req.params.categoria);
  res.status(204).end();
});

// =============== 7. Metas de ahorro (RF-13, RF-14) ===============
app.get("/api/metas", (req, res) => res.json(metasDe(req.uid)));

app.post("/api/metas", (req, res) => {
  const objetivo = Number(req.body.objetivo), nombre = String(req.body.nombre || "").trim().slice(0, 60), fecha = req.body.fecha || null;
  if (!nombre) return bad(res, "El nombre es obligatorio.");
  if (!Number.isInteger(objetivo) || objetivo <= 0) return bad(res, "El objetivo debe ser un entero mayor que cero.");
  if (fecha && !validDate(fecha)) return bad(res, "La fecha debe tener formato AAAA-MM-DD.");
  const r = db.prepare("INSERT INTO metas(usuario_id,nombre,objetivo,fecha) VALUES(?,?,?,?)").run(req.uid, nombre, objetivo, fecha);
  res.status(201).json({ id: r.lastInsertRowid, nombre, objetivo, fecha, ahorrado: 0, progreso_pct: 0 });
});

app.post("/api/metas/:id/aportes", (req, res) => {
  const valor = Number(req.body.valor);
  if (!Number.isInteger(valor) || valor <= 0) return bad(res, "El aporte debe ser un entero mayor que cero.");
  if (!db.prepare("SELECT 1 FROM metas WHERE id=? AND usuario_id=?").get(req.params.id, req.uid)) return bad(res, "Meta no encontrada.", 404);
  db.prepare("INSERT INTO aportes(meta_id,valor,fecha) VALUES(?,?,?)").run(req.params.id, valor, ymd(new Date()));
  res.status(201).json(metasDe(req.uid).find((m) => m.id == req.params.id));
});

app.delete("/api/metas/:id", (req, res) => {
  const r = db.prepare("DELETE FROM metas WHERE id=? AND usuario_id=?").run(req.params.id, req.uid);
  r.changes ? res.status(204).end() : bad(res, "Meta no encontrada.", 404);
});

// =============== 8. IA con Gemini (la clave vive solo en el servidor) ===============
const SYS = `Eres Bancolombia Smart AI, un asistente financiero educativo (prototipo académico independiente, NO oficial).
Reglas: usa SOLO los datos JSON entregados; no inventes saldos, movimientos, ingresos ni obligaciones; si faltan datos, dilo y evita conclusiones.
Explica en lenguaje sencillo en qué datos se basa cada recomendación. Son recomendaciones educativas: no prometas rendimientos ni resultados, no des asesoría financiera regulada y no sugieras operaciones riesgosas.
Las variaciones inusuales son alertas informativas: nunca afirmes que son fraude. No pidas claves, OTP ni credenciales. No ejecutas pagos ni modificas movimientos.
Responde en español, breve y claro.`;

function extractText(d) {
  if (typeof d.output_text === "string" && d.output_text.trim()) return d.output_text.trim();
  if (Array.isArray(d.outputs)) {
    const t = d.outputs.filter((o) => o.type !== "thought").map((o) => o.text || o.content?.text || "").filter(Boolean);
    if (t.length) return t.join("\n").trim();
  }
  if (Array.isArray(d.steps)) {
    const t = [];
    for (const s of d.steps.filter((s) => s.type === "model_output" || s.role === "model" || s.type === "text")) {
      if (typeof s.text === "string") t.push(s.text);
      if (Array.isArray(s.content)) s.content.forEach((p) => { if (p.type !== "thought" && typeof p.text === "string") t.push(p.text); });
      else if (typeof s.content?.text === "string") t.push(s.content.text);
    }
    if (t.length) return t.join("\n").trim();
  }
  return null;
}

async function gemini(input) {
  if (!GEMINI_KEY) { const e = new Error("La IA no está configurada en el servidor (falta GEMINI_API_KEY). Las alertas por reglas siguen disponibles."); e.status = 503; throw e; }
  const r = await fetch(INTERACTIONS_URL, { method: "POST", headers: { "Content-Type": "application/json", "x-goog-api-key": GEMINI_KEY }, body: JSON.stringify({ model: MODEL, input }) });
  const d = await r.json();
  if (!r.ok) { const e = new Error(d.error?.message || `Error HTTP ${r.status}`); e.status = 502; throw e; }
  const t = extractText(d);
  if (!t) { const e = new Error("La IA devolvió una respuesta vacía."); e.status = 502; throw e; }
  return t;
}

function contexto(uid, ym) { // datos calculados por el servidor: la IA solo redacta sobre ellos (RNF-10)
  const r = resumen(uid, ym);
  return {
    periodo: ym, moneda: "COP", datos_ficticios: !!db.prepare("SELECT 1 FROM movimientos WHERE usuario_id=? AND ficticio=1").get(uid),
    ingresos: r.ingresos, gastos: r.gastos, diferencia: r.diferencia, gastos_por_categoria: r.por_categoria,
    gastos_mes_anterior_por_categoria: resumen(uid, prevYM(ym)).por_categoria,
    presupuestos: db.prepare("SELECT categoria, monto, umbral FROM presupuestos WHERE usuario_id=?").all(uid).map((b) => ({ ...b, gastado: b.categoria === "General" ? r.gastos : r.por_categoria[b.categoria] || 0 })),
    metas: metasDe(uid).map((m) => ({ nombre: m.nombre, objetivo: m.objetivo, ahorrado: m.ahorrado, fecha: m.fecha })),
    alertas_calculadas: alertas(uid, ym, r).map((a) => a.mensaje),
    movimientos: db.prepare("SELECT fecha, descripcion, tipo, categoria, valor FROM movimientos WHERE usuario_id=? AND fecha LIKE ? ORDER BY fecha DESC LIMIT 40").all(uid, ym + "-%")
  };
}

app.post("/api/ia/consulta", limitIA, h(async (req, res) => {
  const pregunta = String((req.body || {}).pregunta || "").trim().slice(0, 500), ym = req.body.mes || ymd(new Date()).slice(0, 7);
  if (!pregunta) return bad(res, "Escribe una pregunta.");
  if (!validYM(ym)) return bad(res, "mes debe ser AAAA-MM.");
  const ctx = contexto(req.uid, ym);
  const respuesta = await gemini(`${SYS}\n\nDATOS DEL USUARIO (JSON):\n${JSON.stringify(ctx)}\n\nPREGUNTA: ${pregunta}`);
  res.json({ respuesta, datos_usados: { periodo: ym, movimientos: ctx.movimientos.length, presupuestos: ctx.presupuestos.length, metas: ctx.metas.length }, aviso: "Orientación educativa; no sustituye asesoría profesional." });
}));

app.post("/api/ia/clasificar", limitIA, h(async (req, res) => { // IA-01: reclasifica gastos en "Otros"
  const t = db.prepare("SELECT id, descripcion FROM movimientos WHERE usuario_id=? AND tipo='gasto' AND categoria='Otros' LIMIT 50").all(req.uid);
  if (!t.length) return res.json({ reclasificados: 0 });
  const txt = await gemini(`Clasifica cada gasto en una de estas categorías: ${CATS.join(", ")}. Responde SOLO un JSON {"id":"categoría"} sin markdown.\n${JSON.stringify(t)}`);
  let j; try { j = JSON.parse(txt.replace(/```json|```/g, "").trim()); } catch { return bad(res, "La IA no devolvió un JSON válido.", 502); }
  const up = db.prepare("UPDATE movimientos SET categoria=? WHERE id=? AND usuario_id=?"); let n = 0;
  for (const m of t) if (CATS.includes(j[m.id]) && j[m.id] !== "Otros") { up.run(j[m.id], m.id, req.uid); n++; }
  res.json({ reclasificados: n });
}));

// =============== 9. Privacidad: consultar y eliminar datos (CA-13) ===============
app.delete("/api/datos", (req, res) => {
  for (const t of ["movimientos", "presupuestos", "metas"]) db.prepare(`DELETE FROM ${t} WHERE usuario_id=?`).run(req.uid);
  res.status(204).end();
});
app.delete("/api/cuenta", (req, res) => { db.prepare("DELETE FROM usuarios WHERE id=?").run(req.uid); res.status(204).end(); });

app.use("/api", (req, res) => bad(res, "Ruta no encontrada.", 404));
app.use((err, req, res, next) => {
  if (err.type === "entity.parse.failed") return bad(res, "JSON inválido.");
  if (!err.status) console.error(err);
  bad(res, err.status ? err.message : "Error interno del servidor.", err.status || 500);
});

if (require.main === module) app.listen(PORT, () => console.log(`Bancolombia Smart AI - abre http://localhost:${PORT} (IA: ${GEMINI_KEY ? "activa" : "sin configurar"})`));
module.exports = app;
