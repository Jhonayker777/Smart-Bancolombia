-- Biblioteca vectorial GLOBAL: los conceptos son compartidos por todos los usuarios autenticados.
-- Se mantiene separada de transaction_embeddings, que contiene datos financieros por usuario.
CREATE TABLE knowledge_embeddings (
    id BIGSERIAL PRIMARY KEY,
    titulo VARCHAR(160) NOT NULL,
    contenido TEXT NOT NULL,
    contenido_hash CHAR(64) NOT NULL UNIQUE,
    modelo VARCHAR(100) NOT NULL,
    embedding VECTOR(768) NOT NULL,
    creado TIMESTAMPTZ NOT NULL DEFAULT CURRENT_TIMESTAMP,
    actualizado TIMESTAMPTZ NOT NULL DEFAULT CURRENT_TIMESTAMP,
    CONSTRAINT ck_knowledge_titulo CHECK (length(trim(titulo)) > 0),
    CONSTRAINT ck_knowledge_contenido CHECK (length(trim(contenido)) > 0)
);

CREATE INDEX ix_knowledge_embeddings_hnsw
    ON knowledge_embeddings USING hnsw (embedding vector_cosine_ops);

CREATE INDEX ix_knowledge_embeddings_creado
    ON knowledge_embeddings (creado DESC);
