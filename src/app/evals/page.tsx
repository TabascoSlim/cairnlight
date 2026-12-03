import Link from "next/link";
import { Suspense } from "react";
import { ScoreChart } from "@/components/ScoreChart";
import { currentVault } from "@/lib/current-vault";
import { evalPaths, listRuns, loadRun, previousFullRun, questionSetWarning, questionsById, type RunEntry } from "@/lib/eval/history";
import type { EvalQuestion } from "@/lib/eval/run";
import {
  TOP_K,
  formatSpeed,
  hitAtK,
  outcomeOf,
  pointsChange,
  problemsOf,
  scoreRows,
  verdictOf,
  type Outcome,
  type QuestionResult,
  type ScoreRow,
} from "@/lib/eval/score";
import type { RunReport } from "@/lib/eval/store";

export default function EvalsPage({ searchParams }: PageProps<"/evals">) {
  return (
    <main className="mx-auto w-full max-w-5xl px-4 py-10 sm:px-6">
      <h1 className="text-2xl font-semibold tracking-tight">Evals</h1>
      <p className="mt-1 max-w-2xl text-sm text-zinc-500">
        How well Cairnlight finds the right notes and answers from them, measured on a fixed set of questions for each
        vault. Every run is saved in <code>evals/runs/</code> with the version, commit, models and question set that
        produced it.
      </p>
      <Suspense fallback={<p className="mt-8 text-sm text-zinc-500">Loading runs…</p>}>
        {searchParams.then((sp) => {
          const one = (v: string | string[] | undefined) => (Array.isArray(v) ? v[0] : v);
          return <Evals runId={one(sp.run)} problemsOnly={one(sp.show) === "problems"} />;
        })}
      </Suspense>
    </main>
  );
}

const href = (run: string, problemsOnly = false) =>
  `/evals?run=${encodeURIComponent(run)}${problemsOnly ? "&show=problems" : ""}`;

function formatTime(iso: string): string {
  return `${new Date(iso).toLocaleString("en-US", {
    timeZone: "UTC",
    year: "numeric",
    month: "short",
    day: "numeric",
    hour: "2-digit",
    minute: "2-digit",
    hourCycle: "h23",
  })} UTC`;
}

const pct = (v: number | null) => (v === null ? "–" : `${Math.round(v * 100)}%`);

async function Evals({ runId, problemsOnly }: { runId?: string; problemsOnly: boolean }) {
  const vault = await currentVault();
  const paths = evalPaths(vault);
  const runs = await listRuns(paths.runsDir);
  if (runs.length === 0) {
    return (
      <p className="mt-8 text-sm text-zinc-500">
        No eval runs for the {vault.label} vault yet. Load it with <code>npm run ingest -- --vault={vault.id}</code>,
        then run <code>npm run eval -- --vault={vault.id}</code>.
      </p>
    );
  }
  const selected =
    runs.find((r) => r.id === runId) ?? runs.find((r) => !r.meta.partial) ?? runs[0];
  const [report, questions] = await Promise.all([loadRun(selected.id, paths.runsDir), questionsById(paths.questions)]);
  if (!report) return <p className="mt-8 text-sm text-red-700">Couldn&apos;t read run {selected.id}.</p>;
  const previous = previousFullRun(runs, selected.id);
  const fullRuns = runs.filter((r) => !r.meta.partial).reverse();

  return (
    <>
      {runId && runId !== selected.id && (
        <p className="mt-6 text-sm text-amber-700 dark:text-amber-400">No run named {runId}; showing the latest.</p>
      )}
      <p className="mt-6 text-sm text-zinc-500">
        Vault: <span className="font-medium text-zinc-800 dark:text-zinc-200">{vault.label}</span> · {runs.length}{" "}
        {runs.length === 1 ? "run" : "runs"}
      </p>
      <RunHeader report={report} previous={previous} />
      <Scores report={report} previous={previous} />
      {fullRuns.length > 1 && (
        <section className="mt-12">
          <h2 className="text-lg font-semibold tracking-tight">Scores over time</h2>
          <p className="mt-1 text-sm text-zinc-500">Full runs only, oldest on the left.</p>
          <div className="mt-4">
            <ScoreChart runs={fullRuns} />
          </div>
        </section>
      )}
      <History runs={runs} selected={selected.id} />
      <Questions report={report} runId={selected.id} questions={questions} problemsOnly={problemsOnly} />
    </>
  );
}

