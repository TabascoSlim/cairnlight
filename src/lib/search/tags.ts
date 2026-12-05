import type { Pool } from "pg";

export interface TaggedNote {
  id: number;
  title: string;
  path: string;
  tags: string[];
}

export interface TagCount {
  tag: string;
  notes: number;
}

/** Escapes % and _ so a typed tag is matched literally inside LIKE. */
const likeLiteral = (s: string) => s.replace(/[\\%_]/g, (c) => `\\${c}`);

/** Strips a leading # and spaces; empty means "no tag". */
export const cleanTag = (tag: string) => tag.trim().replace(/^#/, "").trim();

/**
 * Whole notes carrying this tag, or a nested tag under it ("role" matches "role/villain").
 * Ordered by path, which for the speech library is date order.
 */
export async function notesWithTag(pool: Pool, tag: string, limit = 200): Promise<TaggedNote[]> {
  const t = cleanTag(tag);
  if (!t) return [];
  const { rows } = await pool.query<TaggedNote>(
    `SELECT n.id, n.title, n.path, n.tags
       FROM notes n
      WHERE EXISTS (SELECT 1 FROM unnest(n.tags) x WHERE lower(x) = lower($1) OR lower(x) LIKE lower($2) || '/%')
      ORDER BY n.path
      LIMIT $3`,
    [t, likeLiteral(t), limit],
  );
  return rows;
}

/** Every tag in the vault with how many notes carry it, most used first. */
export async function tagCounts(pool: Pool): Promise<TagCount[]> {
  const { rows } = await pool.query<TagCount>(
    `SELECT min(t) AS tag, count(DISTINCT n.id)::int AS notes
       FROM notes n, unnest(n.tags) t
      GROUP BY lower(t)
      ORDER BY notes DESC, lower(t)`,
  );
  return rows;
}

export interface TagGroup {
  field: string;
  tags: TagCount[];
}

/**
 * Tags grouped by the front-matter field they came from (topics, tone, …), for vaults
 * whose front-matter fields double as tags. A field may hold one value or a list.
 */
export async function tagsByField(pool: Pool, fields: readonly string[]): Promise<TagGroup[]> {
  if (fields.length === 0) return [];
  const { rows } = await pool.query<{ field: string; tag: string; notes: number }>(
    `SELECT f.field, min(v) AS tag, count(DISTINCT n.id)::int AS notes
       FROM notes n
       CROSS JOIN unnest($1::text[]) AS f(field)
       CROSS JOIN LATERAL jsonb_array_elements_text(
         CASE jsonb_typeof(n.front_matter -> f.field)
           WHEN 'array' THEN n.front_matter -> f.field
           WHEN 'string' THEN jsonb_build_array(n.front_matter -> f.field)
           ELSE '[]'::jsonb
         END) AS v
      GROUP BY f.field, lower(v)
      ORDER BY f.field, notes DESC, lower(v)`,
    [fields],
  );
  return fields.map((field) => ({
    field,
    tags: rows.filter((r) => r.field === field).map(({ tag, notes }) => ({ tag, notes })),
  }));
}
