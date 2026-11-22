-- Days 5–6: meaning search (pgvector) and keyword search (Postgres full-text).

-- What keyword search matches against: the note title and heading path weigh
-- more (A) than the passage text (B). One definition, used by ingest and below.
CREATE FUNCTION chunk_search_tsv(title text, heading_path text[], body text) RETURNS tsvector
LANGUAGE sql STABLE AS $$
  SELECT setweight(to_tsvector('english', coalesce(title, '') || ' ' || array_to_string(heading_path, ' ')), 'A')
      || setweight(to_tsvector('english', coalesce(body, '')), 'B')
$$;

ALTER TABLE chunks
  ADD COLUMN search_tsv tsvector,
  -- Filled by ingest with the local model; NULL until then.
  ADD COLUMN embedding vector(384),
  -- Which model made the embedding, so a model change re-embeds everything.
  ADD COLUMN embedding_model text;

UPDATE chunks c SET search_tsv = chunk_search_tsv(n.title, c.heading_path, c.text)
  FROM notes n WHERE n.id = c.note_id;
ALTER TABLE chunks ALTER COLUMN search_tsv SET NOT NULL;

CREATE INDEX chunks_search_tsv_idx ON chunks USING gin (search_tsv);
-- Cosine distance, since the vectors are normalised.
CREATE INDEX chunks_embedding_idx ON chunks USING hnsw (embedding vector_cosine_ops);
