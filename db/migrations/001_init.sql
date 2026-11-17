-- Notes. Links and chunks are added in 002; each feature brings its own migration.

CREATE EXTENSION IF NOT EXISTS vector;

CREATE TABLE notes (
  id            serial PRIMARY KEY,
  -- Path relative to the vault root, with forward slashes: "Characters/Irene Adler.md"
  path          text        NOT NULL UNIQUE,
  -- Obsidian's note name: the file name without ".md". This is what [[wikilinks]] point at.
  title         text        NOT NULL,
  content       text        NOT NULL,
  -- sha256 of the file, so re-indexing skips notes that haven't changed
  content_hash  text        NOT NULL,
  line_count    integer     NOT NULL,
  word_count    integer     NOT NULL,
  file_mtime    timestamptz NOT NULL,
  indexed_at    timestamptz NOT NULL DEFAULT now()
);

CREATE INDEX notes_title_idx ON notes (lower(title));
