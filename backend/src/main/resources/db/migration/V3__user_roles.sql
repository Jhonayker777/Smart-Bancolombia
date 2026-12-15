-- Roles for protecting the shared knowledge library.
ALTER TABLE usuarios
    ADD COLUMN rol VARCHAR(10) NOT NULL DEFAULT 'USER'
    CHECK (rol IN ('USER', 'ADMIN'));

CREATE INDEX ix_usuarios_rol ON usuarios(rol);
