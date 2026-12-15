# Baseline scores

The reference every later step is checked against. Recorded on 2026-12-14 (runs saved 2026-12-15 UTC) with Cairnlight v1.1.0 (commit e2884a0), before any of the "ask your documents" changes.

- **Answer model:** Llama 3.1 8B (`ollama/llama3.1:8b`), running locally through Ollama
- **Judge model:** the same, `ollama/llama3.1:8b`
- **Search:** hybrid (Postgres full-text + all-MiniLM-L6-v2 meaning search, merged with reciprocal rank fusion), top 5
- **Machine:** a MacBook, with the dev server and Postgres running

| Score | Sherlock (41 q) | Lab docs (18 q) | Speech library (10 q) |
| --- | --- | --- | --- |
| Retrieval hit rate (right note in top 5) | 91% (30/33) | 92% (12/13) | 86% (6/7) |
| &nbsp;&nbsp;keyword only | 91% (30/33) | 92% (12/13) | 86% (6/7) |
| &nbsp;&nbsp;meaning only | 85% (28/33) | 92% (12/13) | 71% (5/7) |
| Linked: both notes reach the model | 90% (9/10) | 100% (2/2) | – |
| Citations point at passages that were sent | 100% (31/31) | 100% (13/13) | 100% (7/7) |
| Answers cite an expected note | 94% (29/31) | 100% (13/13) | 100% (7/7) |
| Uncited answers (lower is better) | 0% (0/31) | 0% (0/13) | 0% (0/7) |
| Groundedness (judge) | 90% (31.5/35 claims) | 96% (12.5/13 claims) | 92% (12/13 claims) |
| Answer correctness (judge) | 92% (28.5/31) | 96% (12.5/13) | 93% (6.5/7) |
| Honest "I don't know" | 100% (8/8) | 100% (5/5) | 100% (3/3) |
| False refusals (lower is better) | 6% (2/33) | 0% (0/13) | 0% (0/7) |
| Outdated document: gives the current value | – | 100% (3/3) | – |
| Speed: typical / slowest | 10.9 s / 20.9 s | 11.4 s / 16.5 s | 32.2 s / 37.5 s |

Saved runs: `evals/runs/2026-12-15T0020-v1.1.0.json`, `evals/runs/lab-docs/2026-12-15T0030-v1.1.0.json`, `evals/runs/speech-library/2026-12-15T0034-v1.1.0.json`.

## How to compare a later run with this one

Run `npm run eval -- --vault=<id>` for each vault on the same models.

- **Must match exactly.** These scores don't depend on the judge: retrieval (all three modes), linked context, citations valid, answers cite an expected note, uncited answers, honest "I don't know", false refusals and conflicts. If one changes, the step isn't done.
  - In this run they matched the previous recorded run of each vault exactly, except "answers cite an expected note" in Sherlock (94%, down from 97%).
  - That score depends on which passage the model chooses to cite, so it can move by an answer or two between identical runs.
- **Judge scores can wobble.** Groundedness and correctness come from the local judge, which can grade the same answer differently from one run to the next. Here Sherlock moved by 2 points from its previous run with no code change.
  - Treat a change of up to one claim or one answer as noise.
  - Anything bigger needs a second run before it counts.
- **Speed depends on the machine.** Sherlock and lab answers took about 11 s here, against 2–4 s in earlier quiet runs. Compare speed only between runs made under the same conditions.
