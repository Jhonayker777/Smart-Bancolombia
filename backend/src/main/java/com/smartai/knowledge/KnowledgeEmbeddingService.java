package com.smartai.knowledge;

import com.fasterxml.jackson.databind.JsonNode;
import com.fasterxml.jackson.databind.ObjectMapper;
import org.springframework.beans.factory.annotation.Value;
import org.springframework.jdbc.core.JdbcTemplate;
import org.springframework.stereotype.Service;
import org.springframework.http.MediaType;
import org.springframework.web.client.RestClient;
import org.springframework.web.client.RestClientResponseException;

import java.nio.charset.StandardCharsets;
import java.security.MessageDigest;
import java.util.*;
import java.util.stream.Collectors;
import java.util.stream.StreamSupport;

@Service
public class KnowledgeEmbeddingService {
    private final JdbcTemplate db;
    private final ObjectMapper mapper;
    private final RestClient http;
    private final String apiKey;
    private final String model;
    private final int dimensions;

    public KnowledgeEmbeddingService(
            JdbcTemplate db,
            ObjectMapper mapper,
            @Value("${app.ai.gemini-key:}") String apiKey,
            @Value("${app.ai.embedding-model:gemini-embedding-001}") String model,
            @Value("${app.ai.embedding-dimensions:768}") int dimensions) {
        this.db = db;
        this.mapper = mapper;
        this.apiKey = apiKey;
        this.model = model;
        this.dimensions = dimensions;
        this.http = RestClient.builder().build();
    }

    public Map<String, Object> save(String title, String content) {
        String hash = sha256(content);
        List<Map<String, Object>> existing = db.queryForList(
            "SELECT id FROM knowledge_embeddings WHERE contenido_hash = ?", hash);
        if (!existing.isEmpty()) {
            Long existingId = ((Number) existing.get(0).get("id")).longValue();
            db.update("""
                UPDATE knowledge_embeddings
                SET titulo = ?, contenido = ?, actualizado = CURRENT_TIMESTAMP
                WHERE id = ?
                """, title, content, existingId);
            return db.queryForMap("""
                SELECT id, titulo, contenido, modelo, vector_dims(embedding) AS dimensiones,
                       creado, actualizado
                FROM knowledge_embeddings WHERE id = ?
                """, existingId);
        }

        String vector = embed(content, "RETRIEVAL_DOCUMENT");
        Long id = db.queryForObject("""
            INSERT INTO knowledge_embeddings(titulo, contenido, contenido_hash, modelo, embedding)
            VALUES (?, ?, ?, ?, ?::vector)
            ON CONFLICT (contenido_hash) DO UPDATE SET
                titulo = EXCLUDED.titulo,
                contenido = EXCLUDED.contenido,
                modelo = EXCLUDED.modelo,
                embedding = EXCLUDED.embedding,
                actualizado = CURRENT_TIMESTAMP
            RETURNING id
            """, Long.class, title, content, hash, model, vector);
        return db.queryForMap("""
            SELECT id, titulo, contenido, modelo, vector_dims(embedding) AS dimensiones,
                   creado, actualizado
            FROM knowledge_embeddings WHERE id = ?
            """, id);
    }

