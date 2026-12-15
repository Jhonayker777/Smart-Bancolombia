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
        String vector = embed(content, "RETRIEVAL_DOCUMENT");
        String hash = sha256(content);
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

    public List<Map<String, Object>> search(String query, int limit) {
        String vector = embed(query, "RETRIEVAL_QUERY");
        return db.queryForList("""
            SELECT id, titulo, contenido, modelo,
                   GREATEST(0, LEAST(100,
                       ROUND((1 - (embedding <=> ?::vector)) * 100)::int
                   )) AS similitud_pct
            FROM knowledge_embeddings
            ORDER BY embedding <=> ?::vector
            LIMIT ?
            """, vector, vector, limit);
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
                + ex.getStatusCode().value() + "): " + ex.getResponseBodyAsString());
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
