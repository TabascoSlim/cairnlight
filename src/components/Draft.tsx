"use client";

import { useEffect, useRef, useState } from "react";
import { splitCitations, type CitationCheck } from "@/lib/answer/citations";
import type { Passage } from "@/lib/answer/prompt";
import type { CopiedRun, DraftEvent, DraftPassage, SimilarSpeech } from "@/lib/draft/draft";
import { DRAFT_LABEL, MAX_TOPIC_CHARS } from "@/lib/draft/shared";
import { SPEAKERS } from "@/lib/speeches/speakers";
import { InlineText, SourcePanel } from "./Ask";

const EXAMPLES: { speaker: string; topic: string }[] = [
  { speaker: "obama", topic: "investing in clean energy jobs" },
  { speaker: "kennedy", topic: "a new mission to Mars" },
  { speaker: "gw-bush", topic: "rebuilding a city after a hurricane" },
];

interface Run {
  speaker: string;
  topic: string;
  status: "finding" | "writing" | "done" | "error";
  speeches: SimilarSpeech[];
  sources: DraftPassage[];
  text: string;
  result?: CitationCheck;
  copied?: CopiedRun | null;
  uncitedSentences?: string[];
  unfoundQuotes?: string[];
  provider?: { name: string; model: string };
  ms?: number;
  error?: string;
}