function RunHeader({ report, previous }: { report: RunReport; previous: RunEntry | null }) {
  const { meta } = report;
  const minutes = Math.round((Date.parse(meta.finishedAt) - Date.parse(meta.startedAt)) / 60_000);
  return (
    <section className="mt-8 rounded-lg border border-zinc-200 p-4 text-sm dark:border-zinc-800">
      <p className="font-medium">
        Run of {formatTime(meta.startedAt)}
        {meta.partial && (
          <span className="ml-2 rounded bg-amber-100 px-1.5 py-0.5 text-xs text-amber-800 dark:bg-amber-950 dark:text-amber-300">
            partial
          </span>
        )}
      </p>
      {meta.label && <p className="mt-1 text-zinc-700 dark:text-zinc-300">{meta.label}</p>}
      <dl className="mt-3 grid grid-cols-[auto_1fr] gap-x-4 gap-y-1 text-zinc-600 dark:text-zinc-400">
        <dt>Version</dt>
        <dd>
          v{meta.version}
          {meta.gitCommit && <span className="ml-2 font-mono text-xs">{meta.gitCommit}</span>}
        </dd>
        <dt>Answers</dt>
        <dd className="font-mono text-xs leading-5">{meta.answerModel}</dd>
        <dt>Judge</dt>
        <dd className="font-mono text-xs leading-5">{meta.judgeModel ?? "off"}</dd>
        <dt>Questions</dt>
        <dd>
          {meta.questionCount} · took {minutes < 1 ? "under a minute" : `${minutes} min`}
        </dd>
        <dt>Speed</dt>
        <dd>{formatSpeed(report.summary.speed, previous?.summary.speed)}</dd>
        <dt>Compared with</dt>
        <dd>
          {previous ? (
            <Link href={href(previous.id)} className="hover:underline">
              run of {formatTime(previous.meta.startedAt)} (v{previous.meta.version})
            </Link>
          ) : (
            "nothing (no earlier full run)"
          )}
          {previous && questionSetWarning(meta.questionSet, previous.meta.questionSet) && (
            <p className="mt-1 text-amber-700 dark:text-amber-400">
              {questionSetWarning(meta.questionSet, previous.meta.questionSet)}
            </p>
          )}
        </dd>
      </dl>
    </section>
  );
}

function changeClass(row: ScoreRow, d: number): string {
  if (d === 0) return "text-zinc-400";
  const better = row.lowerIsBetter ? d < 0 : d > 0;
  return better ? "text-emerald-700 dark:text-emerald-400" : "text-red-700 dark:text-red-400";
}

function Scores({ report, previous }: { report: RunReport; previous: RunEntry | null }) {
  const now = scoreRows(report.summary);
  const before = previous ? new Map(scoreRows(previous.summary).map((r) => [r.key, r.value])) : null;
  return (
    <section className="mt-8">
      <h2 className="text-lg font-semibold tracking-tight">Scores</h2>
      <div className="mt-3 overflow-x-auto">
        <table className="w-full min-w-[28rem] text-sm">
          <thead className="text-left text-xs text-zinc-500">
            <tr className="border-b border-zinc-200 dark:border-zinc-800">
              <th className="py-2 font-normal">Score</th>
              <th className="py-2 text-right font-normal">Value</th>
              <th className="py-2 pl-4 font-normal">Count</th>
              {before && <th className="py-2 text-right font-normal">Change</th>}
            </tr>
          </thead>
          <tbody>
            {now.map((row) => {
              const d = before ? pointsChange(row.value, before.get(row.key)) : null;
              return (
                <tr key={row.key} className="border-b border-zinc-100 dark:border-zinc-900">
                  <td className={`py-1.5 ${row.sub ? "pl-4 text-zinc-500" : ""}`}>
                    {row.label}
                    {row.lowerIsBetter && <span className="ml-1 text-xs text-zinc-400">(lower is better)</span>}
                  </td>
                  <td className="py-1.5 text-right font-mono tabular-nums">{pct(row.value)}</td>
                  <td className="py-1.5 pl-4 text-zinc-500 tabular-nums">{row.detail}</td>
                  {before && (
                    <td className={`py-1.5 text-right tabular-nums ${d === null ? "" : changeClass(row, d)}`}>
                      {d === null ? "" : d === 0 ? "±0" : `${d > 0 ? "+" : "−"}${Math.abs(d)} pts`}
                    </td>
                  )}
                </tr>
              );
            })}
          </tbody>
        </table>
      </div>
      <p className="mt-2 text-xs text-zinc-500">
        Groundedness and correctness come from a judge model; &ldquo;partial&rdquo; counts as half. How each score is
        computed is in <code>docs/DESIGN.md</code>.
      </p>
    </section>
  );
}

