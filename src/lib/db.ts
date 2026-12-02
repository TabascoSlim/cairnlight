import { Pool } from "pg";
import { DEFAULT_VAULT, databaseUrl, type Vault } from "./vaults";

// One pool per vault per process. In dev, Next.js hot reload re-imports
// modules, so keep the pools on globalThis instead of opening new ones on
// every reload.
const globalForDb = globalThis as unknown as { cairnlightPools?: Map<string, Pool> };
const pools = (globalForDb.cairnlightPools ??= new Map());

/** The connection pool for a vault's database. */
export function poolFor(vault: Vault): Pool {
  let p = pools.get(vault.id);
  if (!p) {
    p = new Pool({ connectionString: databaseUrl(vault), max: 5 });
    pools.set(vault.id, p);
  }
  return p;
}

/** The default vault's pool. */
export const pool = poolFor(DEFAULT_VAULT);

/** Closes every pool this process opened (for scripts and tests). */
export async function closePools(): Promise<void> {
  await Promise.all([...pools.values()].map((p) => p.end().catch(() => {})));
  pools.clear();
}
