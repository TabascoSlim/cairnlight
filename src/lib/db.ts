import { Pool } from "pg";

// One pool per process. In dev, Next.js hot reload re-imports modules, so keep
// the pool on globalThis instead of opening a new one on every reload.
const globalForDb = globalThis as unknown as { cairnlightPool?: Pool };

export const pool =
  globalForDb.cairnlightPool ??
  new Pool({
    connectionString:
      process.env.DATABASE_URL ?? "postgres://cairnlight:cairnlight@localhost:5433/cairnlight",
    max: 5,
  });

if (process.env.NODE_ENV !== "production") globalForDb.cairnlightPool = pool;
