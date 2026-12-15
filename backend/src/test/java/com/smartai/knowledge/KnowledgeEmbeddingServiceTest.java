package com.smartai.knowledge;

import com.fasterxml.jackson.databind.ObjectMapper;
import org.junit.jupiter.api.Test;
import org.springframework.jdbc.core.JdbcTemplate;

import java.nio.charset.StandardCharsets;
import java.util.List;
import java.util.Map;

import static org.junit.jupiter.api.Assertions.*;
import static org.mockito.ArgumentMatchers.*;
import static org.mockito.Mockito.*;

class KnowledgeEmbeddingServiceTest {

    @Test
    void csvImportSkipsGeminiForExistingContentAndReportsDuplicate() {
        JdbcTemplate db = mock(JdbcTemplate.class);
        KnowledgeEmbeddingService service =
            new KnowledgeEmbeddingService(db, new ObjectMapper(), "", "gemini-embedding-001", 768);

        when(db.queryForList(contains("SELECT id FROM knowledge_embeddings"), any(Object[].class)))
            .thenReturn(List.of(Map.of("id", 42L)));
        when(db.queryForMap(contains("SELECT id, titulo, contenido, modelo"), eq(42L)))
            .thenReturn(Map.of("id", 42L, "titulo", "Ahorro", "contenido", "Separar ingresos y gastos"));
        when(db.update(contains("UPDATE knowledge_embeddings"), eq("Ahorro"), eq("Separar ingresos y gastos"), eq(42L)))
            .thenReturn(1);

        String csv = "titulo,contenido\nAhorro,Separar ingresos y gastos";
        Map<String, Object> response = service.importCsv(csv.getBytes(StandardCharsets.UTF_8));

        assertEquals(1, response.get("duplicados"));
        assertEquals(0, response.get("exitosos"));
        assertEquals(0, response.get("fallidos"));
        assertEquals(false, response.get("pausadoPorCuota"));
        assertEquals(2, response.get("siguienteFila"));
        @SuppressWarnings("unchecked")
        List<Map<String, Object>> results = (List<Map<String, Object>>) response.get("resultados");
        assertEquals("duplicado", results.get(0).get("estado"));
        assertEquals(42L, results.get(0).get("id"));
        verify(db, never()).queryForObject(anyString(), any(), any(), any(), any(), any());
    }
}
