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
    // An idle connection can fail while nobody is using it (Postgres restarts, or a
    // test drops its database). Without a listener, Node treats that error as unhandled
    // and stops the process. The pool replaces the connection on the next query.
    p.on("error", (err: Error & { code?: string }) => {
      console.error(`Postgres connection for vault "${vault.id}" failed while idle: ${err.code ?? ""} ${err.message}`);
    });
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