    /**
     * Importa un CSV UTF-8 con encabezados titulo,contenido.
     * Procesa secuencialmente un máximo de 100 registros para controlar el consumo de Gemini.
     */
    public Map<String, Object> importCsv(byte[] bytes) {
        String csv = new String(bytes, StandardCharsets.UTF_8);
        if (!csv.isEmpty() && csv.charAt(0) == '\uFEFF') csv = csv.substring(1);

        List<List<String>> rows = parseCsv(csv);
        if (rows.isEmpty()) throw new IllegalArgumentException("El CSV está vacío.");

        List<String> headers = rows.get(0).stream()
            .map(value -> value.trim().toLowerCase(Locale.ROOT)).toList();
        int titleIndex = headers.indexOf("titulo");
        int contentIndex = headers.indexOf("contenido");
        if (titleIndex < 0 || contentIndex < 0) {
            throw new IllegalArgumentException("El CSV debe incluir las columnas titulo y contenido.");
        }

        List<List<String>> data = rows.subList(1, rows.size()).stream()
            .filter(row -> row.stream().anyMatch(value -> !value.isBlank())).toList();
        if (data.isEmpty()) throw new IllegalArgumentException("El CSV no contiene registros para importar.");
        if (data.size() > 100) {
            throw new IllegalArgumentException("El archivo contiene " + data.size()
                + " registros. El máximo permitido por importación es 100.");
        }

        List<Map<String, Object>> results = new ArrayList<>();
        int success = 0;
        int duplicates = 0;
        int failure = 0;
        boolean pausedByQuota = false;
        int nextRow = data.size() + 2;

        for (int i = 0; i < data.size(); i++) {
            List<String> row = data.get(i);
            int rowNumber = i + 2;
            String title = titleIndex < row.size() ? row.get(titleIndex).trim() : "";
            String content = contentIndex < row.size() ? row.get(contentIndex).trim() : "";
            try {
                if (title.isBlank() || title.length() > 160) {
                    throw new IllegalArgumentException("El título es obligatorio y admite máximo 160 caracteres.");
                }
                if (content.isBlank() || content.length() > 12000) {
                    throw new IllegalArgumentException("El contenido es obligatorio y admite máximo 12.000 caracteres.");
                }

                String hash = sha256(content);
                boolean duplicate = !db.queryForList(
                    "SELECT id FROM knowledge_embeddings WHERE contenido_hash = ?", hash).isEmpty();
                Map<String, Object> saved = save(title, content);
                if (duplicate) {
                    results.add(Map.of("fila", rowNumber, "titulo", title,
                        "estado", "duplicado", "id", saved.get("id")));
                    duplicates++;
                } else {
                    results.add(Map.of("fila", rowNumber, "titulo", title,
                        "estado", "importado", "id", saved.get("id")));
                    success++;
                }
            } catch (Exception ex) {
                if (isQuotaExceeded(ex)) {
                    pausedByQuota = true;
                    nextRow = rowNumber;
                    results.add(Map.of("fila", rowNumber, "titulo", title,
                        "estado", "pendiente", "mensaje",
                        "Se alcanzó el límite temporal de Gemini. Reanuda la importación desde esta fila."));
                    break;
                }
                results.add(Map.of("fila", rowNumber, "titulo", title,
                    "estado", "error", "mensaje", safeMessage(ex)));
                failure++;
            }
        }

        Map<String, Object> response = new LinkedHashMap<>();
        response.put("total", data.size());
        response.put("exitosos", success);
        response.put("duplicados", duplicates);
        response.put("fallidos", failure);
        response.put("pendientes", data.size() - success - duplicates - failure);
        response.put("pausadoPorCuota", pausedByQuota);
        response.put("siguienteFila", nextRow);
        response.put("resultados", results);
        return response;
    }

    private List<List<String>> parseCsv(String csv) {
        List<List<String>> rows = new ArrayList<>();
        List<String> row = new ArrayList<>();
        StringBuilder field = new StringBuilder();
        boolean quoted = false;

        for (int i = 0; i < csv.length(); i++) {
            char c = csv.charAt(i);
            if (quoted) {
                if (c == '"') {
                    if (i + 1 < csv.length() && csv.charAt(i + 1) == '"') {
                        field.append('"');
                        i++;
                    } else {
                        quoted = false;
                    }
                } else {
                    field.append(c);
                }
            } else if (c == '"' && field.length() == 0) {
                quoted = true;
            } else if (c == ',') {
                row.add(field.toString());
                field.setLength(0);
            } else if (c == '\n' || c == '\r') {
                row.add(field.toString());
                field.setLength(0);
                if (row.stream().anyMatch(value -> !value.isBlank())) rows.add(new ArrayList<>(row));
                row.clear();
                if (c == '\r' && i + 1 < csv.length() && csv.charAt(i + 1) == '\n') i++;
            } else {
                field.append(c);
            }
        }
        if (quoted) throw new IllegalArgumentException("El CSV contiene un campo con comillas sin cerrar.");
        if (field.length() > 0 || !row.isEmpty()) {
            row.add(field.toString());
            if (row.stream().anyMatch(value -> !value.isBlank())) rows.add(row);
        }
        return rows;
    }

    private boolean isQuotaExceeded(Throwable error) {
        for (Throwable current = error; current != null; current = current.getCause()) {
            String message = current.getMessage();
            if (message != null) {
                String normalized = message.toUpperCase(Locale.ROOT);
                if (normalized.contains("HTTP 429")
                    || normalized.contains("RESOURCE_EXHAUSTED")
                    || normalized.contains("QUOTA EXCEEDED")) {
                    return true;
                }
            }
        }
        return false;
    }

