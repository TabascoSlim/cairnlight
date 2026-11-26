-- Eval runs: one row per `npm run eval`, with its scores, and one row per question.
-- The /evals page charts these over time.

CREATE TABLE eval_runs (
  id             serial      PRIMARY KEY,
  started_at     timestamptz NOT NULL DEFAULT now(),
  finished_at    timestamptz,
  -- Cairnlight version and commit the run measured; a "-dirty" suffix means uncommitted changes.
  version        text        NOT NULL,
  git_commit     text,
  label          text,
  answer_model   text,
  judge_model    text,
  question_count integer     NOT NULL,
  -- Output of scoreRun(): every rate as hits/total, so later pages can recompute percentages.
  summary        jsonb       NOT NULL
);

CREATE TABLE eval_results (
  run_id      integer NOT NULL REFERENCES eval_runs (id) ON DELETE CASCADE,
  question_id text    NOT NULL,
  -- The full per-question result: retrieval, context, answer, citations, judge verdicts.
  result      jsonb   NOT NULL,
  PRIMARY KEY (run_id, question_id)
);
