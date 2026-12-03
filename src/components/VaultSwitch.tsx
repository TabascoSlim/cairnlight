"use client";

import { usePathname, useRouter } from "next/navigation";
import { useEffect, useTransition } from "react";
import { setVault } from "@/app/actions";

/** Picks which vault the whole app reads. Note ids belong to one vault, so a note page goes home. */
export function VaultSwitch({ current, vaults }: { current: string; vaults: { id: string; label: string }[] }) {
  const router = useRouter();
  const pathname = usePathname();
  const [pending, startTransition] = useTransition();
  // Lets the page fade out vault-specific content (the Ask page's examples) while the new vault loads.
  useEffect(() => {
    if (!pending) return;
    document.documentElement.dataset.vaultSwitching = "";
    return () => {
      delete document.documentElement.dataset.vaultSwitching;
    };
  }, [pending]);
  return (
    <label className="ml-auto flex items-center gap-2 text-zinc-500">
      <span className="hidden sm:inline">Vault</span>
      <select
        aria-label="Vault"
        value={current}
        disabled={pending}
        onChange={(e) => {
          const id = e.target.value;
          startTransition(async () => {
            await setVault(id);
            if (pathname.startsWith("/notes/")) router.push("/");
            else router.refresh();
          });
        }}
        className="rounded border border-zinc-300 bg-transparent px-2 py-1 text-zinc-800 dark:border-zinc-700 dark:text-zinc-200"
      >
        {vaults.map((v) => (
          <option key={v.id} value={v.id}>
            {v.label}
          </option>
        ))}
      </select>
    </label>
  );
}
