import Link from "next/link";
import { Suspense } from "react";
import { VaultSwitch } from "@/components/VaultSwitch";
import { currentVault } from "@/lib/current-vault";
import { DRAFT_VAULT } from "@/lib/draft/shared";
import { VAULTS } from "@/lib/vaults";
import { VERSION } from "@/lib/version";

export function Nav() {
  return (
    <nav className="border-b border-zinc-200 dark:border-zinc-800">
      <div className="mx-auto flex w-full max-w-5xl flex-wrap items-center gap-x-5 gap-y-2 px-4 py-3 text-sm sm:px-6">
        <Link href="/" className="font-semibold tracking-tight">
          Cairnlight
          <span className="ml-1.5 align-middle font-mono text-[11px] font-normal text-zinc-500">v{VERSION}</span>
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
        <Link href="/evals" className="text-zinc-600 hover:text-zinc-900 dark:text-zinc-400 dark:hover:text-zinc-100">
          Evals
        </Link>
        <Suspense fallback={null}>
          <DraftLink />
        </Suspense>
        <Suspense fallback={null}>
          <CurrentVaultSwitch />
        </Suspense>
      </div>
    </nav>
  );
}

async function CurrentVaultSwitch() {
  const vault = await currentVault();
  return <VaultSwitch current={vault.id} vaults={VAULTS.map(({ id, label }) => ({ id, label }))} />;
}

/** Drafting only works on the speech library, so the link only shows there. */
async function DraftLink() {
  const vault = await currentVault();
  if (vault.id !== DRAFT_VAULT) return null;
  return (
    <Link href="/draft" className="text-zinc-600 hover:text-zinc-900 dark:text-zinc-400 dark:hover:text-zinc-100">
      Draft
    </Link>
  );
}
