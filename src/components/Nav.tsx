import Link from "next/link";

export function Nav() {
  return (
    <nav className="border-b border-zinc-200 dark:border-zinc-800">
      <div className="mx-auto flex w-full max-w-5xl items-center gap-5 px-4 py-3 text-sm sm:px-6">
        <Link href="/" className="font-semibold tracking-tight">
          Cairnlight
        </Link>
        <Link href="/ask" className="text-zinc-600 hover:text-zinc-900 dark:text-zinc-400 dark:hover:text-zinc-100">
          Ask
        </Link>
        <Link href="/search" className="text-zinc-600 hover:text-zinc-900 dark:text-zinc-400 dark:hover:text-zinc-100">
          Search
        </Link>
        <Link href="/" className="text-zinc-600 hover:text-zinc-900 dark:text-zinc-400 dark:hover:text-zinc-100">
          Notes
        </Link>
      </div>
    </nav>
  );
}
