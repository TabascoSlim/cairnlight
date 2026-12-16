-- SQL Server copy of a vault: notes, links and passages (chunks) with their embeddings.
-- Filled by search-api/Cairnlight.Import from the vault's Postgres database, keeping
-- the Postgres ids, so results from the two backends can be compared row for row.
-- Batches are separated by GO lines, as in SQL Server Management Studio and sqlcmd.

CREATE TABLE notes (
  id        int           NOT NULL CONSTRAINT pk_notes PRIMARY KEY,
  -- Path relative to the vault root: "Characters/Irene Adler.md".
  -- 450 characters keeps it within the size limit for a unique index key.
  path      nvarchar(450) NOT NULL CONSTRAINT uq_notes_path UNIQUE,
  title     nvarchar(400) NOT NULL,
  content   nvarchar(max) NOT NULL,
  -- SQL Server has no array type: tags and aliases are JSON arrays of strings.
  tags      nvarchar(max) NOT NULL CONSTRAINT df_notes_tags DEFAULT N'[]'
                          CONSTRAINT ck_notes_tags CHECK (ISJSON(tags) = 1),
  aliases   nvarchar(max) NOT NULL CONSTRAINT df_notes_aliases DEFAULT N'[]'
                          CONSTRAINT ck_notes_aliases CHECK (ISJSON(aliases) = 1)
);

CREATE INDEX ix_notes_title ON notes (title);

CREATE TABLE links (
  id              int           NOT NULL CONSTRAINT pk_links PRIMARY KEY,
  source_note_id  int           NOT NULL CONSTRAINT fk_links_source REFERENCES notes (id) ON DELETE CASCADE,
  target          nvarchar(max) NOT NULL,
  -- No ON DELETE action: SQL Server refuses two cascading paths from links to notes
  -- (Postgres allows it). The importer replaces all rows at once, so it isn't needed.
  target_note_id  int           NULL CONSTRAINT fk_links_target REFERENCES notes (id),
  heading         nvarchar(max) NULL,
  block           nvarchar(max) NULL,
  alias           nvarchar(max) NULL,
  embed           bit           NOT NULL,
  attachment      bit           NOT NULL,
  line            int           NOT NULL
);

CREATE INDEX ix_links_source ON links (source_note_id);
CREATE INDEX ix_links_target_note ON links (target_note_id);

CREATE TABLE chunks (
  id               int           NOT NULL CONSTRAINT pk_chunks PRIMARY KEY,
  note_id          int           NOT NULL CONSTRAINT fk_chunks_note REFERENCES notes (id) ON DELETE CASCADE,
  chunk_index      int           NOT NULL,
  -- JSON array: ["Irene Adler", "In the story"]
  heading_path     nvarchar(max) NOT NULL CONSTRAINT ck_chunks_heading_path CHECK (ISJSON(heading_path) = 1),
  start_line       int           NOT NULL,
  end_line         int           NOT NULL,
  text             nvarchar(max) NOT NULL,
  word_count       int           NOT NULL,
  -- all-MiniLM-L6-v2 vectors, copied from Postgres (float32, 384 numbers).
  -- No vector index: those are preview in SQL Server 2025, and an exact scan
  -- of a few hundred passages takes milliseconds.
  embedding        VECTOR(384)   NULL,
  embedding_model  nvarchar(200) NULL,
  CONSTRAINT uq_chunks_note_index UNIQUE (note_id, chunk_index)
);
