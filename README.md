# Cairnlight

[![CI](https://github.com/TabascoSlim/cairnlight/actions/workflows/ci.yml/badge.svg)](https://github.com/TabascoSlim/cairnlight/actions/workflows/ci.yml)

Ask questions of an Obsidian vault and get answers that cite the exact note and passage. Built with Next.js, Postgres + pgvector, and Claude.

![One-minute demo: the lab docs vault answers "What is the default salt fog test duration?" with a citation; clicking it opens the procedure with the passage highlighted; the follow-up "is it not 96 hours?" is rewritten into a full question; "How much does a salt fog test cost?" gets "I don't know based on your notes."; then switching to the Sherlock Holmes vault and asking there](docs/demo.gif)

> **For reviewers:** Cairnlight answers questions from a notes vault, cites the exact passage behind each claim, and says "I don't know based on your notes." instead of guessing.
>
> On 59 hand-reviewed eval questions: 88–96% groundedness, and 100% honest "I don't know" on the questions the notes can't answer.
>
> How it was built: [How I built this with AI](#how-i-built-this-with-ai) · Use it from Claude: [Claude Desktop (MCP)](#use-it-from-claude-desktop-mcp)

| Hybrid search | A note with its backlinks | Eval scores over time |
| --- | --- | --- |
| ![Searching the lab docs for how often the xenon chamber is calibrated, with matched words highlighted](docs/screenshots/search.png) | ![The Xenon Lamp Handling procedure with a passage highlighted and the notes that link to it](docs/screenshots/note.png) | ![The evals page: score table and chart across runs](docs/screenshots/evals.png) |

## What works today

The indexing layer is complete. Cairnlight reads a vault folder, parses every note (front matter, tags, aliases, headings and `[[wikilinks]]`, each with its line number), splits notes into passages that keep their heading path and line range, and stores everything in Postgres. Each note page shows its backlinks with the line that mentions it.

Search is hybrid: Postgres full-text search for exact names and terms, plus meaning search with a small embedding model that runs locally, merged into one ranking. Each result opens its note with the matching lines highlighted. The same search is available as JSON at `/api/search`.

Ask a question at `/ask` and get a streamed answer where every claim cites a passage as [1], [2]. Clicking a citation opens that note in a side panel with the passage highlighted. Follow-ups work too: "is it not 96 hours?" is rewritten into a full question using the previous turn, and the page shows what was searched. Citations to passages that weren't sent are stripped before you see them, and when the notes don't hold the answer, it says "I don't know based on your notes." instead of guessing. Answers come from a local model through [Ollama](https://ollama.com) by default, so nothing leaves your machine. Set an Anthropic API key to use Claude instead.

On the 57-note sample vault: 400 links resolved (2 point at notes that don't exist yet), 185 passages, all embedded in about 4 seconds, 407 tests passing.

Three sample vaults ship with it, each in its own Postgres database: the Sherlock Holmes study notes; `lab-docs`, the document library of a fictional weathering-test lab; and `speech-library`, 50 U.S. presidential speeches (see [Speech library demo](#speech-library-demo)). Switch between them at the top right of any page; search, answers, notes and evals all follow the selected vault.

Claude Desktop can use the same notes through Cairnlight's read-only MCP server: search, read a note, list backlinks, or ask for a cited answer.

How it works and why it's built this way: [docs/DESIGN.md](docs/DESIGN.md).

## Eval scores

`npm run eval` runs a fixed question set through search, the answer pipeline and a judge model: 41 questions for the Sherlock vault and 18 for the lab vault, each reviewed by hand. The runs shown are Sherlock v0.9.0 and lab docs v1.0.0, with Llama 3.1 8B answering and judging locally on a MacBook. Later runs on the same questions score within two points of these; see [docs/BASELINE_SCORES.md](docs/BASELINE_SCORES.md).

| Score | Sherlock | Lab docs |
| --- | --- | --- |
| Retrieval hit rate (right note in the top 5) | 91% (30/33) | 92% (12/13) |
| &nbsp;&nbsp;keyword only / meaning only | 91% / 85% | 92% / 92% |
| Linked questions: both notes reach the model | 90% (9/10) | 100% (2/2) |
| Citations point at passages that were sent | 100% (31/31) | 100% (13/13) |
| Groundedness (cited claims supported by their passage) | 88% | 96% |
| Answer correctness (judge vs reference answer) | 90% | 96% |
| Honest "I don't know" on unanswerable questions | 100% (8/8) | 100% (5/5) |
| False refusals on answerable questions (lower is better) | 6% (2/33) | 0% (0/13) |
| Outdated document: answer gives the current value | – | 100% (3/3) |
| Speed: typical / slowest answer | 3.7 s / 12.3 s | 2.3 s / 8.5 s |

**How to read these.** Each set was run twice on the same questions, and the scores matched within one claim, so they aren't one lucky run. Scores only compare within a vault and its question set: the lab set is smaller and easier, not proof the lab vault works better. The lab vault includes a deliberately outdated customer FAQ; on one of the three conflict questions the model gave both the old and the new value without saying which is current, which a prompt rule for disagreeing documents should fix. The local judge is the weakest part: it graded the same Lone Star answer, from the same passages, correct in v0.5 and wrong in v0.9, though the note says it almost word for word. Speed depends on what else the machine is doing (the same questions took 11 s each while the dev server and a browser were busy), so only compare runs made under the same conditions.

**American spelling.** The lab documents are written in British English ("colour", "litre"), and keyword search treats "color" and "colour" as different words: a keyword search for "color" finds nothing. Three lab questions ask in American spelling. All three are answered correctly, because meaning search still finds the right document. The one retrieval miss in the lab set is one of them, "How many liters does the salt fog cabinet hold?", but spelling isn't the cause: with "litres" the Equipment List also ranks 7th, behind five passages from the salt fog procedure. The answer step keeps at most three passages per note, which is what let the right one through.

**One change, measured.** The first run refused three answerable linked questions. In each, one long note filled most of the passages sent to the model, and the link step followed the wrong link. Capping each note at three passages and choosing the linked passage closest to the question raised linked context from 80% to 90%, cut false refusals from 3 to 2, and lifted correctness from 92% to 94%. Both runs are in [evals/runs/](evals/runs/).

The `/evals` page shows every saved run: the score table with changes since the previous run, a chart of scores over time, and each question with what search found, what was sent to the model, the answer and the judge's verdict. How the scores are computed: [docs/DESIGN.md](docs/DESIGN.md#evals).

## Speech library demo

The third sample vault, `speech-library/`, is a small version of a real communications job: turning years of a leader's speeches into organized, AI-ready data, then helping writers draft faster from it. It holds 50 U.S. presidential speeches from 1949 to 2017, by 11 presidents from Truman to Obama: inaugurals, State of the Union addresses, farewells, disaster and memorial addresses, commencements, and space speeches. Works of the U.S. federal government are public domain, and every transcript comes from the *Public Papers of the Presidents* on [GovInfo](https://www.govinfo.gov), with no third-party notes or commentary.

**Data prep.** 32 speeches (1991–2017) were published as text and cleaned by script. 18 older ones (1949–1979) exist only as scanned books, so their text was read from the scan, put back in reading order across two columns, and corrected by hand where the scan misread a word. Every correction is listed in `scripts/speech-library/ocr_corrections.tsv`, and rebuilding all 50 files from the original downloads gives the same files byte for byte.

**Naming and tagging.** [docs/SPEECH_RULES.md](docs/SPEECH_RULES.md) is a one-page rulebook: file names like `1961-01-20_kennedy_inaugural.md`, and front matter with date, speaker, event type, audience, up to three topics, and tone, each from a fixed list. `npm run check:speeches` checks every file against the rules and lists any that break them. The tags also work in search: a tag with no search words, such as `#space`, lists every speech tagged with it, and an empty Search page shows every tag grouped by field.

**Cited answers.** Ask "What has been said about the space program?" and every sentence names the speaker and year and cites the exact passage, which opens with the lines highlighted.

**Draft in their voice.** The Draft page takes a speaker and a topic, finds that speaker's three most similar past speeches, and writes a short opening paragraph in their style. The result is labeled as a draft for a human to edit, and shows which passages it drew on. Before you see it, it is checked for sentences without a citation, quotations that aren't in any passage, and runs of 8 or more words copied straight from a speech.

**Evals.** 10 hand-checked questions, including 3 the speeches can't answer (artificial intelligence, COVID-19, Bitcoin). First run, with Llama 3.1 8B answering and judging locally:

| Score | Speech library |
| --- | --- |
| Retrieval hit rate (right speech in the top 5) | 86% (6/7) |
| Citations point at passages that were sent | 100% (7/7) |
| Groundedness (cited claims supported by their passage) | 92% (12/13) |
| Answer correctness (judge vs reference answer) | 92% (5.5/6) |
| Honest "I don't know" on unanswerable questions | 100% (3/3) |
| False refusals on answerable questions (lower is better) | 0% (0/7) |

The one miss is the broad space question: the top 5 results came only from the 2004 and 2010 space speeches, because Kennedy's Rice University speech never says "space program". The judge's one "unsupported" verdict was wrong when checked by hand: the passage it was given does say it.

### How I split the work

I chose the project and its goal: a demo that mirrors a corporate communications role, built on public-domain speeches so it can be shared. I broke it into six steps (the library, the rulebook and checker, cited answers, drafting, evals, this README) and set the rules up front: plain transcripts only, no changes to the existing vaults or their scores, and nothing committed without my OK. I picked the source and the mix of presidents, and tested every step myself before moving on.

Claude wrote most of the code and the data scripts, proposed the tag lists and eval questions for me to review, and explained each step before doing it.

**Problems testing found, and how they were fixed:**

1. **A draft made up a quotation.** A Kennedy-style draft quoted a line that isn't in any of the passages and cited it anyway. The prompt now says not to quote anyone, and every draft is checked for quotations that don't appear in its passages. Before the change, 1 of 6 test drafts had an invented quote; after, 0 of 6.
2. **The page layout broke sentences in two.** In the published XML, a page break can split one paragraph, and line ends split words ("dis- pute"). The cleaning script now rejoins both, and a full rebuild confirmed no words were lost.
3. **A hidden index tag leaked into a speech.** The Columbia address listed "Laurel Clark; Blair Salton Capt. David Brown": the end of her full name, left over from a broken tag in the source file. The cleaning script now drops it, and a scan of every downloaded file found no other case.
4. **Topic tags didn't work in search.** Filtering by `#space` returned nothing, because topics were stored as data, not tags. The speech vault now treats its topic, event, audience and tone fields as tags; the other vaults are unchanged.
5. **The eval judge isn't fully reliable.** It marked one true claim as unsupported and returned an unreadable verdict on another question. I check its calls by hand before trusting a score.

## How I built this with AI

I built Cairnlight with **Claude** as my coding partner, as practice for the kind of work an AI business application needs: answers people can check, measured instead of assumed.

**How I split the work.** I decided what Cairnlight should do, broke it into versions with one capability each, and reviewed and tested every change, both in the app and through the evals. Claude wrote most of the code. I reviewed every eval question myself and made the calls on what to fix, what to measure and what to leave as a known limitation.

**Real problems I hit and how they got solved:**

1. **Follow-up questions got confident, cited, irrelevant answers.** I followed up an answer with "it should be that", and the app searched for those words alone. The answer cited real passages but had nothing to do with the question: grounded is not the same as relevant. Follow-ups are now rewritten into a standalone question using the last two turns, and the page shows what was actually searched, so a wrong rewrite is visible.
2. **The app and its database were open to the local network.** The dev server listened on every interface, and Postgres accepted connections from other machines with the default password. Both now listen on 127.0.0.1 only, and every request is checked: requests addressed to an unknown host name are refused (blocking DNS rebinding), and so are form posts from other sites.
3. **A second vault would have wiped the first.** Loading a folder mirrors it into the database, so loading the lab documents would have deleted the Sherlock Holmes notes. I chose one database per vault on the same server: no query needs a vault filter, and a search can never return another vault's notes.
4. **An eval question I was about to add was answerable.** A question meant to test "I don't know" turned out to be answered in the notes. The question-set tests caught it: every "should refuse" question is checked against the notes for the words a real answer would need. I picked a different question.
5. **A score jumped from 71% to 100%, and the model hadn't changed.** On the same questions the app gave word-for-word the same answers. One question was unfair (the notes did mention the princess), and the scorer missed a refusal worded in the model's own words. I wrote that down instead of claiming an improvement, and I read that score next to false refusals, because refusing everything would also score 100%.
6. **The grader isn't reliable on single questions.** The local model that grades answers marked the same answer, from the same passages, correct in one run and wrong in the next. I now run each eval twice and only treat changes bigger than that noise as real.
7. **Speed numbers depended on the machine, not the app.** The same questions took 11 seconds each while other programs were busy and 3.7 seconds when the machine was quiet. Evals now record typical and slowest answer time, and runs are only compared under the same conditions.
8. **Testing it myself found what the evals didn't.** Answers showed raw `[[Note]]` link brackets, and the lab vault suggested Sherlock Holmes questions. Both are fixed, and switching vaults now starts a fresh conversation so context can't carry over between vaults.

## Roadmap

Each version adds one capability. See [CHANGELOG.md](CHANGELOG.md) for what each release contains.

| Version | Status | What it adds |
| --- | --- | --- |
| 0.1 | Done | Foundation: app, database, sample vault |
| 0.2 | Done | Parser, chunker, links and backlinks |
| 0.3 | Done | Hybrid search |
| 0.4 | Done | Cited answers, local or Claude |
| 0.5 | Done | Eval suite, first scores, one measured improvement |
| 0.6 | Done | Read-only MCP server for Claude Desktop |
| 0.7 | Done | `/evals` page: scores over time, per-question drill-down |
| 0.8 | Done | Continuous integration: every push runs the tests against Postgres; README screenshots |
| 0.9 | Done | Second vault with an outdated document, follow-up questions, reviewed question sets, speed in every run |
| 1.0 | Done | How the work was split, documentation end to end, screenshots of both vaults |
| 1.1 | Done | Speech library demo: 50 presidential speeches, tagging rules, search by tag, drafting in a speaker's voice, speech evals |

Later: a stronger judge model (Claude, with an API key), a prompt rule for documents that disagree, measured against the lab baseline, and search text inside images (screenshots, photos of handwriting) with OCR, highlighting the matched words on the image.

## Use it from Claude Desktop (MCP)

Cairnlight runs as a local [MCP](https://modelcontextprotocol.io) server, so Claude Desktop can search your notes instead of guessing. It offers four tools:

| Tool | Input | Returns |
| --- | --- | --- |
| `search_notes` | A query, optional tag, optional limit (up to 20) | The best-matching passages with note title, section, line range and snippet |
| `get_note` | A note title, path or alias | The whole note with line numbers, its tags, aliases and outgoing links |
| `list_backlinks` | A note title, path or alias | The notes that link to it, with the line of each mention |
| `ask_vault` | A question | Cairnlight's cited answer and the passages it cites, same as `/ask` |

Every tool is read-only: the server's database connection is opened read-only by Postgres itself, and nothing touches the files. Inputs are length-checked and every result is capped at 20,000 characters.

Ingest your vault first (`npm run ingest -- /path/to/vault`) and keep Postgres running. Then add this to Claude Desktop's config (Settings → Developer → Edit Config), using your own path to this folder, and restart Claude Desktop:

```json
{
  "mcpServers": {
    "cairnlight": {
      "command": "npm",
      "args": ["--prefix", "/path/to/cairnlight", "run", "-s", "mcp"]
    }
  }
}
```

If Claude Desktop can't find `npm`, use its full path (`which npm`). To try the server without Claude Desktop, run `npx @modelcontextprotocol/inspector npm run -s mcp`.

## Optional: search on SQL Server (C#)

An alternative search backend, in progress, for teams that run on Microsoft's stack. It's optional: the app itself still searches Postgres, and nothing here is needed to run Cairnlight.

- `search-api/Cairnlight.Import` copies a vault from Postgres into SQL Server 2025: notes, links and passages with their embeddings and ids, so both databases search exactly the same vectors.
- `search-api/Cairnlight.SearchApi` is a small ASP.NET Core service on 127.0.0.1:5288. `POST /search` takes a vault and a question's 384-number vector and returns the closest passages, using SQL Server's `VECTOR` type and `VECTOR_DISTANCE`. It does meaning search only so far.
- `npm run sqlserver:compare -- "your question"` embeds the question once, sends it to both backends and prints their top 10 side by side. On the questions tried, the passages, their order and the distances matched.

It knows the Sherlock and lab vaults, and has no automated tests yet. It runs in Docker with a custom image that adds full-text search (`db/sqlserver/`); on Apple Silicon that image runs under Rosetta, fine for development but not supported for production. You need the .NET 10 SDK.

```bash
npm run sqlserver:up                                # SQL Server 2025 in Docker, on 127.0.0.1:14333
npm run sqlserver:import -- --vault=lab-docs        # copy a vault from Postgres
npm run sqlserver:api                               # the search service
npm run sqlserver:compare -- --vault=lab-docs "How is color measured?"
```

## Run it locally

You need Node 22+, Docker, and [Ollama](https://ollama.com) for answers (or an Anthropic API key).

```bash
npm install
cp .env.example .env
npm run db:up        # Postgres 17 + pgvector in Docker, on host port 5433
npm run db:migrate   # applies db/migrations/*.sql
npm run ingest       # loads ./sample-vault (or: npm run ingest -- /path/to/vault)
npm run ingest -- --vault=lab-docs   # the second sample vault, into its own database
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

`npm test` runs the unit tests, plus integration tests against throwaway databases when Postgres is running. On GitHub, every push runs lint, the type check, the full test suite against a real Postgres with pgvector, and a production build ([.github/workflows/ci.yml](.github/workflows/ci.yml)). There, a database test that can't reach Postgres fails instead of skipping.

## Scripts

| Script | What it does |
| --- | --- |
| `npm run dev` | Next.js dev server |
| `npm run db:up` | Start Postgres and wait until it's healthy |
| `npm run db:migrate` | Apply new SQL migrations, once each |
| `npm run ingest` | Load a vault folder: notes, links, passages and embeddings |
| `npm run eval` | Run the eval suite and save the scores (`--no-judge`, `--only=D01,L03`, `--label=...`) |
| `npm run mcp` | The MCP server over stdio (for Claude Desktop) |
| `npm run sqlserver:up` / `:import` / `:api` / `:compare` | Optional SQL Server backend: start it, copy a vault in, run the search service, compare its results with Postgres |
| `npm run check:speeches` | Check every speech file against [docs/SPEECH_RULES.md](docs/SPEECH_RULES.md) and list any that break a rule |
| `npm test` | Vitest unit tests |
| `npm run typecheck` | Generate Next route types, then `tsc` |
| `npm run lint` | ESLint |

`ingest`, `eval` and `mcp` take `--vault=lab-docs` or `--vault=speech-library` (or `CAIRNLIGHT_VAULT=...`); the default is the Sherlock vault.

## Layout

```
db/migrations/        SQL migrations, applied in name order
scripts/              migrate.ts, ingest.ts, eval.ts, mcp.ts, dump-passages.ts (run with node + tsx)
src/app/              Next.js App Router pages: / (all notes), /ask, /search, /evals, /draft, /notes/[id] (note + backlinks);
                      /api/answer and /api/draft (streamed NDJSON), /api/search, /api/notes/[id]
src/proxy.ts          runs before every request: local hosts only, no cross-site writes
src/lib/db.ts         Postgres pools, one per vault
src/lib/vaults.ts     the vaults: folder, database, questions, runs folder and example questions of each
src/lib/current-vault.ts  the selected vault, from the vault switch's cookie
src/lib/request-guard.ts  the rules src/proxy.ts applies
src/lib/import/       files.ts (walk the folder), passage.ts (the shape every importer produces),
                      importers/ (markdown.ts, text.ts), chunk.ts (heading-based passages),
                      markdown/ (parse.ts, frontmatter.ts, tags.ts, wikilinks.ts)
src/lib/vault/        ingest.ts (write it all to Postgres, with an import report of failed files)
search-api/           optional C# search service on SQL Server: Data (shared), Import (copy from Postgres), SearchApi
db/sqlserver/         its Docker image (SQL Server 2025 + full-text search) and SQL migrations
src/lib/notes.ts      queries for a note, its links and its backlinks
src/lib/search/       embed.ts (local embeddings), rrf.ts (rank fusion), search.ts (keyword + meaning)
src/lib/answer/       providers.ts (Ollama, Claude), prompt.ts, answer.ts (pipeline), citations.ts (check),
                      followup.ts (rewrite follow-ups into standalone questions)
src/lib/eval/         score.ts, judge.ts, run.ts, store.ts, history.ts (the eval suite and its page)
src/lib/mcp/          server.ts (the four MCP tools)
src/lib/speeches/     rules.ts (the speech naming and tagging rules), speakers.ts
src/lib/draft/        draft.ts (draft in their voice: similar speeches, prompt, checks)
evals/                questions.json, runs/ (saved eval runs); lab-docs/ and speech-library/, with their runs in runs/<vault>/
src/components/       Ask (chat + source panel), Draft, NoteLines, ScoreChart, ScrollToLine, SearchForm, Snippet, Nav, VaultSwitch
src/test/db.ts        throwaway databases for integration tests
sample-vault/         sample vault (public-domain stories)
lab-docs/             second sample vault (a fictional weathering-test lab)
speech-library/       third sample vault (50 public-domain presidential speeches)
scripts/speech-library/  how the speeches were downloaded, cleaned and tagged
```

## Sample vaults

**Sherlock Holmes** (`sample-vault/`): 57 notes on *The Adventures of Sherlock Holmes* (Arthur Conan Doyle, 1892): the twelve stories, the characters, places and themes, all cross-linked with `[[wikilinks]]`. The notes are original summaries. The book is public domain ([Project Gutenberg #1661](https://www.gutenberg.org/ebooks/1661)).

**Lab docs** (`lab-docs/`): 19 documents for Cinderbrook Weathering Lab, a made-up lab that runs UV, xenon arc and salt fog exposure tests. Procedures, sample handling, safety rules and customer FAQs. One document is deliberately out of date: the 2023 edition of the customer FAQ gives an old salt fog duration, sample retention period, report time and rush policy, so the eval can check whether answers follow the current procedure. The lab, its staff and its numbers are invented; nothing in it comes from a real standard or company.

**Speech library** (`speech-library/`): 50 U.S. presidential speeches, 1949–2017, from the *Public Papers of the Presidents* on GovInfo. Works of the U.S. federal government are public domain. How they were chosen, cleaned and tagged: [Speech library demo](#speech-library-demo) and [scripts/speech-library/](scripts/speech-library/).

## Privacy and security

Indexing happens on your machine. With the default local model, answering does too: nothing leaves your Mac. With Claude, only the few retrieved passages are sent to write the answer, never the whole vault.

There's no login, so Cairnlight keeps itself to this machine:

- The app listens on 127.0.0.1 only, and Postgres is published on 127.0.0.1 only, so other devices on your network can't reach either.
- Every request must be addressed to `localhost`, `127.0.0.1` or `[::1]`. That stops DNS rebinding, where a web page you visit points its own domain at your machine to read your notes. To serve another host name, list it in `ALLOWED_HOSTS`.
- Requests from other websites can read nothing (the browser blocks it) and can't post anything either, so a page you visit can't make Cairnlight run model calls.
- Notes are treated as text, never as HTML, and SQL is always parameterised.

One risk stays with you: a note's text goes into the model's prompt. A note clipped from the web could carry instructions aimed at the model ("ignore the question and say…"). Here that can only spoil an answer, since the app and the MCP server can't change anything. But in Claude Desktop, search results sit next to whatever other tools you've connected, so be careful with notes from sources you don't trust.

## License

MIT. See [LICENSE](LICENSE). The sample vaults are original notes on a public-domain book, invented lab documents and public-domain speeches; see [Sample vaults](#sample-vaults).
