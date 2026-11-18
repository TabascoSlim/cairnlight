# Cairnlight

Ask questions of an Obsidian vault and get answers that cite the exact note and passage. Built with Next.js, Postgres + pgvector, and Claude.

**Status:** Notes are parsed (front matter, tags, aliases, headings, wikilinks), split into passages with line numbers, and each note page shows its backlinks. Search and answers come next.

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

Re-running `npm run ingest` skips notes whose content hasn't changed (sha256) and removes notes whose files are gone.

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
src/app/              Next.js App Router pages
src/lib/db.ts         Postgres pool
src/lib/vault/        reading the vault folder; parse.ts is the wikilink/tag parser (not written yet)
sample-vault/         public demo vault
```

## Sample vault

57 notes on *The Adventures of Sherlock Holmes* (Arthur Conan Doyle, 1892): the twelve stories, the characters, places and themes, all cross-linked with `[[wikilinks]]`. The notes are original summaries. The book is public domain ([Project Gutenberg #1661](https://www.gutenberg.org/ebooks/1661)).

## Privacy

Indexing happens on your machine. When you ask a question, only the few retrieved passages go to Claude to write the answer, never the whole vault.
