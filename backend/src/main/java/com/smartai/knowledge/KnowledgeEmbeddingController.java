package com.smartai.knowledge;

import org.springframework.http.HttpStatus;
import org.springframework.jdbc.core.JdbcTemplate;
import org.springframework.security.access.AccessDeniedException;
import org.springframework.http.MediaType;
import org.springframework.http.ResponseEntity;
import org.springframework.security.core.annotation.AuthenticationPrincipal;
import org.springframework.web.bind.annotation.*;
import org.springframework.web.multipart.MultipartFile;

import java.util.List;
import java.util.Map;

@RestController
@RequestMapping("/api/conocimientos")
public class KnowledgeEmbeddingController {
    private final KnowledgeEmbeddingService service;
    private final JdbcTemplate db;

    public KnowledgeEmbeddingController(KnowledgeEmbeddingService service, JdbcTemplate db) {
        this.service = service;
        this.db = db;
    }

    // Todos los endpoints requieren sesión. La biblioteca es global y compartida.
    @PostMapping
    public ResponseEntity<?> save(@AuthenticationPrincipal String principal,
                                  @RequestBody Map<String, String> body) {
        requireAdmin(principal);
        String title = body.getOrDefault("titulo", "").trim();
        String content = body.getOrDefault("contenido", "").trim();
        if (title.isBlank() || title.length() > 160) {
            throw new IllegalArgumentException("El título es obligatorio y admite máximo 160 caracteres.");
        }
        if (content.isBlank() || content.length() > 12000) {
            throw new IllegalArgumentException("El contenido es obligatorio y admite máximo 12.000 caracteres.");
        }
        return ResponseEntity.status(HttpStatus.CREATED).body(service.save(title, content));
    }

    @PostMapping(value = "/importar", consumes = MediaType.MULTIPART_FORM_DATA_VALUE)
    public ResponseEntity<Map<String, Object>> importCsv(
            @AuthenticationPrincipal String principal,
            @RequestParam("archivo") MultipartFile file) throws Exception {
        requireAdmin(principal);
        if (file == null || file.isEmpty()) {
            throw new IllegalArgumentException("Selecciona un archivo CSV.");
        }
        if (file.getSize() > 2 * 1024 * 1024) {
            throw new IllegalArgumentException("El archivo no puede superar 2 MB.");
        }
        String filename = file.getOriginalFilename();
        if (filename == null || !filename.toLowerCase().endsWith(".csv")) {
            throw new IllegalArgumentException("El archivo debe tener extensión .csv.");
        }
        return ResponseEntity.ok(service.importCsv(file.getBytes()));
    }

    @GetMapping
    public List<Map<String, Object>> list(@AuthenticationPrincipal String principal,
                                          @RequestParam(defaultValue = "100") int limit) {
        requireSession(principal);
        return service.list(Math.max(1, Math.min(limit, 200)));
    }

    @PostMapping("/buscar")
    public List<Map<String, Object>> search(@AuthenticationPrincipal String principal,
                                           @RequestBody Map<String, Object> body) {
        requireSession(principal);
        String query = String.valueOf(body.getOrDefault("consulta", "")).trim();
        if (query.isBlank() || query.length() > 4000) {
            throw new IllegalArgumentException("La consulta es obligatoria y admite máximo 4.000 caracteres.");
        }
        int limit = 5;
        Object requested = body.get("limite");
        if (requested != null) {
            try { limit = Integer.parseInt(requested.toString()); }
            catch (NumberFormatException ex) { throw new IllegalArgumentException("El límite debe ser un número."); }
        }
        return service.search(query, Math.max(1, Math.min(limit, 20)));
    }

    @GetMapping("/estadisticas")
    public Map<String, Object> stats(@AuthenticationPrincipal String principal) {
        requireSession(principal);
        return service.stats();
    }

    @GetMapping("/{id}/vector")
    public Map<String, Object> vector(@AuthenticationPrincipal String principal, @PathVariable long id) {
        requireAdmin(principal);
        return service.vector(id);
    }

    @GetMapping("/permisos")
    public Map<String, Object> permissions(@AuthenticationPrincipal String principal) {
        requireSession(principal);
        String role = db.queryForObject("SELECT rol FROM usuarios WHERE id = ?", String.class, Long.parseLong(principal));
        return Map.of("administrador", "ADMIN".equals(role));
    }

    @DeleteMapping("/{id}")
    public ResponseEntity<Void> delete(@AuthenticationPrincipal String principal, @PathVariable long id) {
        requireAdmin(principal);
        service.delete(id);
        return ResponseEntity.noContent().build();
    }

    private void requireAdmin(String principal) {
        requireSession(principal);
        String role = db.queryForObject("SELECT rol FROM usuarios WHERE id = ?", String.class, Long.parseLong(principal));
        if (!"ADMIN".equals(role)) {
            throw new AccessDeniedException("Solo un administrador puede modificar la biblioteca global.");
        }
    }

    private void requireSession(String principal) {
        if (principal == null || principal.isBlank()) {
            throw new IllegalArgumentException("Debes iniciar sesión para acceder a la biblioteca global.");
        }
    }
}
