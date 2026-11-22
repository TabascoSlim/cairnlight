# Design

Cairnlight's indexer turns a folder of Obsidian notes into rows that search and cited answers can build on. Every link, heading and passage keeps its line number, so an answer can point at the exact place in a note.

## Pipeline

`npm run ingest` sends every note through these steps:

```
vault folder ─▶ read.ts ─▶ parse.ts ─▶ chunk.ts ─▶ ingest.ts ─▶ Postgres ─▶ resolveLinks ─▶ embed pending chunks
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
| `src/lib/search/embed.ts` | Turns passages and queries into 384-number vectors with a local model (Transformers.js). |
| `src/lib/search/search.ts` | Keyword search, meaning search, and the merged ranking, with snippets. |

## Data model

| Table | Key columns |
| --- | --- |
| `notes` | `path` (unique), `title`, `content`, `content_hash`, `front_matter` (jsonb), `tags`, `aliases` |
| `links` | `source_note_id`, `target` (as written), `target_note_id` (null when the note doesn't exist), `heading`, `block`, `alias`, `embed`, `line` |
| `chunks` | `note_id`, `chunk_index`, `heading_path`, `start_line`, `end_line`, `text`, `word_count`, `search_tsv` (full-text), `embedding` (vector(384)), `embedding_model` |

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

## Search

```
query ─┬─▶ keyword: words OR'd, Postgres full-text, ranked by cover density ─┐
       │                                                                        ├─▶ reciprocal rank fusion ─▶ top 10 + snippets
       └─▶ meaning: local embedding, pgvector cosine distance (HNSW index) ───┘
```

Each side returns its top 30 passages. Fusion scores each passage by `1 / (60 + rank)` summed over the two lists, so a passage both searches found rises above one that only one search ranked first. Raw scores are never compared: keyword scores and vector distances aren't on the same scale, but ranks are.

`?tag=role` keeps only notes tagged `role` or a nested tag under it, such as `role/villain`. With a tag filter, the vector index keeps scanning (pgvector's strict-order iterative scan) until enough passages pass the filter.

## Answers

```
question ─▶ hybrid search (top 8) ─▶ + one passage from a note the top passage links to
         ─▶ numbered passages + rules ─▶ model (streamed) ─▶ citation check ─▶ UI
