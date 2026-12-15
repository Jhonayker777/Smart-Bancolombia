CREATE EXTENSION IF NOT EXISTS vector;
CREATE TABLE usuarios (
 id BIGSERIAL PRIMARY KEY, email VARCHAR(254) NOT NULL UNIQUE, nombre VARCHAR(60), hash VARCHAR(100) NOT NULL,
 demo BOOLEAN NOT NULL DEFAULT FALSE, creado TIMESTAMPTZ NOT NULL DEFAULT CURRENT_TIMESTAMP
);
CREATE TABLE movimientos (
 id BIGSERIAL PRIMARY KEY, usuario_id BIGINT NOT NULL REFERENCES usuarios(id) ON DELETE CASCADE,
 tipo VARCHAR(10) NOT NULL CHECK(tipo IN ('ingreso','gasto')), valor BIGINT NOT NULL CHECK(valor > 0),
 moneda VARCHAR(3) NOT NULL DEFAULT 'COP', fecha DATE NOT NULL, descripcion VARCHAR(80) NOT NULL,
 categoria VARCHAR(40) NOT NULL, medio_pago VARCHAR(30), ficticio BOOLEAN NOT NULL DEFAULT FALSE,
 creado TIMESTAMPTZ NOT NULL DEFAULT CURRENT_TIMESTAMP
);
CREATE INDEX ix_mov_usuario_fecha ON movimientos(usuario_id, fecha DESC, id DESC);
CREATE INDEX ix_mov_usuario_categoria ON movimientos(usuario_id, categoria);
CREATE TABLE presupuestos (
 usuario_id BIGINT NOT NULL REFERENCES usuarios(id) ON DELETE CASCADE, categoria VARCHAR(40) NOT NULL,
 monto BIGINT NOT NULL CHECK(monto > 0), umbral INTEGER NOT NULL DEFAULT 80 CHECK(umbral BETWEEN 1 AND 100),
 PRIMARY KEY(usuario_id,categoria)
);
CREATE TABLE metas (
 id BIGSERIAL PRIMARY KEY, usuario_id BIGINT NOT NULL REFERENCES usuarios(id) ON DELETE CASCADE,
 nombre VARCHAR(60) NOT NULL, objetivo BIGINT NOT NULL CHECK(objetivo > 0), fecha DATE, ficticio BOOLEAN NOT NULL DEFAULT FALSE
);
CREATE TABLE aportes (
 id BIGSERIAL PRIMARY KEY, meta_id BIGINT NOT NULL REFERENCES metas(id) ON DELETE CASCADE,
 valor BIGINT NOT NULL CHECK(valor > 0), fecha DATE NOT NULL
);
CREATE TABLE transaction_embeddings (
 id BIGSERIAL PRIMARY KEY, usuario_id BIGINT NOT NULL REFERENCES usuarios(id) ON DELETE CASCADE,
 movimiento_id BIGINT NOT NULL UNIQUE REFERENCES movimientos(id) ON DELETE CASCADE,
 descripcion TEXT NOT NULL, modelo VARCHAR(100) NOT NULL, embedding vector(768) NOT NULL,
 creado TIMESTAMPTZ NOT NULL DEFAULT CURRENT_TIMESTAMP
);
CREATE INDEX ix_embeddings_user ON transaction_embeddings(usuario_id);
CREATE INDEX ix_embeddings_hnsw ON transaction_embeddings USING hnsw (embedding vector_cosine_ops);
CREATE TABLE ai_corrections (
 id BIGSERIAL PRIMARY KEY, usuario_id BIGINT NOT NULL REFERENCES usuarios(id) ON DELETE CASCADE,
 movimiento_id BIGINT NOT NULL REFERENCES movimientos(id) ON DELETE CASCADE,
 categoria_anterior VARCHAR(40), categoria_nueva VARCHAR(40) NOT NULL,
 creado TIMESTAMPTZ NOT NULL DEFAULT CURRENT_TIMESTAMP
);
CREATE INDEX ix_ai_corrections_user ON ai_corrections(usuario_id, creado DESC);
