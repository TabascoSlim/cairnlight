# Design

Cairnlight's indexer turns a folder of Obsidian notes into rows that search and cited answers can build on. Every link, heading and passage keeps its line number, so an answer can point at the exact place in a note.

## Pipeline

`npm run ingest` sends every file through these steps. Each file type has its own importer; everything after the importer is the same for every type.

```
folder ─▶ files.ts ─▶ importer (Markdown or text) ─▶ passages ─▶ ingest.ts ─▶ Postgres ─▶ resolveLinks ─▶ embed pending chunks
             │                                                        │
             └─ same sha256 as last run ─▶ skip                      └─ a file that fails ─▶ import report (file, step, reason)
```

| File | What it does |
| --- | --- |
| `src/lib/import/files.ts` | Walks the folder for files an importer reads (`.md`, `.txt`), skipping `.obsidian`, `.trash`, `.git` and `attachments`. Records the path, the title (file name without its extension) and a sha256 of the contents. |
| `src/lib/import/passage.ts` | The common shape: a document (title, tags, aliases, metadata, links) and its passages (source path, text, heading path, location, tags and metadata). A location is a line range today; page (PDF) and section (Word) are reserved for later importers. |
| `src/lib/import/index.ts` | Picks the importer for a file by its extension. |
| `src/lib/import/importers/markdown.ts` | Markdown and Obsidian notes: parses them, then splits them into passages located by line range. |
| `src/lib/import/importers/text.ts` | Plain text: no headings, tags or links; blank lines separate paragraphs. Passages are located by line range. |
| `src/lib/import/markdown/parse.ts` | Reads a note line by line and returns front matter, tags, aliases, headings, wikilinks and code blocks, each with its line number. Front matter, tags and wikilinks each have their own file beside it (`frontmatter.ts`, `tags.ts`, `wikilinks.ts`). |
| `src/lib/import/chunk.ts` | Splits a document at its headings, then packs whole paragraphs into passages of at most 300 words. Each passage keeps its heading path and line range. Shared by both importers. |
| `src/lib/vault/ingest.ts` | For each changed file, writes the document, its links and its passages in one transaction. A file that fails to read, import, store or embed is listed in the import report with the step and reason, and the rest of the folder is still imported; its previous version, if any, is kept. Deletes documents whose files are gone, then resolves every link. |
| `src/lib/notes.ts` | Queries for a note, its outgoing links and its backlinks, with the line of text around each mention. |
| `src/lib/search/embed.ts` | Turns passages and queries into 384-number vectors with a local model (Transformers.js). |
| `src/lib/search/search.ts` | Keyword search, meaning search, and the merged ranking, with snippets. |

## Data model

