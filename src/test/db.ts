// Throwaway databases for integration tests, on the local Postgres from docker compose.
import { Pool } from "pg";
import { migrate } from "@/lib/migrate";

export const ADMIN_URL =
  process.env.DATABASE_URL ?? "postgres://cairnlight:cairnlight@localhost:5433/cairnlight";

/**
 * True when Postgres answers. Database tests skip themselves when it doesn't,
 * unless REQUIRE_POSTGRES is set (as in CI), where a skip would hide failures.
 */
export async function postgresIsUp(): Promise<boolean> {
  const probe = new Pool({ connectionString: ADMIN_URL, connectionTimeoutMillis: 1500 });
  try {
    await probe.query("SELECT 1");
    return true;
  } catch (err) {
    if (process.env.REQUIRE_POSTGRES) {
      throw new Error(`REQUIRE_POSTGRES is set but Postgres isn't reachable at ${new URL(ADMIN_URL).host}`, {
        cause: err,
      });
    }
    return false;
  } finally {
    await probe.end();
  }
}

/** Creates a fresh, fully migrated database. Call drop() when done. */
export async function createTestDatabase(): Promise<{ pool: Pool; url: string; drop: () => Promise<void> }> {
  const name = `cairnlight_test_${process.pid}_${Date.now()}_${Math.random().toString(36).slice(2, 8)}`;
  const url = new URL(ADMIN_URL);
  url.pathname = `/${name}`;
  const admin = new Pool({ connectionString: ADMIN_URL });
  await admin.query(`CREATE DATABASE "${name}"`);
  const pool = new Pool({ connectionString: url.toString() });
  // DROP DATABASE ... WITH (FORCE) terminates connections that are still closing
  // after pool.end(); Postgres reports that as error 57P01. Expected at teardown only.
  pool.on("error", (err: Error & { code?: string }) => {
    if (err.code !== "57P01") throw err;
  });
  await migrate(pool);
  return {
    pool,
    url: url.toString(),
    drop: async () => {
      await pool.end();
      await admin.query(`DROP DATABASE IF EXISTS "${name}" WITH (FORCE)`);
      await admin.end();
    },
  };
}
