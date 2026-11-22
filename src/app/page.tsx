import Link from "next/link";
import { connection } from "next/server";
import { Suspense } from "react";
import { SearchForm } from "@/components/SearchForm";
import { pool } from "@/lib/db";

interface NoteRow {
  id: number;
  path: string;
  title: string;
  word_count: number;
}

export default function Home() {
  return (
    <main className="mx-auto w-full max-w-3xl px-4 py-10 sm:px-6">
      <h1 className="text-2xl font-semibold tracking-tight">Cairnlight</h1>
      <p className="mt-1 text-sm text-zinc-500">Notes loaded from the vault.</p>
      <div className="mt-6">
        <SearchForm />
      </div>
      <Suspense fallback={<p className="mt-8 text-sm text-zinc-500">Loading notes…</p>}>
        <NoteList />
      </Suspense>
    </main>
  );
}

async function NoteList() {
  // Read the database at request time, not at build time.
  await connection();
  let notes: NoteRow[];
  try {
    const { rows } = await pool.query<NoteRow>(
      "SELECT id, path, title, word_count FROM notes ORDER BY path",
    );
    notes = rows;
  } catch (err) {
    return (
      <p className="mt-8 rounded border border-red-300 bg-red-50 p-4 text-sm text-red-800 dark:border-red-900 dark:bg-red-950 dark:text-red-200">
        Can&apos;t reach the database ({(err as Error).message}). Is it running?
        Try <code>docker compose up -d</code>, then <code>npm run db:migrate</code> and{" "}
        <code>npm run ingest</code>.
      </p>
    );
  }

  if (notes.length === 0) {
    return (
      <p className="mt-8 text-sm text-zinc-500">
        No notes yet. Run <code>npm run ingest</code> to load the sample vault.
      </p>
    );
  }

  // Group by top-level folder ("Characters", "Stories", …); root notes go first.
  const groups = new Map<string, NoteRow[]>();
  for (const n of notes) {
    const folder = n.path.includes("/") ? n.path.slice(0, n.path.indexOf("/")) : "";
    groups.set(folder, [...(groups.get(folder) ?? []), n]);
  }
  const ordered = [...groups.entries()].sort(([a], [b]) => (a === "" ? -1 : b === "" ? 1 : a.localeCompare(b)));

  return (
    <div className="mt-8 space-y-8">
      <p className="text-sm text-zinc-500">{notes.length} notes</p>
      {ordered.map(([folder, items]) => (
        <section key={folder || "root"}>
          <h2 className="text-xs font-semibold uppercase tracking-wider text-zinc-500">
            {folder || "Vault root"} <span className="font-normal">({items.length})</span>
          </h2>
          <ul className="mt-2 divide-y divide-zinc-200 border-y border-zinc-200 dark:divide-zinc-800 dark:border-zinc-800">
            {items.map((n) => (
              <li key={n.id} className="flex items-baseline justify-between gap-4 py-2">
                <Link href={`/notes/${n.id}`} className="min-w-0 truncate hover:underline">
                  {n.title}
                </Link>
                <span className="shrink-0 text-xs tabular-nums text-zinc-500">{n.word_count} words</span>
              </li>
            ))}
          </ul>
        </section>
      ))}
    </div>
  );
}
