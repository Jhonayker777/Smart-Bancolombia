const CATS = ["Alimentación", "Transporte", "Vivienda", "Salud", "Educación", "Entretenimiento", "Servicios", "Otros"];
const $ = (id) => document.getElementById(id);
const esc = (s) => String(s).replace(/[&<>"']/g, (c) => ({ "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;", "'": "&#39;" }[c]));
const fmt = (n) => new Intl.NumberFormat("es-CO", { style: "currency", currency: "COP", maximumFractionDigits: 0 }).format(n);
const pad = (n) => String(n).padStart(2, "0");
const ymd = (d) => `${d.getFullYear()}-${pad(d.getMonth() + 1)}-${pad(d.getDate())}`;
const month = () => $("month").value;

let token = "", IA = false, IS_ADMIN = false, tokenExpiryTimer = null;
try { token = sessionStorage.getItem("bsai_token") || ""; } catch {}

// ---------- Cliente de la API ----------
// Live Server local (puerto 5500) consume Spring Boot en 8080; dentro de Spring se usa la misma origen.
const API_BASE_URL = window.SMARTAI_API_BASE_URL || ((location.port === "5500" || location.port === "5501") ? "http://localhost:8080/api" : "/api");
async function api(path, opt = {}) {
  const r = await fetch(API_BASE_URL + path, {
    method: opt.method || "GET",
    headers: { "Content-Type": "application/json", ...(token ? { Authorization: "Bearer " + token } : {}) },
    body: opt.body ? JSON.stringify(opt.body) : undefined
  });
  if (r.status === 401 && token) { logout("Tu sesión expiró. Inicia sesión nuevamente."); throw new Error("Tu sesión expiró. Inicia sesión nuevamente."); }
  if (r.status === 204) return null;
  const d = (r.headers.get("content-type") || "").includes("json") ? await r.json() : await r.text();
  if (!r.ok) throw new Error(d.error || "Error " + r.status);
  return d;
}
function msg(text, err) { $("msg").textContent = text; $("msg").className = "msg" + (err ? " err" : ""); }

// ---------- Sesión ----------
function setToken(t) {
  token = t || "";
  if (tokenExpiryTimer) { clearTimeout(tokenExpiryTimer); tokenExpiryTimer = null; }
  try { token ? sessionStorage.setItem("bsai_token", token) : sessionStorage.removeItem("bsai_token"); } catch {}
  if (token) {
    try {
      const payload = JSON.parse(atob(token.split(".")[1].replace(/-/g, "+").replace(/_/g, "/")));
      const remaining = Number(payload.exp) * 1000 - Date.now();
      if (!Number.isFinite(remaining) || remaining <= 0) {
        logout("Tu sesión expiró. Inicia sesión nuevamente.");
      } else {
        tokenExpiryTimer = setTimeout(() => logout("Tu sesión expiró. Inicia sesión nuevamente."), Math.min(remaining, 2147483647));
      }
    } catch {
      logout("No se pudo validar tu sesión. Inicia sesión nuevamente.");
    }
  }
}
function showApp(on) { $("auth").classList.toggle("hidden", on); $("app").classList.toggle("hidden", !on); }
function logout(reason = "") {
  setToken("");
  IA = false;
  IS_ADMIN = false;
  showApp(false);
  if ($("a-msg")) {
    $("a-msg").textContent = reason;
    $("a-msg").className = reason ? "msg err" : "msg";
  }
}

async function login(path, body) {
  $("a-msg").textContent = "";
  try {
    const d = await api(path, { method: "POST", body });
    setToken(d.token); await start();
  } catch (e) { $("a-msg").textContent = e.message; $("a-msg").className = "msg err"; }
}
const creds = () => ({ email: $("a-email").value.trim(), password: $("a-pass").value });
$("auth-form").onsubmit = (e) => { e.preventDefault(); login("/auth/login", creds()); };
$("a-reg").onclick = () => login("/auth/registro", creds());
$("a-demo").onclick = () => login("/auth/demo", {});
$("logout").onclick = () => logout();

async function start() {
  showApp(true);
  try {
    IA = (await api("/salud")).ia;
    IS_ADMIN = (await api("/conocimientos/permisos")).administrador === true;
    $("k-form").classList.toggle("hidden", !IS_ADMIN);
    $("k-import-form").classList.toggle("hidden", !IS_ADMIN);
    $("connection-status").textContent = IA ? "IA activa" : "IA no configurada en el servidor";
    $("connection-status").className = "status " + (IA ? "on" : "off");
    $("prompt-input").disabled = $("send-btn").disabled = !IA;
  } catch {}
  refresh();
}

// ---------- Carga y dibujo ----------
async function refresh() {
  try {
    const ym = month(), fc = $("f-cat").value, ft = $("f-type").value;
    const q = `/movimientos?mes=${ym}` + (fc ? "&categoria=" + encodeURIComponent(fc) : "") + (ft ? "&tipo=" + ft : "");
    const [r, ms, bs, gs] = await Promise.all([api("/resumen?mes=" + ym), api(q), api("/presupuestos?mes=" + ym), api("/metas")]);
    drawSummary(r); drawMovs(ms); drawBudgets(bs); drawGoals(gs);
  } catch (e) { msg(e.message, true); }
}

function drawSummary(r) {
  $("c-inc").textContent = fmt(r.ingresos); $("c-exp").textContent = fmt(r.gastos); $("c-dif").textContent = fmt(r.diferencia);
  const rows = Object.entries(r.por_categoria).sort((a, b) => b[1] - a[1]);
  $("chart").innerHTML = rows.length
    ? rows.map(([k, v]) => `<div class="bar-row"><span>${esc(k)}</span><div class="track"><div class="fill" style="width:${(v / r.gastos) * 100}%"></div></div><span class="amt">${fmt(v)} (${Math.round((v / r.gastos) * 100)}%)</span></div>`).join("")
    : `<p class="msg">Aún no hay gastos en este periodo. Registra uno en Movimientos.</p>`;
  const cls = { alto: "bad", medio: "warn", info: "" };
  $("alerts").innerHTML = r.alertas.length ? r.alertas.map((a) => `<li class="${cls[a.nivel]}">${esc(a.mensaje)}</li>`).join("") : `<li class="ok">Sin alertas en este periodo.</li>`;
}

function drawMovs(ms) {
  $("list").innerHTML = ms.length
    ? ms.map((m) => `<div class="row"><span>${m.fecha}</span><span>${esc(m.descripcion)}${m.ficticio ? '<span class="tag">ficticio</span>' : ""}${m.medio_pago ? ` <small>· ${esc(m.medio_pago)}</small>` : ""}</span>
      ${m.tipo === "gasto" ? `<select data-cat="${m.id}" aria-label="Categoría">${CATS.map((c) => `<option ${c === m.categoria ? "selected" : ""}>${c}</option>`).join("")}</select>` : "<span>Ingreso</span>"}
      <span class="val ${m.tipo === "ingreso" ? "in" : ""}">${m.tipo === "ingreso" ? "+" : "-"}${fmt(m.valor)}</span>
      <button data-del="${m.id}" title="Eliminar" aria-label="Eliminar">✕</button></div>`).join("")
    : `<p class="msg">No hay movimientos con estos filtros.</p>`;
}

function drawBudgets(bs) {
  $("budgets").innerHTML = bs.length
    ? bs.map((b) => {
        const cls = b.ejecucion_pct >= 100 ? "bad" : b.ejecucion_pct >= b.umbral ? "warn" : "ok";
        return `<div class="item"><div class="head"><strong>${esc(b.categoria)}</strong><span>${fmt(b.gastado)} de ${fmt(b.monto)} (${b.ejecucion_pct}%)</span></div>
          <div class="track"><div class="fill ${cls}" style="width:${Math.min(b.ejecucion_pct, 100)}%"></div></div>
          <div class="act"><small>Alerta al ${b.umbral}%</small><button class="mini" data-bdel="${esc(b.categoria)}">Eliminar</button></div></div>`;
      }).join("")
    : `<p class="msg">Crea un presupuesto general o por categoría para comparar tus gastos.</p>`;
}

function drawGoals(gs) {
  $("goals").innerHTML = gs.length
    ? gs.map((g) => `<div class="item"><div class="head"><strong>${esc(g.nombre)}${g.ficticio ? '<span class="tag">ficticio</span>' : ""}</strong><span>${fmt(g.ahorrado)} de ${fmt(g.objetivo)} (${g.progreso_pct}%)${g.fecha ? " · meta: " + g.fecha : ""}</span></div>
      <div class="track"><div class="fill ok" style="width:${Math.min(g.progreso_pct, 100)}%"></div></div>
      <div class="act"><input type="number" min="1" placeholder="Aporte en COP" id="a-${g.id}" /><button data-add="${g.id}">Registrar aporte</button><button class="mini" data-gdel="${g.id}">Eliminar</button></div></div>`).join("")
    : `<p class="msg">Crea una meta de ahorro con monto objetivo y fecha estimada.</p>`;
}

// ---------- Acciones ----------
async function run(fn) { try { await fn(); await refresh(); } catch (e) { msg(e.message, true); } }

document.querySelectorAll(".tab").forEach((t) => (t.onclick = () => {
  document.querySelectorAll(".tab").forEach((x) => x.classList.toggle("active", x === t));
  document.querySelectorAll(".panel").forEach((p) => p.classList.toggle("active", p.id === "tab-" + t.dataset.tab));
  if (t.dataset.tab === "conocimientos") loadKnowledge();
}));
$("month").onchange = $("f-cat").onchange = $("f-type").onchange = refresh;

$("mov-form").onsubmit = (e) => {
  e.preventDefault();
  run(async () => {
    const d = await api("/movimientos", { method: "POST", body: { tipo: $("m-type").value, valor: $("m-val").value, fecha: $("m-date").value, descripcion: $("m-desc").value, categoria: $("m-cat").value, medio_pago: $("m-pay").value } });
    const why = d.metodo === "vectorial" ? ` (sugerida por similitud del ${d.similitud}% con "${d.parecido_a}"; puedes cambiarla)` : d.metodo === "reglas" ? " (sugerida por reglas; puedes cambiarla)" : "";
    msg(d.tipo === "gasto" ? `Gasto registrado en "${d.categoria}"${why}.` : "Ingreso registrado.");
    $("m-val").value = ""; $("m-desc").value = "";
  });
};
$("list").onchange = (e) => { const id = e.target.dataset.cat; if (id) run(() => api(`/movimientos/${id}/categoria`, { method: "PATCH", body: { categoria: e.target.value } })); };
$("list").onclick = (e) => { const id = e.target.dataset.del; if (id) run(() => api("/movimientos/" + id, { method: "DELETE" })); };

$("b-form").onsubmit = (e) => {
  e.preventDefault();
  run(async () => { await api("/presupuestos/" + encodeURIComponent($("b-cat").value), { method: "PUT", body: { monto: $("b-amt").value, umbral: $("b-th").value } }); $("b-amt").value = ""; });
};
$("budgets").onclick = (e) => { const k = e.target.dataset.bdel; if (k) run(() => api("/presupuestos/" + encodeURIComponent(k), { method: "DELETE" })); };

$("g-form").onsubmit = (e) => {
  e.preventDefault();
  run(async () => { await api("/metas", { method: "POST", body: { nombre: $("g-name").value, objetivo: $("g-target").value, fecha: $("g-date").value } }); $("g-name").value = ""; $("g-target").value = ""; });
};
$("goals").onclick = (e) => {
  const d = e.target.dataset;
  if (d.add) run(() => api(`/metas/${d.add}/aportes`, { method: "POST", body: { valor: $("a-" + d.add).value } }));
  if (d.gdel) run(() => api("/metas/" + d.gdel, { method: "DELETE" }));
};

$("export").onclick = async () => {
  try {
    const csv = await api("/exportar?mes=" + month());
    const a = document.createElement("a");
    a.href = URL.createObjectURL(new Blob(["\ufeff" + csv], { type: "text/csv" }));
    a.download = `resumen-${month()}.csv`; a.click();
  } catch (e) { msg(e.message, true); }
};

$("wipe").onclick = () => {
  if (confirm("¿Eliminar todos tus movimientos, presupuestos y metas?")) run(async () => { await api("/datos", { method: "DELETE" }); msg("Tus datos fueron eliminados."); });
};

$("ai-classify").onclick = () => run(async () => {
  msg("Clasificando con IA...");
  const d = await api("/ia/clasificar", { method: "POST", body: {} });
  msg(`La IA reclasificó ${d.reclasificados} movimiento(s). Puedes corregir cualquiera en la lista.`);
});

// ---------- Búsqueda por similitud (motor vectorial del servidor) ----------
$("s-form").onsubmit = async (e) => {
  e.preventDefault();
  const q = $("s-q").value.trim();
  if (!q) { $("s-res").innerHTML = ""; return; }
  try {
    const rs = await api("/movimientos/similares?q=" + encodeURIComponent(q));
    $("s-res").innerHTML = rs.length
      ? rs.map((r) => `<div class="item"><div class="head"><strong>${esc(r.descripcion)}</strong><span>Similitud: ${r.similitud_pct}%</span></div><small>${r.fecha} · ${esc(r.categoria)} · ${r.tipo === "ingreso" ? "+" : "-"}${fmt(r.valor)}</small></div>`).join("")
      : `<p class="msg">Sin coincidencias para "${esc(q)}".</p>`;
  } catch (err) { msg(err.message, true); }
};

// ---------- Asistente IA ----------
// Renderizador Markdown limitado y seguro: primero escapa HTML y luego aplica formato básico.
function renderChatMarkdown(value) {
  const source = String(value ?? "").replace(/\r\n?/g, "\n");
  const inline = (text) => {
    let html = esc(text);
    const code = [];
    html = html.replace(/\`([^\`\n]+)\`/g, (_, value) => {
      const key = code.length;
      code.push("<code>" + value + "</code>");
      return "@@CODE" + key + "@@";
    });
    html = html
      .replace(/\*\*(.+?)\*\*/g, "<strong>$1</strong>")
      .replace(/(^|[\s(])\*([^*\n]+)\*(?=$|[\s).,!?:;])/g, "$1<em>$2</em>")
      .replace(/(^|[\s(])_([^_\n]+)_(?=$|[\s).,!?:;])/g, "$1<em>$2</em>");
    return html.replace(/@@CODE(\d+)@@/g, (_, index) => code[Number(index)]);
  };
  const lines = source.split("\n");
  const out = [];
  let paragraph = [], listType = null;
  const closeList = () => {
    if (listType) { out.push(listType === "ol" ? "</ol>" : "</ul>"); listType = null; }
  };
  const flushParagraph = () => {
    if (paragraph.length) { out.push("<p>" + paragraph.map(inline).join("<br>") + "</p>"); paragraph = []; }
  };
  for (const line of lines) {
    const trimmed = line.trim();
    if (!trimmed) { flushParagraph(); closeList(); continue; }
    const heading = trimmed.match(/^(#{1,3})\s+(.+)$/);
    const numbered = trimmed.match(/^\d+[.)]\s+(.+)$/);
    const bullet = trimmed.match(/^[-•]\s+(.+)$/);
    if (heading) {
      flushParagraph(); closeList();
      const level = Math.min(heading[1].length + 2, 4);
      out.push("<h" + level + ">" + inline(heading[2]) + "</h" + level + ">");
    } else if (numbered || bullet) {
      flushParagraph();
      const wanted = numbered ? "ol" : "ul";
      if (listType !== wanted) { closeList(); out.push(wanted === "ol" ? "<ol>" : "<ul>"); listType = wanted; }
      out.push("<li>" + inline((numbered || bullet)[1]) + "</li>");
    } else { closeList(); paragraph.push(trimmed); }
  }
  flushParagraph(); closeList();
  return out.join("");
}

function appendMessage(role, text) {
  const div = document.createElement("div");
  div.className = `message ${role}`;
  if (role === "model") {
    div.innerHTML = renderChatMarkdown(text);
  } else {
    div.textContent = text;
  }
  $("chat-history").appendChild(div);
  $("chat-history").scrollTop = $("chat-history").scrollHeight;
  return div;
}
async function send(q) {
  appendMessage("user", q); $("prompt-input").value = "";
  $("prompt-input").disabled = $("send-btn").disabled = true;
  const wait = appendMessage("system", "Analizando tus datos...");
  try {
    const d = await api("/ia/consulta", { method: "POST", body: { pregunta: q, mes: month() } });
    wait.remove(); appendMessage("model", d.respuesta);
    appendMessage("system", `Datos usados: ${d.datos_usados.movimientos} movimientos, ${d.datos_usados.presupuestos} presupuestos, ${d.datos_usados.metas} metas y ${d.datos_usados.conceptos_globales ?? 0} conceptos de la biblioteca global (${d.datos_usados.periodo}).`);
  } catch (e) { wait.remove(); appendMessage("error", e.message); }
  finally { $("prompt-input").disabled = $("send-btn").disabled = !IA; $("prompt-input").focus(); }
}
$("chat-form").onsubmit = (e) => { e.preventDefault(); const q = $("prompt-input").value.trim(); if (q && IA) send(q); };
$("prompt-input").addEventListener("keydown", (e) => { if (e.key === "Enter" && !e.shiftKey) { e.preventDefault(); $("chat-form").dispatchEvent(new Event("submit")); } });
document.querySelectorAll("[data-q]").forEach((b) => (b.onclick = () => IA ? send(b.dataset.q) : appendMessage("error", "La IA no está configurada en el servidor (falta GEMINI_API_KEY).")));


// ---------- Biblioteca vectorial GLOBAL (PostgreSQL + pgvector) ----------
async function loadKnowledge() {
  try {
    const [stats, items] = await Promise.all([
      api("/conocimientos/estadisticas"),
      api("/conocimientos?limit=100")
    ]);
    $("k-total").textContent = stats.total ?? 0;
    $("k-valid").textContent = stats.vectores_validos ?? 0;
    $("k-dimensions").textContent = 768;
    $("k-list").innerHTML = items.length ? items.map((item) => `
      <article class="item knowledge-item">
        <div class="head"><strong>${esc(item.titulo)}</strong><span>${item.dimensiones}D · ${esc(item.modelo)}</span></div>
        <p>${esc(item.contenido)}</p>
        <small>Actualizado: ${esc(item.actualizado || item.creado || "")}</small>
        <div class="act">
          ${IS_ADMIN ? `<button type="button" class="ghost" data-k-vector="${item.id}">Ver vector</button><button type="button" class="mini" data-k-delete="${item.id}" title="Eliminar de la biblioteca global">Eliminar</button>` : `<small>Solo lectura</small>`}
        </div>
        <details id="k-vector-${item.id}" class="vector-details"><summary>Vector de 768 dimensiones</summary><pre id="k-vector-values-${item.id}">Pulsa “Ver vector” para cargar los valores.</pre></details>
      </article>`).join("") : `<p class="msg">La biblioteca está vacía. Agrega el primer concepto para generar su embedding.</p>`;
  } catch (e) {
    $("k-msg").textContent = e.message;
    $("k-msg").className = "msg err";
  }
}

$("k-form").onsubmit = async (e) => {
  e.preventDefault();
  const button = $("k-save");
  button.disabled = true;
  $("k-msg").textContent = "Generando embedding y guardando en PostgreSQL...";
  $("k-msg").className = "msg";
  try {
    const saved = await api("/conocimientos", { method: "POST", body: {
      titulo: $("k-title").value.trim(),
      contenido: $("k-content").value.trim()
    }});
    $("k-msg").textContent = `Concepto #${saved.id} vectorizado y guardado (${saved.dimensiones} dimensiones). La biblioteca es global.`;
    $("k-msg").className = "msg";
    $("k-title").value = "";
    $("k-content").value = "";
    await loadKnowledge();
  } catch (e) {
    $("k-msg").textContent = e.message;
    $("k-msg").className = "msg err";
  } finally { button.disabled = false; }
};

$("k-import-form").onsubmit = async (e) => {
  e.preventDefault();
  const file = $("k-csv").files[0];
  if (!file) return;
  const button = $("k-import-button");
  const output = $("k-import-results");
  button.disabled = true;
  output.innerHTML = '<p class="msg">Procesando registros secuencialmente y generando embeddings con Gemini. No cierres esta página.</p>';
  try {
    const form = new FormData();
    form.append("archivo", file);
    const response = await fetch(API_BASE_URL + "/conocimientos/importar", {
      method: "POST",
      headers: token ? { Authorization: "Bearer " + token } : {},
      body: form
    });
    const result = await response.json();
    if (!response.ok) throw new Error(result.error || result.message || "No fue posible importar el CSV.");
    const details = (result.resultados || []).map((item) => `
      <div class="item">
        <div class="head"><strong>Fila ${item.fila}: ${esc(item.titulo || "(sin título)")}</strong><span class="${item.estado === "importado" ? "import-ok" : "import-error"}">${item.estado === "importado" ? "Importado" : "Error"}</span></div>
        ${item.estado === "error" ? `<small>${esc(item.mensaje)}</small>` : `<small>Concepto #${item.id}</small>`}
      </div>`).join("");
    output.innerHTML = `
      <p class="msg">Importación terminada: ${result.exitosos} exitosos y ${result.fallidos} fallidos de ${result.total} registros.</p>
      ${details}`;
    $("k-csv").value = "";
    await loadKnowledge();
  } catch (error) {
    output.innerHTML = `<p class="msg err">${esc(error.message)}</p>`;
  } finally {
    button.disabled = false;
  }
};

$("k-search-form").onsubmit = async (e) => {
  e.preventDefault();
  const query = $("k-query").value.trim();
  if (!query) return;
  $("k-results").innerHTML = `<p class="msg">Generando embedding de consulta y buscando en pgvector...</p>`;
  try {
    const results = await api("/conocimientos/buscar", { method: "POST", body: {
      consulta: query, limite: Number($("k-limit").value)
    }});
    $("k-results").innerHTML = results.length ? results.map((r) => `
      <article class="item">
        <div class="head"><strong>${esc(r.titulo)}</strong><span>Similitud: ${r.similitud_pct}%</span></div>
        <p>${esc(r.contenido)}</p>
        <small>${esc(r.modelo)}</small>
      </article>`).join("") : `<p class="msg">No hay conceptos similares. Agrega más conocimiento a la biblioteca.</p>`;
  } catch (e) { $("k-results").innerHTML = `<p class="msg err">${esc(e.message)}</p>`; }
};

$("k-refresh").onclick = loadKnowledge;
$("k-list").onclick = async (e) => {
  const vectorId = e.target.dataset.kVector;
  const deleteId = e.target.dataset.kDelete;
  if (vectorId) {
    try {
      const data = await api(`/conocimientos/${vectorId}/vector`);
      const details = $(`k-vector-${vectorId}`);
      $(`k-vector-values-${vectorId}`).textContent = data.valores;
      details.open = true;
    } catch (err) { $("k-msg").textContent = err.message; $("k-msg").className = "msg err"; }
  }
  if (deleteId && confirm("Este concepto pertenece a la biblioteca GLOBAL y dejará de estar disponible para todos los usuarios. ¿Deseas eliminarlo?")) {
    try { await api(`/conocimientos/${deleteId}`, { method: "DELETE" }); await loadKnowledge(); }
    catch (err) { $("k-msg").textContent = err.message; $("k-msg").className = "msg err"; }
  }
};

// ---------- Inicio ----------
$("month").value = ymd(new Date()).slice(0, 7);
$("m-date").value = ymd(new Date());
$("m-cat").innerHTML = `<option value="auto">Categoría automática</option>` + CATS.map((c) => `<option>${c}</option>`).join("");
$("f-cat").innerHTML = `<option value="">Todas las categorías</option>` + CATS.map((c) => `<option>${c}</option>`).join("");
$("b-cat").innerHTML = `<option>General</option>` + CATS.map((c) => `<option>${c}</option>`).join("");
if (token) start(); else showApp(false);
