-- OPTIONAL (Deferred). Not part of the migration chain. Apply only after:
--   1. the `vector` extension is enabled for the project (Supabase: Database -> Extensions -> vector),
--   2. the embedding model and dimension are decided (ADR-016 in 17-technical-decisions.md),
--   3. knowledge items have been approved for retrieval.
-- The dimension below is a placeholder that MUST be set to the chosen model's output size.
-- Retrieval only assists people (search, explanation drafts); it never sets limits or decides outcomes.

CREATE EXTENSION IF NOT EXISTS vector;

CREATE TABLE IF NOT EXISTS "knowledge_chunks" (
  "id"                TEXT        PRIMARY KEY,
  "company_id"        TEXT,
  "knowledge_item_id" TEXT        NOT NULL REFERENCES "knowledge_items" ("id"),
  "chunk_index"       INTEGER     NOT NULL,
  "content"           TEXT        NOT NULL,
  "content_sha256"    TEXT        NOT NULL,
  "embedding_model"   TEXT        NOT NULL,
  "embedding"         vector(1536) NOT NULL, -- PLACEHOLDER dimension, see header
  "created_at"        TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
  UNIQUE ("knowledge_item_id", "chunk_index", "embedding_model")
);
CREATE INDEX IF NOT EXISTS "knowledge_chunks_embedding_hnsw" ON "knowledge_chunks" USING hnsw ("embedding" vector_cosine_ops);
