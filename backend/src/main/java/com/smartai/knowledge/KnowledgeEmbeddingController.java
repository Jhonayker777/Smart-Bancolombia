package com.smartai.knowledge;

import org.springframework.http.HttpStatus;
import org.springframework.http.ResponseEntity;
import org.springframework.security.core.annotation.AuthenticationPrincipal;
import org.springframework.web.bind.annotation.*;

import java.util.List;
import java.util.Map;

@RestController
@RequestMapping("/api/conocimientos")
public class KnowledgeEmbeddingController {
    private final KnowledgeEmbeddingService service;

    public KnowledgeEmbeddingController(KnowledgeEmbeddingService service) {
        this.service = service;
    }

    // Todos los endpoints requieren sesión. La biblioteca es global y compartida.
    @PostMapping
    public ResponseEntity<?> save(@AuthenticationPrincipal String principal,
                                  @RequestBody Map<String, String> body) {
        requireSession(principal);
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
        requireSession(principal);
        return service.vector(id);
    }

    @DeleteMapping("/{id}")
    public ResponseEntity<Void> delete(@AuthenticationPrincipal String principal, @PathVariable long id) {
        requireSession(principal);
        service.delete(id);
        return ResponseEntity.noContent().build();
    }

    private void requireSession(String principal) {
        if (principal == null || principal.isBlank()) {
            throw new IllegalArgumentException("Debes iniciar sesión para acceder a la biblioteca global.");
        }
    }
}
