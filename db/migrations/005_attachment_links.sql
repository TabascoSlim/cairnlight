-- Links to images, PDFs and other files are attachments, not links to missing notes.
-- Existing rows are marked with the same extension list the parser uses
-- (ATTACHMENT_EXTENSIONS in src/lib/vault/parse.ts), so no re-ingest is needed.

ALTER TABLE links ADD COLUMN attachment boolean NOT NULL DEFAULT false;

UPDATE links SET attachment = true, target_note_id = NULL
 WHERE target ~* '(^|/)[^/]+\.(avif|bmp|gif|jpeg|jpg|png|svg|webp|heic|tif|tiff|pdf|flac|m4a|mp3|ogg|wav|3gp|mkv|mov|mp4|ogv|webm|canvas|base)$';
