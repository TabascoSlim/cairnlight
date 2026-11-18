# Cairnlight

Ask questions of an Obsidian vault and get answers that cite the exact note and passage. Built with Next.js, Postgres + pgvector, and Claude.

## What works today

The indexing layer is complete. Cairnlight reads a vault folder, parses every note (front matter, tags, aliases, headings and `[[wikilinks]]`, each with its line number), splits notes into passages that keep their heading path and line range, and stores everything in Postgres. Each note page shows its backlinks with the line that mentions it.

On the 57-note sample vault: 400 links resolved (2 point at notes that don't exist yet), 185 passages, 86 tests passing.

How it works and why it's built this way: [docs/DESIGN.md](docs/DESIGN.md).

## Roadmap

- Hybrid search: Postgres full-text plus local embeddings, merged with reciprocal rank fusion
- Cited answers from Claude, with every citation checked against the passages actually sent
- An eval suite for retrieval hit rate, citation accuracy, groundedness and "I don't know" handling
- A read-only MCP server so Claude Desktop can search the vault

## Run it locally

You need Node 22+ and Docker.

```bash
npm install
cp .env.example .env
npm run db:up        # Postgres 17 + pgvector in Docker, on host port 5433
npm run db:migrate   # applies db/migrations/*.sql
npm run ingest       # loads ./sample-vault (or: npm run ingest -- /path/to/vault)
npm run dev
```

Then open http://localhost:3000.

Re-running `npm run ingest` skips notes whose content hasn't changed (sha256) and removes notes whose files are gone. Add `-- --force` to re-parse everything.

`npm test` runs the unit tests, plus an integration test against a throwaway database when Postgres is running.

## Scripts

| Script | What it does |
| --- | --- |
| `npm run dev` | Next.js dev server |
| `npm run db:up` | Start Postgres and wait until it's healthy |
| `npm run db:migrate` | Apply new SQL migrations, once each |
| `npm run ingest` | Load a vault folder into the `notes` table |
| `npm test` | Vitest unit tests |
| `npm run typecheck` | Generate Next route types, then `tsc` |
| `npm run lint` | ESLint |

## Layout

```
db/migrations/        SQL migrations, applied in name order
scripts/              migrate.ts, ingest.ts (run with node + tsx)
src/app/              Next.js App Router pages: / (all notes), /notes/[id] (note + backlinks)
src/lib/db.ts         Postgres pool
src/lib/vault/        read.ts (walk the folder), parse.ts (front matter, tags, wikilinks),
                      chunk.ts (heading-based passages), ingest.ts (write it all to Postgres)
src/lib/notes.ts      queries for a note, its links and its backlinks
sample-vault/         public demo vault
```

## Sample vault

57 notes on *The Adventures of Sherlock Holmes* (Arthur Conan Doyle, 1892): the twelve stories, the characters, places and themes, all cross-linked with `[[wikilinks]]`. The notes are original summaries. The book is public domain ([Project Gutenberg #1661](https://www.gutenberg.org/ebooks/1661)).

## Privacy

Indexing happens on your machine. When you ask a question, only the few retrieved passages go to Claude to write the answer, never the whole vault.
