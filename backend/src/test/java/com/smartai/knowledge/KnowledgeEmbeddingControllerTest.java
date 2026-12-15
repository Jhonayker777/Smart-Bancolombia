package com.smartai.knowledge;

import org.junit.jupiter.api.BeforeEach;
import org.junit.jupiter.api.Test;
import org.springframework.http.HttpStatus;
import org.springframework.jdbc.core.JdbcTemplate;
import org.springframework.security.access.AccessDeniedException;

import java.util.Map;

import static org.junit.jupiter.api.Assertions.*;
import static org.mockito.ArgumentMatchers.*;
import static org.mockito.Mockito.*;

class KnowledgeEmbeddingControllerTest {
    private JdbcTemplate db;
    private KnowledgeEmbeddingService service;
    private KnowledgeEmbeddingController controller;

    @BeforeEach
    void setUp() {
        db = mock(JdbcTemplate.class);
        service = mock(KnowledgeEmbeddingService.class);
        controller = new KnowledgeEmbeddingController(service, db);
    }

    @Test
    void regularUserCannotCreateGlobalKnowledge() {
        when(db.queryForObject(anyString(), eq(String.class), eq(7L))).thenReturn("USER");

        assertThrows(AccessDeniedException.class,
            () -> controller.save("7", Map.of("titulo", "Ahorro", "contenido", "Contenido")));
        verifyNoInteractions(service);
    }

    @Test
    void administratorCanCreateGlobalKnowledge() {
        when(db.queryForObject(anyString(), eq(String.class), eq(7L))).thenReturn("ADMIN");
        when(service.save("Ahorro", "Contenido")).thenReturn(Map.of("id", 1L));

        var response = controller.save("7", Map.of("titulo", "Ahorro", "contenido", "Contenido"));

        assertEquals(HttpStatus.CREATED, response.getStatusCode());
        verify(service).save("Ahorro", "Contenido");
    }

    @Test
    void regularUserCannotReadRawEmbeddingVector() {
        when(db.queryForObject(anyString(), eq(String.class), eq(7L))).thenReturn("USER");

        assertThrows(AccessDeniedException.class, () -> controller.vector("7", 1L));
        verifyNoInteractions(service);
    }

    @Test
    void permissionsEndpointReportsAdministratorRole() {
        when(db.queryForObject(anyString(), eq(String.class), eq(7L))).thenReturn("ADMIN");

        assertEquals(Boolean.TRUE, controller.permissions("7").get("administrador"));
    }
}
