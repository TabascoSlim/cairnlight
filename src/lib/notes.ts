import type { Pool } from "pg";
import { pool } from "@/lib/db";

export interface Note {
  id: number;
  path: string;
  title: string;
  content: string;
  tags: string[];
  aliases: string[];
}

export interface OutgoingLink {
  target: string;
  heading: string | null;
  embed: boolean;
  /** A link to an image, PDF or other file rather than a note. */
  attachment: boolean;
  line: number;
  targetNoteId: number | null;
  targetTitle: string | null;
}

export interface Backlink {
  noteId: number;
  title: string;
  /** Each line in the linking note that mentions this one, with its text for context. */
  mentions: { line: number; text: string }[];
}

export async function getNote(id: number, db: Pool = pool): Promise<Note | null> {
  const { rows } = await db.query<Note>(
    "SELECT id, path, title, content, tags, aliases FROM notes WHERE id = $1",
    [id],
  );
  return rows[0] ?? null;
}

export async function getOutgoingLinks(noteId: number, db: Pool = pool): Promise<OutgoingLink[]> {
  const { rows } = await db.query<OutgoingLink>(
    `SELECT l.target, l.heading, l.embed, l.attachment, l.line,
            l.target_note_id AS "targetNoteId", t.title AS "targetTitle"
       FROM links l LEFT JOIN notes t ON t.id = l.target_note_id
      WHERE l.source_note_id = $1 AND l.target <> ''
      ORDER BY l.line, l.id`,
    [noteId],
  );
  return rows;
}

/** Notes that link to this one (self-links left out), grouped by linking note. */
export async function getBacklinks(noteId: number, db: Pool = pool): Promise<Backlink[]> {
  const { rows } = await db.query<{ noteId: number; title: string; line: number; text: string }>(
    `SELECT DISTINCT s.id AS "noteId", s.title, l.line,
            (string_to_array(s.content, E'\\n'))[l.line] AS text
       FROM links l JOIN notes s ON s.id = l.source_note_id
      WHERE l.target_note_id = $1 AND l.source_note_id <> $1
      ORDER BY s.title, l.line`,
    [noteId],
  );
  const byNote = new Map<number, Backlink>();
  for (const r of rows) {
    const entry = byNote.get(r.noteId) ?? { noteId: r.noteId, title: r.title, mentions: [] };
    entry.mentions.push({ line: r.line, text: (r.text ?? "").replace(/\r$/, "").trim() });
    byNote.set(r.noteId, entry);
  }
  return [...byNote.values()];
}

/**
 * Finds a note the way a person names it: by title, then by path (with or
 * without ".md"), then by alias, ignoring case. Returns null if none match.
 */
export async function findNoteByName(name: string, db: Pool = pool): Promise<Note | null> {
  const { rows } = await db.query<Note>(
    `SELECT id, path, title, content, tags, aliases FROM notes
      WHERE lower(title) = lower($1)
         OR lower(regexp_replace(path, '\\.md$', '', 'i')) = lower(regexp_replace($1, '\\.md$', '', 'i'))
         OR EXISTS (SELECT 1 FROM unnest(aliases) a WHERE lower(a) = lower($1))
      ORDER BY (lower(title) = lower($1)) DESC, length(path), path
      LIMIT 1`,
    [name.trim()],
  );
  return rows[0] ?? null;
}

/** Up to `limit` note titles that contain the given text, for "did you mean" hints. */
export async function similarNoteTitles(name: string, limit = 5, db: Pool = pool): Promise<string[]> {
  const words = name.toLowerCase().match(/[\p{L}\p{N}]+/gu) ?? [];
  if (words.length === 0) return [];
  const { rows } = await db.query<{ title: string }>(
    `SELECT title FROM notes
      WHERE (SELECT count(*) FROM unnest($1::text[]) w WHERE lower(title) LIKE '%' || w || '%') > 0
      ORDER BY (SELECT count(*) FROM unnest($1::text[]) w WHERE lower(title) LIKE '%' || w || '%') DESC, title
      LIMIT $2`,
    [words, limit],
  );
  return rows.map((r) => r.title);
}
