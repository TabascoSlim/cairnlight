# Changelog

Cairnlight uses [semantic versioning](https://semver.org). Up to 1.0, each minor version added one major capability; see the [roadmap](README.md#roadmap).

## [Unreleased]

### Added
- Plain-text (`.txt`) files can be imported next to Markdown. Passages are paragraphs packed up to 300 words, cited by line range.
- An import report: a file that fails to read, import, store or embed is listed with its path, the step and the reason, and the rest of the folder still imports. A failed file keeps its previous version.
- `scripts/dump-passages.ts`, which writes every stored note, link and passage, for before-and-after comparisons.
- A one-minute demo at the top of the README, recorded by `scripts/demo/record-demo.ts` (Playwright) so it can be made again after a change.
- A "For reviewers" summary in the README, and an MIT license.

- An optional search backend on SQL Server 2025, in C#: an importer that copies a vault from Postgres, a meaning-search service, and `npm run sqlserver:compare` to check its results against Postgres. In progress: no automated tests yet, and it knows the Sherlock and lab vaults.

### Changed
- Every file type now goes through an importer that produces one common passage shape (`src/lib/import/`); storing, search, answers and citations work on that shape. The Markdown parser is split into front matter, tags and wikilinks files. Re-importing all three sample vaults gives byte-identical passages, and eval scores match the baseline within run-to-run noise.

## [1.1.0] - 2026-12-05

### Added
- A third sample vault, `speech-library`: 50 public-domain U.S. presidential speeches (1949–2017) from the *Public Papers of the Presidents* on GovInfo, with the download, cleaning and tagging scripts in `scripts/speech-library/`. Scanned volumes are read with a text layer, put back in reading order and corrected by hand; every correction is logged, and a rebuild from the downloads gives the same files byte for byte.
- `docs/SPEECH_RULES.md`, a one-page naming and tagging rulebook, and `npm run check:speeches`, which lists any speech that breaks it.
- Per-vault answer style: speech passages are labeled with the speaker and date, so answers say who said what, and when.
- The Draft page (speech library only): given a speaker and a topic, it finds three similar past speeches and drafts an opening paragraph in that voice, labeled as a draft, with its sources. Drafts are checked for uncited sentences, quotations not found in any passage, and runs of 8 or more copied words.
- Front-matter fields can count as tags, per vault. On the Search page a tag with no search words lists every note with it, and an empty Search page shows every tag, grouped by field. `/api/search?tag=...` does the same.
- 10 speech library eval questions (3 it should refuse) and the first run.
- README: "Speech library demo" and how the work on it was split.

### Fixed
- Speech text: paragraphs split by page breaks, words split at line ends, doubled dashes, and part of a name spilled from a broken index tag in the source.

## [1.0.1] - 2026-12-03

### Added
- Three lab eval questions in American spelling ("color", "liters"), since the documents use British spelling and keyword search treats the two as different words. All three are answered correctly; two lab runs are saved, matching within half a claim.

## [1.0.0] - 2026-12-03

The first complete version: index a vault, search it, ask it questions with checked citations, measure the answers, and use it from Claude Desktop. No new features since 0.9.0; this release finishes the documentation.

### Added
- README: "How I built this with AI", on how the work was split and eight real problems found while building and testing, with how each was solved.
- README screenshots retaken with the vault switch, the lab vault and the current evals page.

### Fixed
- README: the scripts table was split in two by a note about `--vault`; the layout section lists the files added in 0.9.

## [0.9.0] - 2026-12-02

### Added
- A second sample vault, `lab-docs`: 19 documents for a fictional weathering-test lab (UV, xenon arc and salt fog procedures, sample handling, safety rules, customer FAQs), including one deliberately outdated FAQ.
- Several vaults side by side, each in its own Postgres database. Switch at the top right; search, answers, notes and evals follow. Scripts take `--vault=<id>`.
- Per-vault eval question sets and run history. Each run records its vault and a hash of its questions, and warns when compared with a run on different questions.
- A "conflict" question category and score: when a current and an outdated document disagree, does the answer give the current value?
- Eval questions for the lab vault: 15 after review, 5 of which it should refuse and 3 of which test conflicts.
- Follow-up questions on the Ask page. A follow-up such as "is it not 96 hours?" is first rewritten, using the last two turns, into a question that stands on its own; search and the answer use the rewrite, and the page shows it. **New** starts a fresh conversation.
- Speed in every eval run: the typical and slowest time from question to finished answer, in the printed report, on the `/evals` page and in the run history. Older runs get it from their saved results.

### Changed
- Both question sets reviewed by hand; they are no longer drafts.
  - Sherlock: one expected answer corrected (E03 asked what Colonel Stark *said*, but expected "it was a cover story"); N02 replaced, because the notes do say the princess was Scandinavian, so a true answer was scored wrong; one new question it should refuse (N08). 41 questions.
  - Lab docs: two new questions it should refuse (N04, N05) and a third conflict question (C03). Two sentences that told the model which value was new ("changed from 96 hours", "changed from 60 to 90 days") were removed from the current documents, so conflicts must be settled from the documents themselves.
- An answer that cites nothing and says it doesn't know in other words ("is not mentioned in the passages", "the notes don't say") now counts as a refusal, in the app and in the evals. Refusal scores from earlier runs used the exact phrase only.

### Fixed
- Comparing with a run saved before question sets were recorded now warns that the questions may differ, on the page and in `npm run eval`. Before, it compared silently.
- Answers that quote a passage no longer show raw Obsidian links: `[[Sample Receiving]]` reads as "Sample Receiving", and `[[Note|label]]` as "label".
- The Ask page's "Try" questions now match the selected vault. Before, the lab-docs vault still suggested Sherlock Holmes questions. Switching vaults also starts a fresh conversation, so a follow-up can't carry over context from the other vault's notes. The new vault's questions fade in one after another (no animation when the system asks for reduced motion).

## [0.8.0] - 2026-12-02

### Added
- Continuous integration on GitHub Actions: every push and pull request runs lint, the type check, all tests against Postgres 17 with pgvector, and a production build, on Node 22 (the documented minimum).
- Screenshots of Ask, Search, a note page and the Evals page in the README.

### Fixed
- On a fresh clone, the database tests timed out: each test file started downloading the embedding model at once. The model is now loaded once before the tests run.
- With `REQUIRE_POSTGRES` set, database tests fail when Postgres is unreachable instead of silently skipping.

## [0.7.1] - 2026-11-28

### Fixed
- Links to images, PDFs and other files (`![[whiteboard.png]]`) are attachments, not links to missing notes. They're listed separately on the note page and in the MCP `get_note` tool, and no longer counted as unresolved.
- Link resolution is one hash join instead of a scan of every note per link, so large vaults ingest quickly.

### Security
- The app now listens on 127.0.0.1 only. Before, `npm run dev` answered on every network interface, so anyone on the same Wi-Fi could read the notes.
- Postgres is now published on 127.0.0.1 only. Before, it accepted connections from the network with the default password.
- Requests must be addressed to a local host name (or one in `ALLOWED_HOSTS`), which blocks DNS rebinding.
- Cross-site POSTs are refused, so another website can't trigger model calls.

## [0.7.0] - 2026-11-28

### Added
- `/evals` page: the score table for any saved run with the change since the previous full run, a chart of scores across full runs, a list of all runs, and every question with what search found, the passages sent, the answer, the reference answer and the judge's verdict.
- A "worth a look" filter that lists every question that lost any score, with the reasons.
- Evals link in the nav bar.

### Changed
- The `npm run eval` score table and the page share one definition of each score row, so they always match.

## [0.6.0] - 2026-11-25

### Added
- MCP server (`npm run mcp`, stdio) so Claude Desktop and other MCP clients can use the vault: `search_notes`, `get_note`, `list_backlinks` and `ask_vault`.
- Notes can be looked up by title, path or alias, ignoring case, with "did you mean" suggestions when nothing matches.
- Guardrails: every tool is marked read-only, the server's database connection is read-only at the Postgres level, inputs are length-checked, and results are capped at 20,000 characters.
- README instructions for connecting Claude Desktop.

## [0.5.0] - 2026-11-25

### Added
- Eval suite: `npm run eval` runs every question in `evals/questions.json` through search, the answer pipeline and a judge model, then prints a score table with the change since the last full run.
- Scores: retrieval hit rate in the top 5 (hybrid, keyword-only and meaning-only), whether linked questions get both notes in context, citation validity, answers citing an expected note, groundedness and answer correctness from the judge, honest "I don't know" on unanswerable questions, and false refusals on answerable ones.
- Groundedness judge with a fixed rubric and JSON verdicts, one retry on unreadable output, and a separate `JUDGE_PROVIDER` / `JUDGE_MODEL` setting.
- Runs are saved to Postgres (`eval_runs`, `eval_results`) and to `evals/runs/*.json`, with the version, commit and models that produced them.
- Question set of 40 (15 direct, 10 linked, 8 exact-term, 7 unanswerable), with a test that checks every expected note exists, every evidence quote matches its note word for word, every linked pair is really linked, and no unanswerable question is answered anywhere in the vault.
- The version number is shown in the nav bar.

### Changed
- Answers draw on at most three passages from any one note, so a long note can't crowd out the note that holds the answer.
- The link step follows links anywhere in the notes of the top three passages and adds the linked passage closest in meaning to the question, instead of the first link on the top passage.

### Scores
First full eval run, then the context change above, both with Llama 3.1 8B answering and judging:

| Score | Before | After |
| --- | --- | --- |
| Retrieval hit rate (top 5) | 91% | 91% |
| Linked: both notes in context | 80% | 90% |
| Groundedness | 88% | 88% |
| Answer correctness | 92% | 94% |
| Honest "I don't know" | 5/7 | 5/7 |
| False refusals | 3/33 | 2/33 |

### Fixed
- Integration tests no longer report an unhandled error when a test database is dropped while a connection is still closing.

## [0.4.0] - 2026-11-22

### Added
- Ask page: answers stream in with numbered citations; each citation opens its passage, highlighted, in a side panel.
- Answer pipeline: hybrid search picks 8 passages, plus one from a note the top passage links to.
- Citation check: citations to passages that weren't sent are removed and reported; grouped and ranged citations are normalised.
- A single exact refusal phrase when the notes don't hold the answer.
- Answer providers: a local model through Ollama by default (nothing leaves the machine), Claude when an API key is set.

## [0.3.0] - 2026-11-22

### Added
- Hybrid search: Postgres full-text search and local embeddings (all-MiniLM-L6-v2 via Transformers.js, stored in pgvector), merged with reciprocal rank fusion.
- Search page and `/api/search`, with snippets, a mode switch and a tag filter that includes nested tags.
- Line-level links into notes: a search result opens its note scrolled to the passage.

## [0.2.0] - 2026-11-18

### Added
- Note parser: front matter, tags, aliases, headings and wikilinks (aliases, heading and block links, embeds, escaped pipes in tables), each with its line number; code is ignored.
- Chunker: heading-aware passages of whole paragraphs, each with its heading path and line range.
- Links resolved the way Obsidian resolves them; backlinks with context on every note page.

## [0.1.0] - 2026-11-17

### Added
- Next.js app, Postgres 17 with pgvector in Docker, and plain SQL migrations.
- Ingest script that loads a vault folder and skips unchanged notes.
- Sample vault: 57 linked notes on *The Adventures of Sherlock Holmes*.

[0.8.0]: https://github.com/TabascoSlim/cairnlight/compare/v0.7.1...v0.8.0
[0.7.1]: https://github.com/TabascoSlim/cairnlight/compare/v0.7.0...v0.7.1
[0.7.0]: https://github.com/TabascoSlim/cairnlight/compare/v0.6.0...v0.7.0
[0.6.0]: https://github.com/TabascoSlim/cairnlight/compare/v0.5.0...v0.6.0
[0.5.0]: https://github.com/TabascoSlim/cairnlight/compare/v0.4.0...v0.5.0
[0.4.0]: https://github.com/TabascoSlim/cairnlight/compare/v0.3.0...v0.4.0
[0.3.0]: https://github.com/TabascoSlim/cairnlight/compare/v0.2.0...v0.3.0
[0.2.0]: https://github.com/TabascoSlim/cairnlight/compare/v0.1.0...v0.2.0
[0.1.0]: https://github.com/TabascoSlim/cairnlight/releases/tag/v0.1.0
