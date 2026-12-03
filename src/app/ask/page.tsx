import { Suspense } from "react";
import { Ask } from "@/components/Ask";
import { currentVault } from "@/lib/current-vault";

export const metadata = { title: "Ask · Cairnlight" };

export default function AskPage() {
  return (
    <Suspense fallback={<Ask examples={[]} />}>
      <VaultAsk />
    </Suspense>
  );
}

// Keyed by vault, so switching vaults starts a fresh conversation: an answer
// from one vault's notes must not become follow-up context for another's.
async function VaultAsk() {
  const vault = await currentVault();
  return <Ask key={vault.id} examples={vault.examples} />;
}
