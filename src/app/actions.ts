"use server";

import { cookies } from "next/headers";
import { VAULT_COOKIE } from "@/lib/current-vault";
import { isVaultId } from "@/lib/vaults";

/** Remembers the chosen vault for this browser. Unknown ids are ignored. */
export async function setVault(id: string): Promise<void> {
  if (!isVaultId(id)) return;
  (await cookies()).set(VAULT_COOKIE, id, {
    path: "/",
    sameSite: "lax",
    httpOnly: true,
    maxAge: 60 * 60 * 24 * 365,
  });
}
