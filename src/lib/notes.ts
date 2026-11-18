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

export async function getNote(id: number): Promise<Note | null> {
  const { rows } = await pool.query<Note>(
    "SELECT id, path, title, content, tags, aliases FROM notes WHERE id = $1",
    [id],
  );
  return rows[0] ?? null;
}

export async function getOutgoingLinks(noteId: number): Promise<OutgoingLink[]> {
  const { rows } = await pool.query<OutgoingLink>(
    `SELECT l.target, l.heading, l.embed, l.line,
            l.target_note_id AS "targetNoteId", t.title AS "targetTitle"
       FROM links l LEFT JOIN notes t ON t.id = l.target_note_id
      WHERE l.source_note_id = $1 AND l.target <> ''
      ORDER BY l.line, l.id`,
    [noteId],
  );
  return rows;
}

/** Notes that link to this one (self-links left out), grouped by linking note. */
export async function getBacklinks(noteId: number): Promise<Backlink[]> {
  const { rows } = await pool.query<{ noteId: number; title: string; line: number; text: string }>(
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
