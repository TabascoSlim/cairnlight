"use client";

import Link from "next/link";
import { useCallback, useEffect, useRef, useState } from "react";
import type { AnswerEvent } from "@/lib/answer/answer";
import { plainWikilinks, splitCitations, type CitationCheck } from "@/lib/answer/citations";
import type { Passage } from "@/lib/answer/prompt";
import { NoteLines } from "./NoteLines";

interface Turn {
  id: number;
  question: string;
  status: "searching" | "writing" | "done" | "error";
  sources: Passage[];
  text: string;
  /** For a follow-up: the standalone question that was actually searched and answered. */
  searchedFor?: string;
  result?: CitationCheck;
  provider?: { name: string; model: string };
  ms?: number;
  error?: string;
}

interface NoteJson {
  id: number;
  title: string;
  path: string;
  content: string;
}

/** `examples` are the selected vault's starter questions. */
export function Ask({ examples }: { examples: readonly string[] }) {
  const [turns, setTurns] = useState<Turn[]>([]);
  const [question, setQuestion] = useState("");
  const [open, setOpen] = useState<Passage | null>(null);
  const busy = turns.some((t) => t.status === "searching" || t.status === "writing");
  const abortRef = useRef<AbortController | null>(null);
  const turnsRef = useRef<Turn[]>([]);

  useEffect(() => () => abortRef.current?.abort(), []);
  useEffect(() => {
    turnsRef.current = turns;
  }, [turns]);

  const update = (id: number, patch: (t: Turn) => Partial<Turn>) =>
    setTurns((ts) => ts.map((t) => (t.id === id ? { ...t, ...patch(t) } : t)));

  const ask = useCallback(async (q: string) => {
    const trimmed = q.trim();
    if (!trimmed) return;
    const id = Date.now();
    // The last answered turns, so the server can tell what a follow-up refers to.
    const history = turnsRef.current
      .filter((t) => t.status === "done" && t.result)
      .slice(-2)
      .map((t) => ({ question: t.searchedFor ?? t.question, answer: t.result!.text }));
    setTurns((ts) => [...ts, { id, question: trimmed, status: "searching", sources: [], text: "" }]);
    setQuestion("");
    // Bring the new question to the top of the screen, so its answer streams into view below it.
    setTimeout(() => document.getElementById(`turn-${id}`)?.scrollIntoView({ behavior: "smooth", block: "start" }), 0);

    const controller = new AbortController();
    abortRef.current = controller;
    try {
      const res = await fetch("/api/answer", {
        method: "POST",
        headers: { "content-type": "application/json" },
        body: JSON.stringify({ question: trimmed, history }),
        signal: controller.signal,
      });
      if (!res.ok || !res.body) {
        const body = (await res.json().catch(() => ({}))) as { error?: string };
        update(id, () => ({ status: "error", error: body.error ?? `HTTP ${res.status}` }));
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
          if (line.trim()) apply(id, JSON.parse(line) as AnswerEvent);
        }
        if (done) break;
      }
    } catch (err) {
      if ((err as Error).name !== "AbortError") {
        update(id, () => ({ status: "error", error: "Couldn't reach the server." }));
      }
    }
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, []);

  function apply(id: number, e: AnswerEvent) {
    if (e.type === "rewritten") update(id, () => ({ searchedFor: e.question }));
    if (e.type === "sources") update(id, () => ({ sources: e.sources, status: "writing" }));
    if (e.type === "delta") update(id, (t) => ({ text: t.text + e.text }));
    if (e.type === "done") update(id, () => ({ status: "done", result: e.answer, provider: e.provider, ms: e.ms }));
    if (e.type === "error") update(id, () => ({ status: "error", error: e.message }));
  }

  return (
    <div className={open ? "lg:pr-[32rem]" : ""}>
      <div className="mx-auto w-full max-w-3xl px-4 pb-40 pt-8 sm:px-6">
        <h1 className="text-2xl font-semibold tracking-tight">Ask your notes</h1>
        <p className="mt-1 text-sm text-zinc-500">
          Answers come only from your notes, and every claim cites the passage it came from.
        </p>

        {turns.length === 0 && examples.length > 0 && (
          <div className="try-list mt-8">
            <p className="text-xs font-semibold uppercase tracking-wider text-zinc-500">Try</p>
            <ul className="mt-2 flex flex-wrap gap-2">
              {examples.map((ex, i) => (
                <li key={ex} className="try-chip" style={{ "--i": i } as React.CSSProperties}>
                  <button
                    onClick={() => ask(ex)}
                    className="rounded-full border border-zinc-300 px-3 py-1.5 text-left text-sm hover:bg-zinc-100 dark:border-zinc-700 dark:hover:bg-zinc-900"
                  >
                    {ex}
                  </button>
                </li>
              ))}
            </ul>
          </div>
        )}

        <div className="mt-8 space-y-10">
          {turns.map((t) => (
            <TurnView key={t.id} turn={t} openSource={setOpen} activeChunk={open?.chunkId} />
          ))}
        </div>
      </div>

      <form
        onSubmit={(e) => {
          e.preventDefault();
          if (!busy) ask(question);
        }}
        className={`fixed inset-x-0 bottom-0 z-10 border-t border-zinc-200 bg-[var(--background)]/95 backdrop-blur dark:border-zinc-800 ${open ? "lg:right-[32rem]" : ""}`}
      >
        <div className="mx-auto flex w-full max-w-3xl gap-2 px-4 py-4 sm:px-6">
          <input
            value={question}
            onChange={(e) => setQuestion(e.target.value)}
            maxLength={500}
            placeholder="Ask a question about your notes…"
            aria-label="Question"
            className="min-w-0 flex-1 rounded border border-zinc-300 bg-transparent px-3 py-2 text-sm dark:border-zinc-700"
          />
          {turns.length > 0 && (
            <button
              type="button"
              disabled={busy}
              onClick={() => {
                setTurns([]);
                setOpen(null);
              }}
              title="Forget this conversation, so the next question isn't read as a follow-up"
              className="rounded border border-zinc-300 px-3 py-2 text-sm text-zinc-600 hover:bg-zinc-100 disabled:opacity-40 dark:border-zinc-700 dark:text-zinc-400 dark:hover:bg-zinc-900"
            >
              New
            </button>
          )}
          <button
            type="submit"
            disabled={busy || !question.trim()}
            className="rounded bg-zinc-900 px-4 py-2 text-sm text-white disabled:opacity-40 dark:bg-zinc-100 dark:text-zinc-900"
          >
            {busy ? "Answering…" : "Ask"}
          </button>
        </div>
      </form>

      {/* Keyed by note, so switching notes starts the panel fresh. */}
      {open && <SourcePanel key={open.noteId} source={open} onClose={() => setOpen(null)} />}
    </div>
  );
}