| Table | Key columns |
| --- | --- |
| `notes` | `path` (unique), `title`, `content`, `content_hash`, `front_matter` (jsonb), `tags`, `aliases` |
| `links` | `source_note_id`, `target` (as written), `target_note_id` (null when the note doesn't exist), `heading`, `block`, `alias`, `embed`, `attachment` (a link to an image, PDF or other file), `line` |
| `chunks` | `note_id`, `chunk_index`, `heading_path`, `start_line`, `end_line`, `text`, `word_count`, `search_tsv` (full-text), `embedding` (vector(384)), `embedding_model` |
| `eval_runs` | `version`, `git_commit`, `label`, `answer_model`, `judge_model`, `question_count`, `summary` (jsonb) |
| `eval_results` | `run_id`, `question_id`, `result` (jsonb: retrieval, context, answer, citations, judge verdicts) |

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
| `![[whiteboard.png]]`, `[[report.pdf#page=2]]` | Attachment: listed with the note, never counted as a missing note. The file's contents aren't indexed. |
| `[[Irene Adler\|Irene]]` inside a table, with `\|` escaped | Link with alias; the backslash belongs to the separator |
| `` `[[not a link]]` `` or a fenced code block | Ignored |
| `#role/adversary` | Nested tag |
| `#123`, `C#sharp` | Not tags: a tag needs a non-digit and must start a line or follow whitespace |
| Links in front matter values | Counted, as Obsidian's backlinks do |

Inline code is replaced with spaces of the same length before links and tags are matched, so nothing inside code is picked up and every character keeps its column. Invalid YAML front matter is reported as a warning instead of stopping the ingest.

Attachments are recognised by Obsidian's own file types (images, PDF, audio, video, canvas): `Dr. Roylott` is a note, `scan.PNG` is not. Links are resolved with one hash join on two keys per note (title, and path without `.md`), so a large vault resolves in one pass rather than scanning every note for every link.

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
question ─▶ hybrid search (top 8, at most 3 per note) ─▶ + the best passage from a linked note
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

**At most three passages per note.** One long note can match a question in many places. Without a cap, "In The Man with the Twisted Lip, what street is the opium den on?" sent seven passages from the story and none from the Bar of Gold note that holds the answer. The cap leaves room for other notes.

**Obsidian-aware context.** After hybrid search, the links in the notes of the top three passages are followed to notes not already in the results, and the linked passage closest in meaning to the question is added. An earlier version followed only the first link on the top passage's own lines, which often picked an irrelevant note (John Watson rather than Bar of Gold). The eval suite measured both versions.

**Citation check after streaming.** The answer streams as the model writes it, then is replaced by the checked version. A citation to passage 42 when 9 were sent is removed, and the UI says so.

**Refusal is one exact phrase, with a fallback.** "I don't know based on your notes." is easy for a small model to copy and easy for code (and the eval) to detect. Small models still refuse in their own words ("Isa Whitney's wife is not mentioned in the passages. I don't know."), so a short answer that cites nothing and says it doesn't know in other words also counts as a refusal. An answer that cites a passage is always an answer, even with "I don't know the rest" in it, and long uncited text stays an uncited answer rather than passing as a refusal.

**Follow-ups are rewritten, not remembered.** Search matches one question at a time, so a follow-up like "you are wrong" finds random passages and gets a confident, cited, irrelevant answer. When the Ask page sends the last two turns, the model first rewrites the follow-up into a standalone question ("Is the sample ID format YYYY-CB-NNNNN?"); search, passages, the answer prompt and the citation check all run on the rewrite, unchanged. The page shows the rewrite, so a wrong reading is visible instead of silent. If the rewrite fails or comes back unusable, the question is used as asked. The eval runs single questions, so it doesn't measure this yet.

## Evals

```
evals/questions.json ─▶ for each question:
   search (hybrid, keyword, meaning) ─▶ retrieval scores
   answer pipeline (same code as /ask) ─▶ citation and refusal scores
   judge model ─▶ groundedness and correctness
─▶ score table, saved to Postgres and evals/runs/*.json
```

| File | What it does |
| --- | --- |
| `evals/questions.json` | 41 questions about the Sherlock vault: 15 direct, 10 linked (the answer needs a note the first one links to), 8 exact names or terms, 8 the vault can't answer. Each answerable one lists its expected notes, a reference answer and exact quotes as evidence. |
| `evals/lab-docs/questions.json` | 18 questions about the lab vault: 6 direct (3 of them in American spelling, since the documents use British spelling), 2 linked, 2 exact, 5 it can't answer, and 3 conflict questions, where a current document and an outdated one disagree. |
| `evals/questions.test.ts` | Keeps each vault's set honest as notes change: expected notes exist, quotes match word for word, linked pairs are linked, unanswerable questions stay unanswerable, and each conflict pairs a current note with one marked superseded that really gives a different value. |
| `src/lib/eval/score.ts` | Pure scoring rules: hit rate in the top 5, linked context, citations, refusals, judge verdicts, and the score table. |
| `src/lib/eval/judge.ts` | Splits an answer into cited claims, asks the judge model for a verdict per claim and for the whole answer, and parses its JSON. |
| `src/lib/eval/run.ts` | Runs each question through search and the real answer pipeline. A failed answer is recorded, not fatal. |
| `src/lib/eval/store.ts` | Saves runs to `eval_runs` / `eval_results` and to a JSON file, and finds the previous full run to compare against. |
| `src/lib/eval/history.ts` | Lists and loads the saved run files for the `/evals` page. A run id must name a file that is in the folder, so a URL can't open anything else. |
| `src/app/evals/page.tsx` | The `/evals` page: score table with changes, a chart of full runs, all runs, and every question with its search results, context, answer and verdict. |
| `scripts/eval.ts` | `npm run eval`, with `--no-judge`, `--only=D01,L03` and `--label=...`. |

**What each score means.** Retrieval hit rate: the question's main note is among the top 5 search results, measured for each search mode, so the benefit of hybrid search is a number, not a claim. Linked context: both notes of a linked question reach the model. Citations: every [n] points at a passage that was sent, and at least one points at an expected note. Groundedness: the judge's share of cited claims supported by the passages they cite ("partial" counts half). Correctness: the judge's grade against the reference answer. Honest "I don't know": refusals on unanswerable questions. False refusals: refusals on answerable ones, so a model can't score well by refusing everything. Conflicts: the answer gives the current value (say "72"); naming the outdated one too is fine, giving only the outdated one is counted separately, and a refusal is a miss. Speed: the typical (median) and slowest time from question to finished answer, so a change that makes answers better but much slower shows up.

**Code where code can decide, a judge only where it can't.** Retrieval, citations and refusals are exact checks. Only "is this claim supported by this passage" and "does this answer match the reference" need a model. The judge sees just the claim and the passages it cites, follows a fixed rubric, and must answer in JSON; one unreadable reply is retried, a second is recorded as unjudged rather than guessed.

**Grounded is not the same as current.** An outdated document is still "in the notes", so groundedness alone would pass an answer built on it. Conflict questions measure that failure on its own. The prompt has no rule about disagreeing passages yet, on purpose: the first lab run is the baseline that such a rule will be measured against.

**The question sets were reviewed by hand.** Before 0.9.0 they were drafts. Each question was approved, edited or replaced by the project owner, and the test that guards the set caught one proposed replacement that the notes could in fact answer. Questions that fail for real reasons (two answerable questions the model refuses, two partly right answers) were kept: cutting them would only raise the score.

**Scores compare only within one vault and question set.** Each run records its vault and a hash of its question file; `npm run eval` and the `/evals` page warn when the previous run used different questions.

**Runs are kept in the repo.** Each full run is written to `evals/runs/` with the version, commit and models used, so the score history survives rebuilding the database and every number in the README can be traced to a file.

**The page reads the files, not the database.** The files are the history of record: the same on every checkout, and they need no database to display. The score table on the page and the one `npm run eval` prints come from the same function (`scoreRows`), so the two can't disagree. The chart is plain server-rendered SVG; a handful of points doesn't need a chart library, and the page ships no client JavaScript of its own.

**"Worth a look" lists every score a question lost**, not just wrong answers: a correct answer whose main note wasn't in the top 5, a linked question missing its second note, a claim the judge only partly supported. Each question opens to show what search found, what was sent and what came back, which is usually enough to tell a retrieval problem from a model problem.

## MCP server

```
Claude Desktop ─stdio─▶ scripts/mcp.ts ─▶ createCairnlightServer() ─▶ read-only Postgres pool
                                            ├─ search_notes   (hybrid search)
                                            ├─ get_note       (note + line numbers, tags, links)
                                            ├─ list_backlinks (linking notes + the mentioning line)
                                            └─ ask_vault      (the full answer pipeline)
```

| File | What it does |
| --- | --- |
| `src/lib/mcp/server.ts` | The four tools, their input schemas (zod), read-only annotations, output formatting and size caps. Errors come back as tool errors with a readable message, never as crashes. |
| `scripts/mcp.ts` | Starts the server on stdio with a read-only pool and closes cleanly when the client goes away. |
| `scripts/mcp-stdout-guard.ts` | Imported first: sends all console output to stderr, because over stdio, stdout must carry only MCP messages and the embedding library logs with `console.log`. |

**Read-only twice.** The tools only run queries, and the pool is opened with `default_transaction_read_only=on`, so Postgres would reject a write even if a bug tried one. A test checks that a `DELETE` through that pool fails.

**Find notes the way people name them.** Title, path or alias, ignoring case. When nothing matches, the error lists close titles, so the calling model can retry instead of giving up.

**Line numbers in `get_note`.** Each line is prefixed with its number, so a model reading a note can cite the same line ranges that `search_notes` and `ask_vault` report.

**Text plus structure.** `search_notes` returns readable text for the model and the same results as structured content for clients that use it.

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

**Local model by default, Claude optional.** A local model (Llama 3.1 8B via Ollama) costs nothing and keeps the passages on the machine; Claude gives better answers and makes a stronger eval judge. Both sit behind the same interface, so switching is one environment variable. On the sample vault the local model answered four test questions correctly with valid citations and refused the unanswerable one, in 5 to 15 seconds once loaded.

**Claude settings.** `claude-opus-5-5` at medium effort, output capped at 4,096 tokens, and the server-side refusal fallback on, so a safety-classifier decline is retried on a fallback model inside the same call.

**One database per vault.** Each vault gets its own database on the same Postgres server, created on first ingest. Ingest mirrors a folder (notes not in it are removed), so two vaults sharing tables would wipe each other; separate databases also mean no query needs a vault filter, and a search can't leak passages from the other vault. The selected vault is a cookie set by a server action; an unknown value falls back to the default vault.

**Plain SQL, no ORM.** There are three tables, and the important queries (vector and full-text search in one place, batch inserts with `unnest`, link resolution in one statement) read more clearly as SQL.

## Testing

Database tests create a throwaway database each, run the real migrations, and drop it afterwards. On a laptop they skip themselves when Postgres isn't running. CI sets `REQUIRE_POSTGRES=1`, which turns that skip into a failure, so a green run means every test ran. A global setup step loads the embedding model once before the test files start in parallel; on a fresh machine they would otherwise all start the same 90 MB download and time out.

- `parse.test.ts`: 58 cases covering the rules above.
- `chunk.test.ts`: includes a property test over the whole sample vault that checks every body line lands in exactly one passage.
- `ingest.test.ts`: an integration test against a throwaway Postgres database, created and dropped on each run.
- `rrf.test.ts`, `tsquery.test.ts`, `params.test.ts`: rank fusion, query sanitising and URL parameters.
- `embed.test.ts`: the real model: vector size, determinism, batch independence, and paraphrased questions matching the right passage.
- `citations.test.ts`, `prompt.test.ts`, `providers.test.ts`: the citation check, the prompt format, and each provider against fake servers (split NDJSON lines, missing model, Ollama not running, refusals).
- `answer.test.ts`: the pipeline end to end on a throwaway database with the stub model: sources, streaming, stripped citations, refusals, linked passages, bad input, provider failures.
- `search.test.ts`: keyword, meaning and merged search end to end on a throwaway database: exact names, paraphrases, snippets, tag filters, re-embedding after a model change.
- `score.test.ts`, `judge.test.ts`: the scoring rules, claim splitting, the judge prompt and verdict parsing (including malformed replies and the retry).
- `run.test.ts`: the eval runner end to end on a throwaway database with stub answer and judge models, including a failed answer and saving runs.
- `evals/questions.test.ts`: the question set against the sample vault.
- `mcp/server.test.ts`: a real MCP client against the server over an in-memory transport: the tool list and annotations, each tool's output, lookups by alias and path, size caps, input limits, and the read-only connection.

## Security

Cairnlight has no accounts: it serves one person's notes to that person. So the defences are about keeping requests local, enforced in `src/proxy.ts` with the rules in `src/lib/request-guard.ts`:

| Threat | Defence |
| --- | --- |
| Another device on the network opens the app | `next dev` and `next start` bind to 127.0.0.1 |
| Another device connects to Postgres with the default password | Docker publishes the port on 127.0.0.1 only |
| DNS rebinding: a web page re-points its domain at 127.0.0.1 to read notes | Requests must name a local host (or one in `ALLOWED_HOSTS`); others get 421 |
| A web page posts to `/api/answer` to run (and bill) model calls | `Sec-Fetch-Site: cross-site` writes get 403; cross-site reads are already blocked by the browser |
| A crafted URL (`?run=../x`, `/notes/abc`) | Run ids must name a file in the folder listing; ids are checked as positive integers |
| HTML or script inside a note | Rendered as text by React; nothing uses `dangerouslySetInnerHTML` |
| SQL injection | Every query is parameterised; user words become tsquery terms of letters and digits only |
| A bug in the MCP server writing to the database | Its connection is read-only at the Postgres level |

Not defended: prompt injection from note text. A note can contain instructions aimed at the model. In the app the worst case is a bad answer. Through MCP, the text reaches Claude Desktop, whose other tools may be able to act on it. Cairnlight is built to run on your own machine; serving it to the public would also need accounts, rate limits and a spending cap on model calls.

## Known limitations

The note page streams, so a missing note shows the 404 page but returns HTTP 200: the status is sent before `notFound()` runs.

For the same reason, the browser's own jump to `#L20` fires before the note has rendered. A small client component scrolls to the highlighted passage once it exists.

The local model sometimes writes "[1] states that…" instead of citing at the end of a sentence, and gives thinner answers than Claude.

The local judge is harsher than it should be. In a hand check of its lowest verdicts, two correct answers were graded wrong (the Red-Headed League's pay, the fate of the *Lone Star*), so groundedness and correctness are likely understated. A stronger judge model (`JUDGE_PROVIDER=anthropic`) should fix this once an API key is set. In v0.9 it graded the Lone Star answer (E08) "wrong" and called its claim unsupported, though the passage says it almost word for word; v0.5 graded the identical answer, from the identical passages, "correct". Its verdicts on single questions can't be trusted, only its totals, roughly.

Refusals in other wording are recognised by a short list of phrases ("not mentioned", "the passages don't say", "I don't know"). A refusal worded some other way still counts as an answer. Runs before 0.9.0 used the exact phrase only, so their refusal scores are slightly stricter.

Speed depends on the machine's load. The same questions took a typical 11 s while the dev server and a browser were busy, and 3.7 s on a quiet machine. Compare speed only between runs made under the same conditions.

Each eval run is one sample: the model runs at a low but non-zero temperature, so a question can flip between runs. Small changes (one or two questions) are within that noise.

The first answer after Ollama starts takes 20 to 30 seconds while the model loads into memory.

Images and other attachments aren't read: text inside a screenshot or a photo of handwriting can't be found. Notes in a folder named `attachments`, and symlinked files or folders, are skipped.

Ingest mirrors one folder per vault: ingesting a different folder into the same vault removes the notes that aren't in it. New vaults are added in `src/lib/vaults.ts`, not from the app.

Conflict scoring checks for the current value as a whole word or number. An answer that states "72 hours" but then recommends 96 still passes that check; the judge's correctness grade is what catches it.

Search results (unlike the passages sent for an answer) can still show several passages from one note. Two story questions miss the top 5 because character notes about the same people rank above the story.
