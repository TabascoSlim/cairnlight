import Link from "next/link";
import { Suspense } from "react";
import { Snippet } from "@/components/Snippet";
import { SearchForm } from "@/components/SearchForm";
import { currentVault } from "@/lib/current-vault";
import { poolFor } from "@/lib/db";
import { readSearchParams } from "@/lib/search/params";
import { search } from "@/lib/search/search";
import { cleanTag, notesWithTag, tagCounts, tagsByField, type TagCount } from "@/lib/search/tags";
import { speechByline } from "@/lib/speeches/speakers";

export default function SearchPage({ searchParams }: PageProps<"/search">) {
  return (
    <main className="mx-auto w-full max-w-3xl px-4 py-10 sm:px-6">
      <Link href="/" className="text-sm text-zinc-500 hover:underline">
        ← All notes
      </Link>
      <h1 className="mt-4 text-2xl font-semibold tracking-tight">Search</h1>
      <Suspense fallback={<div className="mt-6"><SearchForm /></div>}>
        {searchParams.then((sp) => {
          const opts = readSearchParams((k) => {
            const v = sp[k];
            return Array.isArray(v) ? v[0] : v;
          });
          return (
            <>
              <div className="mt-6">
                <SearchForm q={opts.q} mode={opts.mode} tag={opts.tag} />
              </div>
              <Suspense key={JSON.stringify(opts)} fallback={<p className="mt-8 text-sm text-zinc-500">Searching…</p>}>
                {opts.q.trim() ? <Results {...opts} /> : cleanTag(opts.tag) ? <Tagged tag={cleanTag(opts.tag)} /> : <TagBrowser />}
              </Suspense>
            </>
          );
        })}
      </Suspense>
    </main>
  );
}

async function Results(opts: ReturnType<typeof readSearchParams>) {
  const results = await search(poolFor(await currentVault()), opts.q, { mode: opts.mode, tag: opts.tag || undefined, limit: 20 });
  if (results.length === 0) {
    return <p className="mt-8 text-sm text-zinc-500">No passages match{opts.tag ? ` in notes tagged #${cleanTag(opts.tag)}` : ""}.</p>;
  }
  return (
    <>
    {cleanTag(opts.tag) && (
      <p className="mt-8 text-sm text-zinc-500">
        Passages from notes tagged <TagChip tag={cleanTag(opts.tag)} />.{" "}
        <Link href={tagHref(cleanTag(opts.tag))} className="underline">List all notes with this tag</Link>
      </p>
    )}
    <ol className="mt-8 space-y-6">
      {results.map((r) => (
        <li key={r.chunkId}>
          <Link
            href={`/notes/${r.noteId}?lines=${r.startLine}-${r.endLine}#L${r.startLine}`}
            className="font-medium hover:underline"
          >
            {r.title}
          </Link>
          <p className="text-xs text-zinc-500">
            {r.headingPath.filter((h) => h !== r.title).join(" › ") || "Top of note"} · lines {r.startLine}–{r.endLine}
            {opts.mode === "hybrid" && (
              <>
                {" · "}
                {[r.keywordRank && "keyword", r.semanticRank && "meaning"].filter(Boolean).join(" + ")}
              </>
            )}
          </p>
          <p className="mt-1 text-sm leading-6 text-zinc-700 dark:text-zinc-300">
            <Snippet text={r.snippet} />
          </p>
        </li>
      ))}
    </ol>
    </>
  );
}

const tagHref = (tag: string) => `/search?tag=${encodeURIComponent(tag)}`;

function TagChip({ tag, count }: { tag: string; count?: number }) {
  return (
    <Link
      href={tagHref(tag)}
      className="inline-block rounded-full border border-zinc-300 px-2 py-0.5 text-xs text-zinc-700 hover:bg-zinc-100 dark:border-zinc-700 dark:text-zinc-300 dark:hover:bg-zinc-800"
    >
      #{tag}
      {count !== undefined && <span className="ml-1 tabular-nums text-zinc-500">{count}</span>}
    </Link>
  );
}

/** Whole notes with a tag: "Things tagged #space", not passages that mention the word. */
async function Tagged({ tag }: { tag: string }) {
  const notes = await notesWithTag(poolFor(await currentVault()), tag);
  if (notes.length === 0) {
    return (
      <p className="mt-8 text-sm text-zinc-500">
        No notes are tagged #{tag}. <Link href="/search" className="underline">See all tags</Link>
      </p>
    );
  }
  return (
    <section className="mt-8">
      <h2 className="text-lg font-semibold">
        {notes.length} {notes.length === 1 ? "note" : "notes"} tagged #{tag}
      </h2>
      <p className="text-sm text-zinc-500">
        Every note with this tag, by file name. Type words above to search inside them.{" "}
        <Link href="/search" className="underline">See all tags</Link>
      </p>
      <ul className="mt-4 divide-y divide-zinc-200 border-y border-zinc-200 dark:divide-zinc-800 dark:border-zinc-800">
        {notes.map((n) => (
          <li key={n.id} className="py-3">
            <Link href={`/notes/${n.id}`} className="font-medium hover:underline">
              {n.title}
            </Link>
            {speechByline(n.title) && <p className="text-xs text-zinc-500">{speechByline(n.title)}</p>}
            <p className="mt-1 flex flex-wrap gap-1">
              {n.tags.map((t) => (
                <TagChip key={t} tag={t} />
              ))}
            </p>
          </li>
        ))}
      </ul>
    </section>
  );
}

const FIELD_LABELS: Record<string, string> = { topics: "Topics", event_type: "Event type", audience: "Audience", tone: "Tone" };

/** With nothing typed: every tag in the vault, grouped by field when the vault has tag fields. */
async function TagBrowser() {
  const vault = await currentVault();
  const pool = poolFor(vault);
  const [groups, all] = await Promise.all([tagsByField(pool, vault.tagFields ?? []), tagCounts(pool)]);
  if (all.length === 0) return null;
  const grouped = new Set(groups.flatMap((g) => g.tags.map((t) => t.tag.toLowerCase())));
  const other = all.filter((t) => !grouped.has(t.tag.toLowerCase()));
  const sections: { label: string; tags: TagCount[] }[] = [
    ...groups.filter((g) => g.tags.length).map((g) => ({ label: FIELD_LABELS[g.field] ?? g.field, tags: g.tags })),
    ...(other.length ? [{ label: groups.length ? "Other tags" : "Tags", tags: other }] : []),
  ];
  return (
    <section className="mt-8 space-y-5">
      <p className="text-sm text-zinc-500">Browse by tag: click one to list every note that has it. The number is how many notes.</p>
      {sections.map((s) => (
        <div key={s.label}>
          <h2 className="text-xs font-semibold uppercase tracking-wider text-zinc-500">{s.label}</h2>
          <p className="mt-2 flex flex-wrap gap-1.5">
            {s.tags.map((t) => (
              <TagChip key={t.tag} tag={t.tag} count={t.notes} />
            ))}
          </p>
        </div>
      ))}
    </section>
  );
}