export function Draft() {
  const [speaker, setSpeaker] = useState("obama");
  const [topic, setTopic] = useState("");
  const [run, setRun] = useState<Run | null>(null);
  const [open, setOpen] = useState<Passage | null>(null);
  const [copiedNote, setCopiedNote] = useState(false);
  const abortRef = useRef<AbortController | null>(null);
  const busy = run?.status === "finding" || run?.status === "writing";

  useEffect(() => () => abortRef.current?.abort(), []);

  async function draft(sp: string, tp: string) {
    const t = tp.trim();
    if (!t || busy) return;
    setSpeaker(sp);
    setTopic(t);
    setOpen(null);
    setCopiedNote(false);
    setRun({ speaker: sp, topic: t, status: "finding", speeches: [], sources: [], text: "" });
    const patch = (p: (r: Run) => Partial<Run>) => setRun((r) => (r ? { ...r, ...p(r) } : r));

    const controller = new AbortController();
    abortRef.current = controller;
    try {
      const res = await fetch("/api/draft", {
        method: "POST",
        headers: { "content-type": "application/json" },
        body: JSON.stringify({ speaker: sp, topic: t }),
        signal: controller.signal,
      });
      if (!res.ok || !res.body) {
        const body = (await res.json().catch(() => ({}))) as { error?: string };
        patch(() => ({ status: "error", error: body.error ?? `HTTP ${res.status}` }));
        return;
      }
      const reader = res.body.pipeThrough(new TextDecoderStream()).getReader();
      let buffer = "";
      for (;;) {
        const { value, done } = await reader.read();
        if (value) buffer += value;
        let nl: number;
        while ((nl = buffer.indexOf("\n")) !== -1) {
          const line = buffer.slice(0, nl);
          buffer = buffer.slice(nl + 1);
          if (!line.trim()) continue;
          const e = JSON.parse(line) as DraftEvent;
          if (e.type === "speeches") patch(() => ({ speeches: e.speeches, sources: e.sources, status: "writing" }));
          if (e.type === "delta") patch((r) => ({ text: r.text + e.text }));
          if (e.type === "done")
            patch(() => ({
              status: "done",
              result: e.draft,
              copied: e.copied,
              uncitedSentences: e.uncitedSentences,
              unfoundQuotes: e.unfoundQuotes,
              provider: e.provider,
              ms: e.ms,
            }));
          if (e.type === "error") patch(() => ({ status: "error", error: e.message }));
        }
        if (done) break;
      }
    } catch (err) {
      if ((err as Error).name !== "AbortError") patch(() => ({ status: "error", error: "Couldn't reach the server." }));
    }
  }

  async function copyDraft() {
    if (!run?.result) return;
    await navigator.clipboard.writeText(`${DRAFT_LABEL}\n\n${run.result.text}`);
    setCopiedNote(true);
  }

  const byN = new Map((run?.sources ?? []).map((s) => [s.n, s]));
  const cited = new Set(run?.result?.cited ?? []);
  const text = run?.result?.text ?? run?.text ?? "";

  return (
    <div className={open ? "lg:pr-[32rem]" : ""}>
      <div className="mx-auto w-full max-w-3xl px-4 pb-24 pt-8 sm:px-6">
        <h1 className="text-2xl font-semibold tracking-tight">Draft in their voice</h1>
        <p className="mt-1 text-sm text-zinc-500">
          Pick a speaker and a topic. Cairnlight finds their 3 most similar past speeches and drafts an opening paragraph in
          that style, citing the passages it drew on. The result is a starting point for a writer, not finished text.
        </p>

        <form
          onSubmit={(e) => {
            e.preventDefault();
            draft(speaker, topic);
          }}
          className="mt-6 flex flex-col gap-2 sm:flex-row"
        >
          <select
            value={speaker}
            onChange={(e) => setSpeaker(e.target.value)}
            aria-label="Speaker"
            className="rounded border border-zinc-300 bg-transparent px-2 py-2 text-sm dark:border-zinc-700"
          >
            {Object.entries(SPEAKERS).map(([slug, name]) => (
              <option key={slug} value={slug}>
                {name}
              </option>
            ))}
          </select>
          <input
            value={topic}
            onChange={(e) => setTopic(e.target.value)}
            maxLength={MAX_TOPIC_CHARS}
            placeholder="Topic of the new speech…"
            aria-label="Topic"
            className="min-w-0 flex-1 rounded border border-zinc-300 bg-transparent px-3 py-2 text-sm dark:border-zinc-700"
          />
          <button
            type="submit"
            disabled={busy || !topic.trim()}
            className="rounded bg-zinc-900 px-4 py-2 text-sm text-white disabled:opacity-40 dark:bg-zinc-100 dark:text-zinc-900"
          >
            {busy ? "Drafting…" : "Draft"}
          </button>
        </form>

        {!run && (
          <div className="mt-6">
            <p className="text-xs font-semibold uppercase tracking-wider text-zinc-500">Try</p>
            <ul className="mt-2 flex flex-wrap gap-2">
              {EXAMPLES.map((ex) => (
                <li key={ex.topic}>
                  <button
                    onClick={() => draft(ex.speaker, ex.topic)}
                    className="rounded-full border border-zinc-300 px-3 py-1.5 text-left text-sm hover:bg-zinc-100 dark:border-zinc-700 dark:hover:bg-zinc-900"
                  >
                    {SPEAKERS[ex.speaker]}: {ex.topic}
                  </button>
                </li>
              ))}
            </ul>
          </div>
        )}

        {run && (
          <section aria-label="Draft" className="mt-8">
            {run.status === "finding" && <p className="text-sm text-zinc-500">Finding similar speeches…</p>}

            {run.speeches.length > 0 && (
              <div>
                <h2 className="text-xs font-semibold uppercase tracking-wider text-zinc-500">
                  {run.speeches.length === 1 ? "Most similar speech" : `${run.speeches.length} most similar speeches`} by{" "}
                  {SPEAKERS[run.speaker]}
                </h2>
                <ul className="mt-2 grid gap-2 sm:grid-cols-3">
                  {run.speeches.map((s) => (
                    <li key={s.noteId} className="rounded border border-zinc-200 px-3 py-2 text-sm dark:border-zinc-800">
                      <p className="font-medium leading-snug">{s.headline}</p>
                      <p className="mt-1 text-xs text-zinc-500">{s.byline}</p>
                      <p className="mt-1 text-xs text-zinc-500">
                        {s.eventType} · {s.tone} · {s.topics.join(", ")}
                      </p>
                      <p className="mt-1 text-xs tabular-nums text-zinc-400">
                        match {s.score.toFixed(2)}
                        {s.matchedTags.length > 0 && ` · tag: ${s.matchedTags.join(", ")}`}
                      </p>
                    </li>
                  ))}
                </ul>
              </div>
            )}

            {(run.status === "writing" || run.status === "done") && (
              <div className="mt-6 rounded border-2 border-dashed border-amber-400 dark:border-amber-500/60">
                <p className="border-b border-amber-300 bg-amber-50 px-4 py-2 text-xs font-semibold text-amber-900 dark:border-amber-500/40 dark:bg-amber-500/10 dark:text-amber-200">
                  {DRAFT_LABEL}
                </p>
                <div className="px-4 py-3 text-[15px] leading-7">
                  {!text && <p className="text-sm text-zinc-500">Read {run.sources.length} passages. Writing a draft…</p>}
                  {text && (
                    <p className="whitespace-pre-wrap">
                      {splitCitations(text).map((part, j) =>
                        part.type === "text" ? (
                          <InlineText key={j} text={part.text} />
                        ) : byN.has(part.n) ? (
                          <button
                            key={j}
                            onClick={() => setOpen(byN.get(part.n)!)}
                            aria-label={`Source ${part.n}: ${byN.get(part.n)!.title}`}
                            className="mx-0.5 rounded bg-amber-100 px-1 align-baseline text-xs font-semibold text-amber-900 hover:bg-amber-200 dark:bg-amber-500/20 dark:text-amber-200"
                          >
                            {part.n}
                          </button>
                        ) : (
                          <span key={j}>[{part.n}]</span>
                        ),
                      )}
                    </p>
                  )}
                </div>
                {run.status === "done" && (
                  <div className="flex items-center gap-3 border-t border-amber-200 px-4 py-2 dark:border-amber-500/30">
                    <button
                      onClick={copyDraft}
                      className="rounded border border-zinc-300 px-3 py-1 text-xs hover:bg-zinc-100 dark:border-zinc-700 dark:hover:bg-zinc-900"
                    >
                      Copy draft (with label)
                    </button>
                    <button
                      onClick={() => draft(run.speaker, run.topic)}
                      className="rounded border border-zinc-300 px-3 py-1 text-xs hover:bg-zinc-100 dark:border-zinc-700 dark:hover:bg-zinc-900"
                    >
                      Try again
                    </button>
                    {copiedNote && <span className="text-xs text-zinc-500">Copied.</span>}
                  </div>
                )}
              </div>
            )}

            {run.status === "done" && <Checks run={run} />}

            {run.status === "error" && (
              <p className="mt-4 rounded border border-red-300 bg-red-50 px-4 py-3 text-sm text-red-800 dark:border-red-900 dark:bg-red-950 dark:text-red-200">
                {run.error}
              </p>
            )}

            {run.sources.length > 0 && (
              <details className="mt-4" open={run.status === "done"}>
                <summary className="cursor-pointer text-xs font-semibold uppercase tracking-wider text-zinc-500">
                  Passages it drew on ({run.result ? `${cited.size} cited of ${run.sources.length}` : run.sources.length})
                </summary>
                <ol className="mt-2 space-y-1">
                  {run.sources.map((s) => (
                    <li key={s.n}>
                      <button
                        onClick={() => setOpen(s)}
                        className={`flex w-full gap-2 rounded px-2 py-1 text-left text-sm hover:bg-zinc-100 dark:hover:bg-zinc-900 ${
                          open?.chunkId === s.chunkId ? "bg-zinc-100 dark:bg-zinc-900" : ""
                        } ${run.result && !cited.has(s.n) ? "text-zinc-400" : ""}`}
                      >
                        <span className={`w-5 shrink-0 text-right tabular-nums ${cited.has(s.n) ? "font-semibold text-amber-700 dark:text-amber-400" : ""}`}>
                          {s.n}
                        </span>
                        <span className="min-w-0">
                          <span className="font-medium">{s.title}</span>
                          <span className="text-xs text-zinc-500">
                            {" "}
                            · {s.role === "opening" ? "how it opens" : "on this topic"} · lines {s.startLine}–{s.endLine}
                          </span>
                        </span>
                      </button>
                    </li>
                  ))}
                </ol>
              </details>
            )}

            {run.status === "done" && run.provider && (
              <p className="mt-3 text-xs text-zinc-400">
                {run.provider.model} ({run.provider.name === "ollama" ? "local, on this Mac" : run.provider.name}) ·{" "}
                {((run.ms ?? 0) / 1000).toFixed(1)} s · {wordCount(run.result?.text ?? "")} words (asked for 80–130)
              </p>
            )}
          </section>
        )}
      </div>

      {open && <SourcePanel key={open.noteId} source={open} onClose={() => setOpen(null)} />}
    </div>
  );
}

