// Motor vectorial propio (JS puro, 0 dependencias).
// Convierte texto en vectores de frecuencia de palabras y compara con similitud coseno.

const STOPWORDS = new Set([
  "el", "la", "los", "las", "un", "una", "unos", "unas", "de", "del", "al",
  "y", "o", "en", "a", "que", "es", "son", "por", "para", "con", "se", "su", "mi"
]);

// 1. Tokenizador: minúsculas, sin tildes ni signos, sin palabras vacías
function tokenizar(texto) {
  return String(texto)
    .toLowerCase()
    .normalize("NFD").replace(/[\u0300-\u036f]/g, "")
    .replace(/[^a-z0-9\s]/g, "")
    .split(/\s+/)
    .filter((p) => p.length > 1 && !STOPWORDS.has(p));
}

// 2. Vocabulario global a partir de una lista de textos
function obtenerVocabulario(textos) {
  const v = new Set();
  textos.forEach((t) => tokenizar(t).forEach((p) => v.add(p)));
  return Array.from(v);
}

// 3. Embedding: texto -> array de frecuencias según el vocabulario
function generarEmbedding(texto, vocabulario) {
  const palabras = tokenizar(texto);
  return vocabulario.map((term) => palabras.filter((p) => p === term).length);
}

// 4. Similitud coseno entre dos vectores (0 a 1)
function similitudCoseno(a, b) {
  let punto = 0, na = 0, nb = 0;
  for (let i = 0; i < a.length; i++) { punto += a[i] * b[i]; na += a[i] * a[i]; nb += b[i] * b[i]; }
  if (na === 0 || nb === 0) return 0;
  return punto / (Math.sqrt(na) * Math.sqrt(nb));
}

// 5. Búsqueda: docs = [{ texto, ...otros }]; devuelve los k más parecidos con su similitud
function buscarSimilares(consulta, docs, k = 5, minSim = 0) {
  if (!docs.length) return [];
  const vocab = obtenerVocabulario([consulta, ...docs.map((d) => d.texto)]);
  const q = generarEmbedding(consulta, vocab);
  return docs
    .map((d) => ({ ...d, similitud: similitudCoseno(q, generarEmbedding(d.texto, vocab)) }))
    .filter((r) => r.similitud > minSim)
    .sort((a, b) => b.similitud - a.similitud)
    .slice(0, k);
}

module.exports = { tokenizar, obtenerVocabulario, generarEmbedding, similitudCoseno, buscarSimilares };
