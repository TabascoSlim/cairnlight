import Link from "next/link";
import { notFound } from "next/navigation";
import { Suspense } from "react";
import { NoteLines } from "@/components/NoteLines";
import { ScrollToLine } from "@/components/ScrollToLine";
import { currentVault } from "@/lib/current-vault";
import { poolFor } from "@/lib/db";
import { getBacklinks, getNote, getOutgoingLinks } from "@/lib/notes";

export default function NotePage({ params, searchParams }: PageProps<"/notes/[id]">) {
  return (
    <main className="mx-auto w-full max-w-5xl px-4 py-10 sm:px-6">
      <Link href="/" className="text-sm text-zinc-500 hover:underline">
        ← All notes
      </Link>
      <Suspense fallback={<p className="mt-6 text-sm text-zinc-500">Loading note…</p>}>
        {Promise.all([params, searchParams]).then(([{ id }, sp]) => (
          <NoteView id={id} lines={typeof sp.lines === "string" ? sp.lines : undefined} />
        ))}
      </Suspense>
    </main>
  );
}

/** "6-9" → [6, 9]; anything else → null. */
function parseLineRange(value: string | undefined): [number, number] | null {
  const m = value?.match(/^(\d{1,6})(?:-(\d{1,6}))?$/);
  if (!m) return null;
  const start = Number(m[1]);
  const end = m[2] ? Number(m[2]) : start;
  return start >= 1 && end >= start ? [start, end] : null;
}

async function NoteView({ id, lines }: { id: string; lines?: string }) {
  const highlight = parseLineRange(lines);
  const noteId = Number(id);
  if (!Number.isInteger(noteId) || noteId <= 0) notFound();
  const db = poolFor(await currentVault());
  const [note, outgoing, backlinks] = await Promise.all([
    getNote(noteId, db),
    getOutgoingLinks(noteId, db),
    getBacklinks(noteId, db),
  ]);
  if (!note) notFound();

  // One entry per distinct target, in order of first appearance.
  const targets = [
    ...new Map(outgoing.filter((l) => !l.attachment).map((l) => [l.targetTitle ?? l.target, l])).values(),
  ];
  const attachments = [...new Set(outgoing.filter((l) => l.attachment).map((l) => l.target))];

  return (
    <div className="mt-6 grid gap-10 lg:grid-cols-[1fr_18rem]">
      <article className="min-w-0">
        <h1 className="text-2xl font-semibold tracking-tight">{note.title}</h1>
        <p className="mt-1 text-xs text-zinc-500">{note.path}</p>
        {(note.tags.length > 0 || note.aliases.length > 0) && (
          <div className="mt-3 flex flex-wrap gap-2 text-xs">
            {note.tags.map((t) => (
              <span key={t} className="rounded bg-zinc-100 px-2 py-0.5 text-zinc-700 dark:bg-zinc-800 dark:text-zinc-300">
                #{t}
              </span>
            ))}
            {note.aliases.map((a) => (
              <span key={a} className="rounded border border-zinc-300 px-2 py-0.5 text-zinc-600 dark:border-zinc-700 dark:text-zinc-400">
                aka {a}
              </span>
            ))}
          </div>
        )}
        {/* Raw Markdown, one anchor per line (#L12) so search results and citations can point at a passage. */}
        {highlight && <ScrollToLine line={highlight[0]} />}
        <div className="mt-6">
          <NoteLines content={note.content} highlight={highlight} />
        </div>
      </article>

      <aside className="space-y-8 text-sm">
        <section>
          <h2 className="text-xs font-semibold uppercase tracking-wider text-zinc-500">
            Backlinks <span className="font-normal">({backlinks.length})</span>
          </h2>
          {backlinks.length === 0 ? (
            <p className="mt-2 text-zinc-500">No notes link here.</p>
          ) : (
            <ul className="mt-2 space-y-3">
              {backlinks.map((b) => (
                <li key={b.noteId}>
                  <Link href={`/notes/${b.noteId}`} className="font-medium hover:underline">
                    {b.title}
                  </Link>
                  {b.mentions.map((m) => (
                    <p key={m.line} className="mt-1 line-clamp-2 text-xs text-zinc-500">
                      <span className="tabular-nums">L{m.line}</span> {m.text}
                    </p>
                  ))}
                </li>
              ))}
            </ul>
          )}
        </section>

        <section>
          <h2 className="text-xs font-semibold uppercase tracking-wider text-zinc-500">
            Links to <span className="font-normal">({targets.length})</span>
          </h2>
          <ul className="mt-2 space-y-1">
            {targets.map((l) =>
              l.targetNoteId ? (
                <li key={l.targetNoteId}>
                  <Link href={`/notes/${l.targetNoteId}`} className="hover:underline">
                    {l.targetTitle}
                  </Link>
                  {l.embed && <span className="ml-1 text-xs text-zinc-500">(embed)</span>}
                </li>
              ) : (
                <li key={l.target} className="text-zinc-400" title="No note with this name yet">
                  {l.target} <span className="text-xs">(missing)</span>
                </li>
              ),
            )}
          </ul>
        </section>

        {attachments.length > 0 && (
          <section>
            <h2 className="text-xs font-semibold uppercase tracking-wider text-zinc-500">
              Attachments <span className="font-normal">({attachments.length})</span>
            </h2>
            <ul className="mt-2 space-y-1 text-zinc-600 dark:text-zinc-400">
              {attachments.map((a) => (
                <li key={a} className="break-all" title="Images and files aren't searched yet">
                  {a}
                </li>
              ))}
            </ul>
          </section>
        )}
      </aside>
    </div>
  );
}
