# Bancolombia Smart AI (prototipo académico independiente)

Asistente financiero con IA basado en el documento de requerimientos. No es un producto oficial de Bancolombia, no usa cuentas reales y no realiza operaciones bancarias.

Un solo proyecto: el backend (Node.js + Express + SQLite) sirve también el frontend (carpeta `public/`).

## Ejecutar
    npm install
    npm start
Abre http://localhost:3000 (requiere Node.js 18+; probado en Node 22).

Para activar la IA (opcional), copia `.env.example` como `.env` y completa:
- `GEMINI_API_KEY`: tu clave de Google AI Studio (queda solo en el servidor)
- `JWT_SECRET`: texto largo aleatorio (mantiene las sesiones entre reinicios)

Sin `GEMINI_API_KEY` todo funciona, excepto el Asistente IA y "Reclasificar con IA"; la categorización y las alertas usan reglas.

## Uso rápido
1. Pulsa "Probar con datos de demostración (ficticios)" o crea una cuenta.
2. Registra movimientos, crea presupuestos y metas, y revisa Resumen y alertas.
3. Con la IA activa, usa la pestaña Asistente IA.

## Estructura
- `server.js`: API REST, validaciones (motor de reglas), análisis, autenticación JWT y proxy a Gemini.
- `vectores.js`: motor vectorial propio (tokenizador, embeddings por frecuencia de palabras y similitud coseno), sin dependencias. Sugiere la categoría de un gasto nuevo comparándolo con los gastos ya categorizados del usuario (aprende de sus correcciones; si no hay parecido, usa reglas) y alimenta la búsqueda "Buscar similares" en Movimientos.
- `public/`: interfaz web (`index.html`, `styles.css`, `app.js`).
- `smartai.db`: base de datos SQLite (se crea sola; se puede borrar para reiniciar).

## Cobertura del documento de requerimientos
RF-01 a RF-20 (perfil y modo demo, ingresos/gastos, edición y eliminación, filtros, categorías con corrección manual, resumen, gráfico, presupuestos, alertas por umbral, metas y aportes, IA de patrones y recomendaciones con explicación, exportación CSV, mensajes de validación) y CA-12/CA-13 (sin credenciales bancarias; consulta y eliminación de datos).

## Endpoints principales (prefijo /api, con Authorization: Bearer <token>)
/auth/registro · /auth/login · /auth/demo · /movimientos · /resumen · /presupuestos · /metas · /metas/:id/aportes · /ia/consulta · /ia/clasificar · /exportar · /datos · /cuenta

Las recomendaciones son orientativas y no sustituyen asesoría profesional.