function History({ runs, selected }: { runs: RunEntry[]; selected: string }) {
  const value = (run: RunEntry, key: string) => pct(scoreRows(run.summary).find((r) => r.key === key)?.value ?? null);
  const cols = [
    ["retrieval", "Retrieval"],
    ["linkedContext", "Linked"],
    ["groundedness", "Grounded"],
    ["correctness", "Correct"],
    ["refusals.honest", "Honest IDK"],
    ["refusals.false", "False refusals"],
    ["conflicts.current", "Conflicts"],
  ] as const;
  const typical = (run: RunEntry) => (run.summary.speed ? `${(run.summary.speed.median / 1000).toFixed(1)} s` : "–");
  return (
    <section className="mt-12">
      <h2 className="text-lg font-semibold tracking-tight">All runs</h2>
      <div className="mt-3 overflow-x-auto">
        <table className="w-full min-w-[50rem] text-sm">
          <thead className="text-left text-xs text-zinc-500">
            <tr className="border-b border-zinc-200 dark:border-zinc-800">
              <th className="py-2 font-normal">Run</th>
              <th className="py-2 font-normal">Version</th>
              {cols.map(([, label]) => (
                <th key={label} className="py-2 text-right font-normal">
                  {label}
                </th>
              ))}
              <th className="py-2 text-right font-normal">Typical answer</th>
            </tr>
          </thead>
          <tbody>
            {runs.map((run) => (
              <tr
                key={run.id}
                className={`border-b border-zinc-100 dark:border-zinc-900 ${run.id === selected ? "bg-zinc-50 dark:bg-zinc-900" : ""}`}
              >
                <td className="py-1.5 pr-3">
                  <Link href={href(run.id)} className="hover:underline" aria-current={run.id === selected ? "page" : undefined}>
                    {formatTime(run.meta.startedAt)}
                  </Link>
                  {run.meta.partial && <span className="ml-1.5 text-xs text-amber-700 dark:text-amber-400">partial</span>}
                  {run.meta.label && <p className="max-w-xs truncate text-xs text-zinc-500">{run.meta.label}</p>}
                </td>
                <td className="py-1.5 pr-3 align-top">
                  v{run.meta.version}
                  {run.meta.gitCommit && <span className="ml-1.5 font-mono text-xs text-zinc-500">{run.meta.gitCommit}</span>}
                </td>
                {cols.map(([key]) => (
                  <td key={key} className="py-1.5 text-right align-top font-mono tabular-nums">
                    {value(run, key)}
                  </td>
                ))}
                <td className="py-1.5 text-right align-top font-mono tabular-nums">{typical(run)}</td>
              </tr>
            ))}
          </tbody>
        </table>
      </div>
    </section>
  );
}

const OUTCOME: Record<Outcome, { text: string; bad: boolean }> = {
  answered: { text: "answered", bad: false },
  "refused-right": { text: "said I don't know", bad: false },
  "refused-wrong": { text: "refused", bad: true },
  "answered-wrong": { text: "answered (shouldn't)", bad: true },
  error: { text: "failed", bad: true },
  "no-answer": { text: "no answer", bad: true },
};

const CATEGORY: Record<QuestionResult["category"], string> = {
  direct: "direct",
  linked: "linked",
  exact: "exact term",
  none: "not in notes",
  conflict: "conflicting notes",
};

function Chip({ bad, children }: { bad: boolean; children: React.ReactNode }) {
  return (
    <span
      className={`rounded px-1.5 py-0.5 text-xs ${
        bad
          ? "bg-red-50 text-red-800 dark:bg-red-950 dark:text-red-300"
          : "bg-zinc-100 text-zinc-700 dark:bg-zinc-800 dark:text-zinc-300"
      }`}
    >
      {children}
    </span>
  );
}