const wordCount = (text: string) => text.replace(/\[\d+\]/g, " ").split(/\s+/).filter((w) => /\w/.test(w)).length;

/** What a writer should check before using the draft. */
function Checks({ run }: { run: Run }) {
  const notes: string[] = [];
  for (const q of run.unfoundQuotes ?? []) {
    notes.push(`The quotation "${q.length > 80 ? `${q.slice(0, 77)}…` : q}" isn't in any of the passages. It may be made up: check it or remove it.`);
  }
  if (run.copied) {
    notes.push(`Copies ${run.copied.words} words in a row from passage ${run.copied.passage}: "${run.copied.text}". Rewrite it.`);
  }
  if (run.result?.invalid.length) notes.push(`Removed citations to passages that weren't provided: ${run.result.invalid.join(", ")}.`);
  if (run.result?.uncited) notes.push("This draft cites no passages, so nothing shows where its style came from.");
  else if (run.uncitedSentences?.length) {
    notes.push(
      `${run.uncitedSentences.length} sentence${run.uncitedSentences.length > 1 ? "s have" : " has"} no citation: ` +
        run.uncitedSentences.map((s) => `"${s.length > 80 ? `${s.slice(0, 77)}…` : s}"`).join(" "),
    );
  }
  if (/\[DETAIL[^\]]*\]/i.test(run.result?.text ?? "")) notes.push("Fill in the [DETAIL] placeholders with real, checked facts.");
  return (
    <div className="mt-3 text-xs">
      {notes.length === 0 ? (
        <p className="text-zinc-500">Checks: every sentence cites a passage, no quotation is made up, and no long run of words is copied from a past speech.</p>
      ) : (
        <ul className="list-disc space-y-1 pl-5 text-amber-700 dark:text-amber-400">
          {notes.map((n) => (
            <li key={n}>{n}</li>
          ))}
        </ul>
      )}
    </div>
  );
}
