-- Parsed metadata, links (for backlinks) and chunks (for search and citations).

ALTER TABLE notes
  ADD COLUMN front_matter jsonb  NOT NULL DEFAULT '{}',
  ADD COLUMN tags         text[] NOT NULL DEFAULT '{}',
  ADD COLUMN aliases      text[] NOT NULL DEFAULT '{}';

CREATE INDEX notes_tags_idx ON notes USING gin (tags);

CREATE TABLE links (
  id              serial  PRIMARY KEY,
  source_note_id  integer NOT NULL REFERENCES notes (id) ON DELETE CASCADE,
  -- As written in the note: "Irene Adler", "Characters/Irene Adler", or "" for the same note
  target          text    NOT NULL,
  -- The note it resolves to, or NULL for a link to a note that doesn't exist (yet)
  target_note_id  integer REFERENCES notes (id) ON DELETE SET NULL,
  heading         text,
  block           text,
  alias           text,
  embed           boolean NOT NULL DEFAULT false,
  line            integer NOT NULL
);

CREATE INDEX links_source_idx ON links (source_note_id);
CREATE INDEX links_target_note_idx ON links (target_note_id);

CREATE TABLE chunks (
  id            serial  PRIMARY KEY,
  note_id       integer NOT NULL REFERENCES notes (id) ON DELETE CASCADE,
  chunk_index   integer NOT NULL,
  heading_path  text[]  NOT NULL,
  start_line    integer NOT NULL,
  end_line      integer NOT NULL,
  text          text    NOT NULL,
  word_count    integer NOT NULL,
  UNIQUE (note_id, chunk_index)
);

-- Existing notes were loaded before parsing existed: force the next ingest to re-read them all.
UPDATE notes SET content_hash = '';
