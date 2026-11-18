import Link from "next/link";
import { notFound } from "next/navigation";
import { Suspense } from "react";
import { getBacklinks, getNote, getOutgoingLinks } from "@/lib/notes";

export default function NotePage({ params }: PageProps<"/notes/[id]">) {
  return (
    <main className="mx-auto w-full max-w-5xl px-4 py-10 sm:px-6">
      <Link href="/" className="text-sm text-zinc-500 hover:underline">
        ← All notes
      </Link>
      <Suspense fallback={<p className="mt-6 text-sm text-zinc-500">Loading note…</p>}>
        {params.then(({ id }) => (
          <NoteView id={id} />
        ))}
      </Suspense>
    </main>
  );
}

async function NoteView({ id }: { id: string }) {
  const noteId = Number(id);
  if (!Number.isInteger(noteId) || noteId <= 0) notFound();
  const [note, outgoing, backlinks] = await Promise.all([
    getNote(noteId),
    getOutgoingLinks(noteId),
    getBacklinks(noteId),
  ]);
  if (!note) notFound();

  // One entry per distinct target, in order of first appearance.
  const targets = [...new Map(outgoing.map((l) => [l.targetTitle ?? l.target, l])).values()];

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
        {/* Raw Markdown for now; rendered Markdown and passage highlighting come with cited answers. */}
        <pre className="mt-6 whitespace-pre-wrap break-words font-sans text-sm leading-6">{note.content}</pre>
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
      </aside>
    </div>
  );
}
