# Design

Cairnlight's indexer turns a folder of Obsidian notes into rows that search and cited answers can build on. Every link, heading and passage keeps its line number, so an answer can point at the exact place in a note.

## Pipeline

`npm run ingest` sends every note through these steps:

```
vault folder ─▶ read.ts ─▶ parse.ts ─▶ chunk.ts ─▶ ingest.ts ─▶ Postgres ─▶ resolveLinks
                  │
                  └─ same sha256 as last run ─▶ skip
```

| File | What it does |
| --- | --- |
| `src/lib/vault/read.ts` | Walks the folder for `.md` files, skipping `.obsidian`, `.trash`, `.git` and `attachments`. Records the path, the title (file name without `.md`) and a sha256 of the contents. |
| `src/lib/vault/parse.ts` | Reads a note line by line and returns front matter, tags, aliases, headings, wikilinks and code blocks, each with its line number. |
| `src/lib/vault/chunk.ts` | Splits a note at its headings, then packs whole paragraphs into passages of at most 300 words. Each passage keeps its heading path and line range. |
| `src/lib/vault/ingest.ts` | For each changed note, writes the note, its links and its passages in one transaction. Deletes notes whose files are gone, then resolves every link. |
| `src/lib/notes.ts` | Queries for a note, its outgoing links and its backlinks, with the line of text around each mention. |

## Data model

| Table | Key columns |
| --- | --- |
| `notes` | `path` (unique), `title`, `content`, `content_hash`, `front_matter` (jsonb), `tags`, `aliases` |
| `links` | `source_note_id`, `target` (as written), `target_note_id` (null when the note doesn't exist), `heading`, `block`, `alias`, `embed`, `line` |
| `chunks` | `note_id`, `chunk_index`, `heading_path`, `start_line`, `end_line`, `text`, `word_count` |

Migrations are plain SQL in `db/migrations/`, applied once each, in name order, by `scripts/migrate.ts`.

## Parsing rules

These follow Obsidian's own behaviour.

| Input | Result |
| --- | --- |
| `[[Irene Adler\|the woman]]` | Link to Irene Adler, shown as "the woman" |
| `[[A Scandal in Bohemia#The photograph]]` | Link to a heading |
| `[[Note#^quote1]]` | Link to a block |
| `[[#Methods]]` | Link within the same note |
| `![[Baker Street map]]` | Embed |
| `[[Irene Adler\|Irene]]` inside a table, with `\|` escaped | Link with alias; the backslash belongs to the separator |
| `` `[[not a link]]` `` or a fenced code block | Ignored |
| `#role/adversary` | Nested tag |
| `#123`, `C#sharp` | Not tags: a tag needs a non-digit and must start a line or follow whitespace |
| Links in front matter values | Counted, as Obsidian's backlinks do |

Inline code is replaced with spaces of the same length before links and tags are matched, so nothing inside code is picked up and every character keeps its column. Invalid YAML front matter is reported as a warning instead of stopping the ingest.

Not handled, by choice: setext headings, indented code blocks, `%%comments%%`, and inline code that wraps onto the next line. They are rare in real vaults.

## Decisions

**Line numbers everywhere.** A cited answer is only useful if it can be checked, so line numbers are recorded during parsing rather than reconstructed later.

**Skip unchanged files.** Each file's sha256 is stored. Re-indexing a large vault only re-parses the notes that changed.

**Delete and re-insert per note, in one transaction.** Diffing a note's old and new links is fiddly. Replacing them inside a transaction is simple, always correct, and leaves the previous version intact if anything fails.

**Resolve links after every run.** Links are stored as written and matched to notes by one SQL `UPDATE`: by file name or path, case-insensitive, ignoring aliases, as Obsidian does. A link to a note that doesn't exist yet connects as soon as that note is added.

**Whole paragraphs, 300-word limit.** Passages cut mid-sentence are harder to retrieve and quote. A paragraph is split only when it alone exceeds the limit. The size will be tuned against the eval suite.

**Plain SQL, no ORM.** There are three tables, and the important queries (batch inserts with `unnest`, link resolution in one statement) read more clearly as SQL.

## Testing

- `parse.test.ts`: 58 cases covering the rules above.
- `chunk.test.ts`: includes a property test over the whole sample vault that checks every body line lands in exactly one passage.
- `ingest.test.ts`: an integration test against a throwaway Postgres database, created and dropped on each run.

## Known limitations

The note page streams, so a missing note shows the 404 page but returns HTTP 200: the status is sent before `notFound()` runs.
