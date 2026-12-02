import Link from "next/link";
import { Suspense } from "react";
import { Snippet } from "@/components/Snippet";
import { SearchForm } from "@/components/SearchForm";
import { currentVault } from "@/lib/current-vault";
import { poolFor } from "@/lib/db";
import { readSearchParams } from "@/lib/search/params";
import { search } from "@/lib/search/search";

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
              {opts.q.trim() && (
                <Suspense key={JSON.stringify(opts)} fallback={<p className="mt-8 text-sm text-zinc-500">Searching…</p>}>
                  <Results {...opts} />
                </Suspense>
              )}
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
    return <p className="mt-8 text-sm text-zinc-500">No passages match.</p>;
  }
  return (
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
  );
}
