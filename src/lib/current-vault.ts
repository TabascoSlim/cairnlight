// Which vault this request is about, from the vault switch's cookie.
// Server-only: pages, route handlers and server functions.
import { cookies } from "next/headers";
import { vaultById, type Vault } from "./vaults";

export const VAULT_COOKIE = "cairnlight_vault";

export async function currentVault(): Promise<Vault> {
  return vaultById((await cookies()).get(VAULT_COOKIE)?.value);
}