function TurnView({
  turn,
  openSource,
  activeChunk,
}: {
  turn: Turn;
  openSource: (p: Passage) => void;
  activeChunk?: number;
}) {
  const text = turn.result?.text ?? turn.text;
  const cited = new Set(turn.result?.cited ?? []);
  const byN = new Map(turn.sources.map((s) => [s.n, s]));

  return (
    <section id={`turn-${turn.id}`} aria-label={turn.question} className="scroll-mt-6 last:min-h-[60vh]">
      <p className="font-medium">{turn.question}</p>
      {turn.searchedFor && (
        <p className="mt-1 text-sm text-zinc-500">
          Read as a follow-up: <span className="italic">{turn.searchedFor}</span>
        </p>
      )}

      <div className="mt-3 text-[15px] leading-7">
        {turn.status === "searching" && <p className="text-sm text-zinc-500">Finding passages…</p>}
        {turn.status === "writing" && !turn.text && (
          <p className="text-sm text-zinc-500">
            Read {turn.sources.length} passages. Writing an answer…
          </p>
        )}
        {turn.result?.refused ? (
          <div className="rounded border border-zinc-300 bg-zinc-50 px-4 py-3 text-sm dark:border-zinc-700 dark:bg-zinc-900">
            <p className="font-medium">I don&apos;t know based on your notes.</p>
            <p className="mt-1 text-zinc-500">None of the passages found for this question answers it.</p>
          </div>
        ) : (
          text &&
          text.split(/\n{2,}/).map((para, i) => (
            <p key={i} className="mt-2 whitespace-pre-wrap first:mt-0">
              {splitCitations(para).map((part, j) =>
                part.type === "text" ? (
                  <InlineText key={j} text={part.text} />
                ) : byN.has(part.n) ? (
                  <button
                    key={j}
                    onClick={() => openSource(byN.get(part.n)!)}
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
          ))
        )}
        {turn.status === "error" && (
          <p className="rounded border border-red-300 bg-red-50 px-4 py-3 text-sm text-red-800 dark:border-red-900 dark:bg-red-950 dark:text-red-200">
            {turn.error}
          </p>
        )}
      </div>

      {turn.result && (turn.result.invalid.length > 0 || turn.result.uncited) && (
        <p className="mt-3 text-xs text-amber-700 dark:text-amber-400">
          {turn.result.invalid.length > 0 &&
            `Removed ${turn.result.invalid.length} citation${turn.result.invalid.length > 1 ? "s" : ""} to passages that weren't provided. `}
          {turn.result.uncited && "This answer cites no passages, so treat it with care."}
        </p>
      )}

      {turn.sources.length > 0 && (
        <details className="mt-4" open={turn.status === "done" && !turn.result?.refused}>
          <summary className="cursor-pointer text-xs font-semibold uppercase tracking-wider text-zinc-500">
            Sources ({turn.result ? `${cited.size} cited of ${turn.sources.length}` : turn.sources.length})
          </summary>
          <ol className="mt-2 space-y-1">
            {turn.sources.map((s) => {
              const isCited = cited.has(s.n);
              const where = s.headingPath.filter((h) => h !== s.title).join(" › ");
              return (
                <li key={s.n}>
                  <button
                    onClick={() => openSource(s)}
                    className={`flex w-full gap-2 rounded px-2 py-1 text-left text-sm hover:bg-zinc-100 dark:hover:bg-zinc-900 ${
                      activeChunk === s.chunkId ? "bg-zinc-100 dark:bg-zinc-900" : ""
                    } ${turn.result && !isCited ? "text-zinc-400" : ""}`}
                  >
                    <span className={`w-5 shrink-0 text-right tabular-nums ${isCited ? "font-semibold text-amber-700 dark:text-amber-400" : ""}`}>
                      {s.n}
                    </span>
                    <span className="min-w-0">
                      <span className="font-medium">{s.title}</span>
                      {where && <span className="text-zinc-500"> › {where}</span>}
                      <span className="text-xs text-zinc-500">
                        {" "}
                        · lines {s.startLine}–{s.endLine}
                        {s.viaLink && ` · linked from ${s.viaLink}`}
                      </span>
                    </span>
                  </button>
                </li>
              );
            })}
          </ol>
        </details>
      )}

      {turn.status === "done" && turn.provider && (
        <p className="mt-3 text-xs text-zinc-400">
          {turn.provider.model} ({turn.provider.name === "ollama" ? "local, on this Mac" : turn.provider.name}) ·{" "}
          {((turn.ms ?? 0) / 1000).toFixed(1)} s
        </p>
      )}
    </section>
  );
}

const noteCache = new Map<number, Promise<NoteJson>>();

export function SourcePanel({ source, onClose }: { source: Passage; onClose: () => void }) {
  const [note, setNote] = useState<NoteJson | null>(null);
  const [error, setError] = useState<string | null>(null);
  const scrollRef = useRef<HTMLDivElement>(null);
  const closeRef = useRef<HTMLButtonElement>(null);

  useEffect(() => {
    let live = true;
    if (!noteCache.has(source.noteId)) {
      noteCache.set(
        source.noteId,
        fetch(`/api/notes/${source.noteId}`).then((r) => (r.ok ? r.json() : Promise.reject(new Error(`HTTP ${r.status}`)))),
      );
    }
    noteCache
      .get(source.noteId)!
      .then((n) => live && setNote(n))
      .catch(() => {
        noteCache.delete(source.noteId);
        if (live) setError("Couldn't load this note.");
      });
    return () => {
      live = false;
    };
  }, [source.noteId]);

  // Scroll the highlighted passage into view inside the panel once the note is shown.
  useEffect(() => {
    if (!note) return;
    const row = scrollRef.current?.querySelector(`#P${source.startLine}`);
    row?.scrollIntoView({ block: "center" });
  }, [note, source.startLine]);

  useEffect(() => {
    closeRef.current?.focus();
    const onKey = (e: KeyboardEvent) => e.key === "Escape" && onClose();
    window.addEventListener("keydown", onKey);
    return () => window.removeEventListener("keydown", onKey);
  }, [onClose]);

  return (
    <aside
      aria-label={`Source: ${source.title}`}
      className="fixed inset-0 z-20 flex flex-col bg-[var(--background)] lg:inset-y-0 lg:left-auto lg:right-0 lg:w-[32rem] lg:border-l lg:border-zinc-200 lg:dark:border-zinc-800"
    >
      <header className="flex items-start gap-3 border-b border-zinc-200 px-4 py-3 dark:border-zinc-800">
        <div className="min-w-0 flex-1">
          <p className="text-xs text-zinc-500">Source {source.n}</p>
          <h2 className="truncate font-semibold">{source.title}</h2>
          <p className="text-xs text-zinc-500">
            {source.headingPath.filter((h) => h !== source.title).join(" › ") || "Top of note"} · lines{" "}
            {source.startLine}–{source.endLine}
          </p>
        </div>
        <Link
          href={`/notes/${source.noteId}?lines=${source.startLine}-${source.endLine}#L${source.startLine}`}
          className="shrink-0 pt-4 text-xs text-zinc-500 hover:underline"
        >
          Open note
        </Link>
        <button
          ref={closeRef}
          onClick={onClose}
          aria-label="Close source"
          className="shrink-0 rounded px-2 py-1 text-xl leading-none text-zinc-500 hover:bg-zinc-100 dark:hover:bg-zinc-900"
        >
          ×
        </button>
      </header>
      <div ref={scrollRef} className="flex-1 overflow-y-auto px-4 py-4">
        {error && <p className="text-sm text-red-600">{error}</p>}
        {!note && !error && <p className="text-sm text-zinc-500">Loading…</p>}
        {note && <NoteLines content={note.content} highlight={[source.startLine, source.endLine]} idPrefix="P" />}
      </div>
    </aside>
  );
}

/** Renders **bold** and *italic* from model output as elements, and [[wikilinks]] as plain text. Never parses HTML. */
export function InlineText({ text }: { text: string }) {
  const parts = plainWikilinks(text).split(/(\*\*[^*\n]+\*\*|\*[^*\s][^*\n]*\*)/g);
  return (
    <>
      {parts.map((p, i) =>
        p.startsWith("**") && p.endsWith("**") && p.length > 4 ? (
          <strong key={i}>{p.slice(2, -2)}</strong>
        ) : p.startsWith("*") && p.endsWith("*") && p.length > 2 ? (
          <em key={i}>{p.slice(1, -1)}</em>
        ) : (
          p
        ),
      )}
    </>
  );
}
