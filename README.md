# Cairnlight

Ask questions of an Obsidian vault and get answers that cite the exact note and passage. Built with Next.js, Postgres + pgvector, and Claude.

## What works today

The indexing layer is complete. Cairnlight reads a vault folder, parses every note (front matter, tags, aliases, headings and `[[wikilinks]]`, each with its line number), splits notes into passages that keep their heading path and line range, and stores everything in Postgres. Each note page shows its backlinks with the line that mentions it.

Search is hybrid: Postgres full-text search for exact names and terms, plus meaning search with a small embedding model that runs locally, merged into one ranking. Each result opens its note with the matching lines highlighted. The same search is available as JSON at `/api/search`.

Ask a question at `/ask` and get a streamed answer where every claim cites a passage as [1], [2]. Clicking a citation opens that note in a side panel with the passage highlighted. Citations to passages that weren't sent are stripped before you see them, and when the notes don't hold the answer, it says "I don't know based on your notes." instead of guessing. Answers come from a local model through [Ollama](https://ollama.com) by default, so nothing leaves your machine. Set an Anthropic API key to use Claude instead.

On the 57-note sample vault: 400 links resolved (2 point at notes that don't exist yet), 185 passages, all embedded in about 4 seconds, 245 tests passing.

How it works and why it's built this way: [docs/DESIGN.md](docs/DESIGN.md).

## Eval scores

`npm run eval` runs 40 questions about the sample vault through search, the answer pipeline and a judge model. Latest run, v0.5.0, with Llama 3.1 8B answering and judging locally:

| Score | Result |
| --- | --- |
| Retrieval hit rate (right note in the top 5) | 91% (30/33) |
| &nbsp;&nbsp;keyword only / meaning only | 91% / 85% |
| Linked questions: both notes reach the model | 90% (9/10) |
| Citations point at passages that were sent | 100% (33/33) |
| Groundedness (cited claims supported by their passage) | 88% |
| Answer correctness (judge vs reference answer) | 94% |
| Honest "I don't know" on unanswerable questions | 71% (5/7) |
| False refusals on answerable questions (lower is better) | 6% (2/33) |

**One change, measured.** The first run refused three answerable linked questions. In each, one long note filled most of the passages sent to the model, and the link step followed the wrong link. Capping each note at three passages and choosing the linked passage closest to the question raised linked context from 80% to 90%, cut false refusals from 3 to 2, and lifted correctness from 92% to 94%. Both runs are in [evals/runs/](evals/runs/).

How the scores are computed: [docs/DESIGN.md](docs/DESIGN.md#evals).

## Roadmap

Each version adds one capability. See [CHANGELOG.md](CHANGELOG.md) for what each release contains.

| Version | Status | What it adds |
| --- | --- | --- |
| 0.1 | Done | Foundation: app, database, sample vault |
| 0.2 | Done | Parser, chunker, links and backlinks |
| 0.3 | Done | Hybrid search |
| 0.4 | Done | Cited answers, local or Claude |
| 0.5 | Done | Eval suite, first scores, one measured improvement |
| 0.6 | Next | Read-only MCP server for Claude Desktop |
| 0.7 | | `/evals` page charting scores over time |
| 0.8 | | Public demo: hosted database, rate limits, deploy |
| 0.9 | | Visual polish, README with scores, demo video |
| 1.0 | | Launch |

## Run it locally

You need Node 22+, Docker, and [Ollama](https://ollama.com) for answers (or an Anthropic API key).

```bash
npm install
cp .env.example .env
npm run db:up        # Postgres 17 + pgvector in Docker, on host port 5433
npm run db:migrate   # applies db/migrations/*.sql
npm run ingest       # loads ./sample-vault (or: npm run ingest -- /path/to/vault)
ollama pull llama3.1:8b   # the local answer model, about 5 GB; needs ~16 GB RAM
npm run dev
```

Then open http://localhost:3000/ask, or try search:

```bash
curl 'localhost:3000/api/search?q=swamp+adder&mode=hybrid'
```

The first `npm run ingest` downloads the embedding model (all-MiniLM-L6-v2, about 90 MB) from Hugging Face into `.cache/`. After that, indexing and search run offline.

To use Claude for answers instead, add `ANTHROPIC_API_KEY=...` to `.env` (API usage is billed separately from a Claude subscription). `LLM_PROVIDER`, `OLLAMA_MODEL` and `CLAUDE_MODEL` override the defaults; see `.env.example`.

Re-running `npm run ingest` skips notes whose content hasn't changed (sha256) and removes notes whose files are gone. Add `-- --force` to re-parse everything.

`npm test` runs the unit tests, plus an integration test against a throwaway database when Postgres is running.

## Scripts

| Script | What it does |
| --- | --- |
| `npm run dev` | Next.js dev server |
| `npm run db:up` | Start Postgres and wait until it's healthy |
| `npm run db:migrate` | Apply new SQL migrations, once each |
| `npm run ingest` | Load a vault folder: notes, links, passages and embeddings |
| `npm run eval` | Run the eval suite and save the scores (`--no-judge`, `--only=D01,L03`, `--label=...`) |
| `npm test` | Vitest unit tests |
| `npm run typecheck` | Generate Next route types, then `tsc` |
| `npm run lint` | ESLint |

## Layout

```
db/migrations/        SQL migrations, applied in name order
scripts/              migrate.ts, ingest.ts (run with node + tsx)
src/app/              Next.js App Router pages: / (all notes), /ask, /search, /notes/[id] (note + backlinks);
                      /api/answer (streamed NDJSON), /api/search, /api/notes/[id]
src/lib/db.ts         Postgres pool
src/lib/vault/        read.ts (walk the folder), parse.ts (front matter, tags, wikilinks),
                      chunk.ts (heading-based passages), ingest.ts (write it all to Postgres)
src/lib/notes.ts      queries for a note, its links and its backlinks
src/lib/search/       embed.ts (local embeddings), rrf.ts (rank fusion), search.ts (keyword + meaning)
src/lib/answer/       providers.ts (Ollama, Claude), prompt.ts, answer.ts (pipeline), citations.ts (check)
src/components/       Ask (chat + source panel), NoteLines, SearchForm, Snippet, Nav
src/test/db.ts        throwaway databases for integration tests
sample-vault/         public demo vault
```

## Sample vault

57 notes on *The Adventures of Sherlock Holmes* (Arthur Conan Doyle, 1892): the twelve stories, the characters, places and themes, all cross-linked with `[[wikilinks]]`. The notes are original summaries. The book is public domain ([Project Gutenberg #1661](https://www.gutenberg.org/ebooks/1661)).

## Privacy

Indexing happens on your machine. With the default local model, answering does too: nothing leaves your Mac. With Claude, only the few retrieved passages are sent to write the answer, never the whole vault.