function Questions({
  report,
  runId,
  questions,
  problemsOnly,
}: {
  report: RunReport;
  runId: string;
  questions: Map<string, EvalQuestion>;
  problemsOnly: boolean;
}) {
  const withProblems = report.results.map((r) => ({ r, problems: problemsOf(r) }));
  const flagged = withProblems.filter((x) => x.problems.length > 0).length;
  const shown = problemsOnly ? withProblems.filter((x) => x.problems.length > 0) : withProblems;
  const tab = (active: boolean) =>
    active ? "font-medium text-zinc-900 dark:text-zinc-100" : "text-zinc-500 hover:text-zinc-900 dark:hover:text-zinc-100";

  return (
    <section className="mt-12">
      <div className="flex flex-wrap items-baseline justify-between gap-2">
        <h2 className="text-lg font-semibold tracking-tight">Questions</h2>
        <nav className="flex gap-4 text-sm">
          <Link href={href(runId)} className={tab(!problemsOnly)} scroll={false}>
            All {report.results.length}
          </Link>
          <Link href={href(runId, true)} className={tab(problemsOnly)} scroll={false}>
            Worth a look {flagged}
          </Link>
        </nav>
      </div>
      <p className="mt-1 text-sm text-zinc-500">Open a question to see what search found, what was sent and the answer.</p>
      <ul className="mt-4 divide-y divide-zinc-100 border-y border-zinc-100 dark:divide-zinc-900 dark:border-zinc-900">
        {shown.map(({ r, problems }) => (
          <QuestionRow key={r.id} r={r} problems={problems} q={questions.get(r.id)} />
        ))}
      </ul>
    </section>
  );
}

function QuestionRow({ r, problems, q }: { r: QuestionResult; problems: string[]; q?: EvalQuestion }) {
  const outcome = OUTCOME[outcomeOf(r)];
  const verdict = verdictOf(r);
  const hit = r.category === "none" ? null : hitAtK(r.expectedNotes, r.retrieval.hybrid);
  const expected = new Set(r.expectedNotes.map((t) => t.toLowerCase()));
  const mark = (t: string) => (expected.has(t.toLowerCase()) ? "font-medium text-emerald-700 dark:text-emerald-400" : "");

  return (
    <li id={r.id}>
      <details className="group py-3">
        <summary className="flex cursor-pointer list-none flex-wrap items-baseline gap-x-3 gap-y-1">
          <span className="font-mono text-xs text-zinc-500">{r.id}</span>
          <span className="min-w-0 flex-1 text-sm">{r.question}</span>
          <span className="flex flex-wrap gap-1.5">
            <Chip bad={false}>{CATEGORY[r.category]}</Chip>
            {hit !== null && <Chip bad={!hit}>{hit ? `found` : `missed`}</Chip>}
            <Chip bad={outcome.bad}>{outcome.text}</Chip>
            {verdict && <Chip bad={verdict !== "correct"}>{`judge: ${verdict}`}</Chip>}
          </span>
        </summary>
        <div className="mt-3 space-y-3 border-l-2 border-zinc-200 pl-4 text-sm dark:border-zinc-800">
          {problems.length > 0 && (
            <p className="text-red-700 dark:text-red-400">{problems.join(" · ")}</p>
          )}
          {r.expectedNotes.length > 0 && (
            <Field label="Expected notes">{r.expectedNotes.join(", ")}</Field>
          )}
          {q?.expected_answer && <Field label="Reference answer">{q.expected_answer}</Field>}
          {r.answer && <Field label={`Answer (${(r.answer.ms / 1000).toFixed(1)}s)`}>{r.answer.text}</Field>}
          {r.error && <Field label="Error">{r.error}</Field>}
          <Field label={`Top ${TOP_K} search results`}>
            <TitleList titles={r.retrieval.hybrid} mark={mark} />
          </Field>
          <Field label="Passages sent to the model">
            <TitleList titles={r.context} mark={mark} />
          </Field>
          {r.answer && r.answer.cited.length > 0 && (
            <Field label="Cited">
              {r.answer.cited.map((n, i) => `[${n}] ${r.answer!.citedTitles[i] ?? ""}`).join(", ")}
              {r.answer.invalid.length > 0 && ` · removed: [${r.answer.invalid.join("], [")}]`}
            </Field>
          )}
        </div>
      </details>
    </li>
  );
}

function Field({ label, children }: { label: string; children: React.ReactNode }) {
  return (
    <div>
      <p className="text-xs text-zinc-500">{label}</p>
      <div className="mt-0.5 leading-6 text-zinc-800 dark:text-zinc-200">{children}</div>
    </div>
  );
}

function TitleList({ titles, mark }: { titles: string[]; mark: (t: string) => string }) {
  if (titles.length === 0) return <span className="text-zinc-500">none</span>;
  return (
    <ol className="list-decimal pl-5">
      {titles.map((t, i) => (
        <li key={i} className={mark(t)}>
          {t}
        </li>
      ))}
    </ol>
  );
}