    private String safeMessage(Exception ex) {
        if (isQuotaExceeded(ex)) {
            return "Se alcanzó el límite temporal de Gemini. La importación puede reanudarse.";
        }
        if (ex instanceof IllegalArgumentException) {
            return ex.getMessage();
        }
        return "No fue posible procesar este registro. Verifica los datos e inténtalo nuevamente.";
    }

    public List<Map<String, Object>> search(String query, int limit) {
        String vector = embed(query, "RETRIEVAL_QUERY");
        return db.queryForList("""
            SELECT id, titulo, contenido, modelo,
                   GREATEST(0, LEAST(100,
                       ROUND((1 - (embedding <=> ?::vector)) * 100)::int
                   )) AS similitud_pct
            FROM knowledge_embeddings
            WHERE (1 - (embedding <=> ?::vector)) >= 0.35
            ORDER BY embedding <=> ?::vector
            LIMIT ?
            """, vector, vector, vector, limit);
    }

    public List<Map<String, Object>> list(int limit) {
        return db.queryForList("""
            SELECT id, titulo, contenido, modelo, vector_dims(embedding) AS dimensiones,
                   creado, actualizado
            FROM knowledge_embeddings
            ORDER BY actualizado DESC, id DESC
            LIMIT ?
            """, limit);
    }

    public Map<String, Object> stats() {
        return db.queryForMap("""
            SELECT COUNT(*) AS total,
                   COUNT(*) FILTER (WHERE vector_dims(embedding) = ?) AS vectores_validos,
                   COUNT(DISTINCT modelo) AS modelos,
                   MAX(actualizado) AS ultima_actualizacion
            FROM knowledge_embeddings
            """, dimensions);
    }

    public Map<String, Object> vector(long id) {
        List<Map<String, Object>> rows = db.queryForList("""
            SELECT id, titulo, modelo, vector_dims(embedding) AS dimensiones,
                   embedding::text AS valores
            FROM knowledge_embeddings WHERE id = ?
            """, id);
        if (rows.isEmpty()) throw new IllegalArgumentException("Concepto no encontrado.");
        return rows.get(0);
    }

    public void delete(long id) {
        if (db.update("DELETE FROM knowledge_embeddings WHERE id = ?", id) == 0) {
            throw new IllegalArgumentException("Concepto no encontrado.");
        }
    }

    private String embed(String text, String taskType) {
        if (apiKey == null || apiKey.isBlank()) {
            throw new IllegalStateException("No está configurada GEMINI_API_KEY para generar embeddings.");
        }
        String url = "https://generativelanguage.googleapis.com/v1beta/models/" + model + ":embedContent";
        Map<String, Object> body = new LinkedHashMap<>();
        body.put("model", "models/" + model);
        body.put("content", Map.of("parts", List.of(Map.of("text", text))));
        body.put("taskType", taskType);
        body.put("outputDimensionality", dimensions);
        try {
            String raw = http.post()
                .uri(url)
                .header("x-goog-api-key", apiKey)
                .contentType(MediaType.APPLICATION_JSON)
                .body(body)
                .retrieve()
                .body(String.class);
            JsonNode values = mapper.readTree(raw).path("embedding").path("values");
            if (!values.isArray() || values.size() != dimensions) {
                throw new IllegalStateException("Gemini devolvió un embedding con dimensiones inesperadas. Se esperaban " + dimensions + ".");
            }
            return "[" + StreamSupport.stream(values.spliterator(), false)
                .map(JsonNode::asText).collect(Collectors.joining(",")) + "]";
        } catch (RestClientResponseException ex) {
            throw new IllegalStateException("Gemini no pudo generar el embedding (HTTP "
                + ex.getStatusCode().value() + ").");
        } catch (IllegalStateException ex) {
            throw ex;
        } catch (Exception ex) {
            throw new IllegalStateException("No fue posible generar el embedding: " + ex.getMessage());
        }
    }

    private String sha256(String text) {
        try {
            byte[] digest = MessageDigest.getInstance("SHA-256").digest(text.trim().getBytes(StandardCharsets.UTF_8));
            return HexFormat.of().formatHex(digest);
        } catch (Exception ex) {
            throw new IllegalStateException("No fue posible calcular la huella del contenido.");
        }
    }
}
