// Scores across full eval runs as a small line chart. Server-rendered SVG,
// no chart library: a handful of points doesn't need one.

import type { RunEntry } from "@/lib/eval/history";
import { scoreRows } from "@/lib/eval/score";

const SERIES = [
  { key: "retrieval", label: "Retrieval hit rate", color: "stroke-sky-500", dot: "fill-sky-500", swatch: "bg-sky-500" },
  { key: "linkedContext", label: "Linked context", color: "stroke-violet-500", dot: "fill-violet-500", swatch: "bg-violet-500" },
  { key: "groundedness", label: "Groundedness", color: "stroke-emerald-500", dot: "fill-emerald-500", swatch: "bg-emerald-500" },
  { key: "correctness", label: "Correctness", color: "stroke-amber-500", dot: "fill-amber-500", swatch: "bg-amber-500" },
  { key: "refusals.honest", label: 'Honest "I don\'t know"', color: "stroke-rose-500", dot: "fill-rose-500", swatch: "bg-rose-500" },
] as const;

const W = 640;
const H = 220;
const PAD = { top: 12, right: 16, bottom: 40, left: 40 };

/** `runs` oldest first, full runs only. */
export function ScoreChart({ runs }: { runs: RunEntry[] }) {
  const values = runs.map((run) => new Map(scoreRows(run.summary).map((r) => [r.key, r.value])));
  const all = values.flatMap((m) => SERIES.map((s) => m.get(s.key))).filter((v): v is number => v != null);
  // Start the axis at a round number below the lowest score, so small changes are visible; never above 50%.
  const floor = Math.min(0.5, Math.floor(Math.min(...all, 1) * 10) / 10);
  const x = (i: number) =>
    runs.length === 1 ? (PAD.left + W - PAD.right) / 2 : PAD.left + (i * (W - PAD.left - PAD.right)) / (runs.length - 1);
  const y = (v: number) => PAD.top + ((1 - v) / (1 - floor)) * (H - PAD.top - PAD.bottom);
  const ticks = [floor, (floor + 1) / 2, 1].map((t) => Math.round(t * 100) / 100);

  return (
    <figure>
      <svg viewBox={`0 0 ${W} ${H}`} className="w-full" role="img" aria-label="Eval scores across runs">
        {ticks.map((t) => (
          <g key={t}>
            <line x1={PAD.left} x2={W - PAD.right} y1={y(t)} y2={y(t)} className="stroke-zinc-200 dark:stroke-zinc-800" />
            <text x={PAD.left - 6} y={y(t) + 4} textAnchor="end" className="fill-zinc-500 text-[11px]">
              {Math.round(t * 100)}%
            </text>
          </g>
        ))}
        {runs.map((run, i) => (
          <text
            key={run.id}
            x={x(i)}
            y={H - PAD.bottom + 18}
            // Keep the outer labels inside the chart.
            textAnchor={runs.length === 1 ? "middle" : i === 0 ? "start" : i === runs.length - 1 ? "end" : "middle"}
            className="fill-zinc-500 text-[11px]"
          >
            {`v${run.meta.version} · ${run.meta.startedAt.slice(5, 10)} ${run.meta.startedAt.slice(11, 16)}`}
          </text>
        ))}
        {SERIES.map((s) => {
          const pts = values.flatMap((m, i) => {
            const v = m.get(s.key);
            return v == null ? [] : [{ i, v }];
          });
          return (
            <g key={s.key}>
              <polyline
                points={pts.map((p) => `${x(p.i)},${y(p.v)}`).join(" ")}
                fill="none"
                strokeWidth={2}
                className={s.color}
              />
              {pts.map((p) => (
                <circle key={p.i} cx={x(p.i)} cy={y(p.v)} r={3.5} className={s.dot}>
                  <title>{`${s.label}: ${Math.round(p.v * 100)}% (v${runs[p.i].meta.version})`}</title>
                </circle>
              ))}
            </g>
          );
        })}
      </svg>
      <figcaption className="mt-2 flex flex-wrap gap-x-4 gap-y-1 text-xs text-zinc-600 dark:text-zinc-400">
        {SERIES.map((s) => (
          <span key={s.key} className="flex items-center gap-1.5">
            <span className={`inline-block h-2 w-2 rounded-full ${s.swatch}`} />
            {s.label}
          </span>
        ))}
      </figcaption>
    </figure>
  );
}
