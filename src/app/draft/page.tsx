import Link from "next/link";
import { Suspense } from "react";
import { Draft } from "@/components/Draft";
import { currentVault } from "@/lib/current-vault";
import { DRAFT_VAULT } from "@/lib/draft/shared";

export const metadata = { title: "Draft · Cairnlight" };

export default function DraftPage() {
  return (
    <Suspense fallback={null}>
      <VaultDraft />
    </Suspense>
  );
}

async function VaultDraft() {
  const vault = await currentVault();
  if (vault.id !== DRAFT_VAULT) {
    return (
      <div className="mx-auto w-full max-w-3xl px-4 pt-8 sm:px-6">
        <h1 className="text-2xl font-semibold tracking-tight">Draft in their voice</h1>
        <p className="mt-3 text-sm text-zinc-500">
          Drafting works on the Speech library, where every speech names its speaker. Switch to it with the vault menu at the
          top right. <Link href="/ask" className="underline">Ask</Link> works on every vault.
        </p>
      </div>
    );
  }
  return <Draft />;
}