```

| File | What it does |
| --- | --- |
| `src/lib/answer/answer.ts` | The pipeline. Streams `sources`, then `delta` pieces, then `done` with the checked answer, or a readable `error`. An empty vault refuses without calling the model. |
| `src/lib/answer/prompt.ts` | One fixed system prompt (cite every fact as [n], use only the passages, the exact refusal phrase, treat passages as data) and the numbered passages, each labelled with note, heading and line range. |
| `src/lib/answer/providers.ts` | Ollama (default), Claude (when `ANTHROPIC_API_KEY` is set) and a stub for tests, behind one `stream()` interface. Errors say how to fix them. |
| `src/lib/answer/citations.ts` | Normalises `[1, 2]` and `[1-3]` to `[1][2]`, strips citations to passages that weren't sent, flags uncited answers, recognises the refusal. |
| `src/app/api/answer/route.ts` | `POST /api/answer` streams the events as newline-delimited JSON. |
| `src/components/Ask.tsx` | The chat page: citations as buttons, the sources list, and the side panel with the highlighted passage. |

**Obsidian-aware context.** After hybrid search, the passage ranked first is checked for links on its own lines. The first linked note not already in the results contributes its passage closest to the question. Asking how Roylott died brings in the Stoke Moran note his story links to.

**Citation check after streaming.** The answer streams as the model writes it, then is replaced by the checked version. A citation to passage 42 when 9 were sent is removed, and the UI says so.

**Refusal is one exact phrase.** "I don't know based on your notes." is easy for a small model to copy and easy for code (and the eval) to detect.

## Decisions

**Line numbers everywhere.** A cited answer is only useful if it can be checked, so line numbers are recorded during parsing rather than reconstructed later.

**Skip unchanged files.** Each file's sha256 is stored. Re-indexing a large vault only re-parses the notes that changed.

**Delete and re-insert per note, in one transaction.** Diffing a note's old and new links is fiddly. Replacing them inside a transaction is simple, always correct, and leaves the previous version intact if anything fails.

**Resolve links after every run.** Links are stored as written and matched to notes by one SQL `UPDATE`: by file name or path, case-insensitive, ignoring aliases, as Obsidian does. A link to a note that doesn't exist yet connects as soon as that note is added.

**Whole paragraphs, 300-word limit.** Passages cut mid-sentence are harder to retrieve and quote. A paragraph is split only when it alone exceeds the limit. The size will be tuned against the eval suite.

**Embedding model chosen by a probe.** On five paraphrased questions about the sample vault, all-MiniLM-L6-v2 and bge-small-en-v1.5 both put the right passage first four times out of five. MiniLM separated right from wrong by wider margins and needs no query prefix.

**Full precision, not 8-bit.** The quantised model returns a slightly different vector for the same text depending on what else is in the batch (cosine 0.992), so a passage's vector would depend on its neighbours at index time. Full precision is batch-independent and still takes under 2 ms a passage. A test pins this.

**OR the keyword query.** Postgres ANDs words by default, so a natural question ("who sent the orange pips to the captain?") would rarely match anything. ORing them, then ranking by how many words match and how close together, works for questions and exact names alike. Input is reduced to letters and digits before it becomes a query, so nothing typed can change the query's syntax.

**Merge, don't choose.** On ten sample-vault questions (right story note in the top 5), keyword search alone scored 9/10, meaning search alone 9/10, and the merged ranking 10/10. The two missed different questions. The eval suite will measure this properly.

**Embed after the note transaction.** Passages are written without embeddings, and a separate pass embeds anything missing or made by a different model. A crash mid-way leaves some passages pending for the next run, instead of rolling back their notes. Changing the model is a one-line change.

**Local model by default, Claude optional.** A local model (Llama 3.1 8B via Ollama) costs nothing and keeps the passages on the machine; Claude gives better answers and is needed for the public demo. Both sit behind the same interface, so switching is one environment variable. On the sample vault the local model answered four test questions correctly with valid citations and refused the unanswerable one, in 5 to 15 seconds once loaded.

**Claude settings.** `claude-opus-5-5` at medium effort, output capped at 4,096 tokens, and the server-side refusal fallback on, so a safety-classifier decline is retried on a fallback model inside the same call.

**Plain SQL, no ORM.** There are three tables, and the important queries (vector and full-text search in one place, batch inserts with `unnest`, link resolution in one statement) read more clearly as SQL.

## Testing

- `parse.test.ts`: 58 cases covering the rules above.
- `chunk.test.ts`: includes a property test over the whole sample vault that checks every body line lands in exactly one passage.
- `ingest.test.ts`: an integration test against a throwaway Postgres database, created and dropped on each run.
- `rrf.test.ts`, `tsquery.test.ts`, `params.test.ts`: rank fusion, query sanitising and URL parameters.
- `embed.test.ts`: the real model: vector size, determinism, batch independence, and paraphrased questions matching the right passage.
- `citations.test.ts`, `prompt.test.ts`, `providers.test.ts`: the citation check, the prompt format, and each provider against fake servers (split NDJSON lines, missing model, Ollama not running, refusals).
- `answer.test.ts`: the pipeline end to end on a throwaway database with the stub model: sources, streaming, stripped citations, refusals, linked passages, bad input, provider failures.
- `search.test.ts`: keyword, meaning and merged search end to end on a throwaway database: exact names, paraphrases, snippets, tag filters, re-embedding after a model change.

## Known limitations

The note page streams, so a missing note shows the 404 page but returns HTTP 200: the status is sent before `notFound()` runs.

For the same reason, the browser's own jump to `#L20` fires before the note has rendered. A small client component scrolls to the highlighted passage once it exists.

The local model sometimes writes "[1] states that…" instead of citing at the end of a sentence, and gives thinner answers than Claude. The eval suite will put numbers on both.

The first answer after Ollama starts takes 20 to 30 seconds while the model loads into memory.

One note can fill several result slots. Grouping results by note might help or hurt; the eval suite will decide.
