import type { SearchMode } from "@/lib/search/search";

/** A plain GET form, so searches are shareable URLs and work without JavaScript. */
export function SearchForm({ q = "", mode = "hybrid", tag = "" }: { q?: string; mode?: SearchMode; tag?: string }) {
  return (
    <form action="/search" className="flex flex-wrap gap-2" role="search">
      <input
        type="search"
        name="q"
        defaultValue={q}
        placeholder="Search your notes…"
        aria-label="Search query"
        className="min-w-0 flex-1 basis-64 rounded border border-zinc-300 bg-transparent px-3 py-2 text-sm dark:border-zinc-700"
      />
      <select
        name="mode"
        defaultValue={mode}
        aria-label="Search mode"
        className="rounded border border-zinc-300 bg-transparent px-2 py-2 text-sm dark:border-zinc-700"
      >
        <option value="hybrid">Keyword + meaning</option>
        <option value="keyword">Keyword only</option>
        <option value="semantic">Meaning only</option>
      </select>
      <input
        type="text"
        name="tag"
        defaultValue={tag}
        placeholder="#tag"
        aria-label="Filter by tag"
        className="w-28 rounded border border-zinc-300 bg-transparent px-2 py-2 text-sm dark:border-zinc-700"
      />
      <button type="submit" className="rounded bg-zinc-900 px-4 py-2 text-sm text-white dark:bg-zinc-100 dark:text-zinc-900">
        Search
      </button>
    </form>
  );
}
