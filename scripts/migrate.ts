// Applies db/migrations/*.sql to every vault's database that exists, once each.
// Run with `npm run db:migrate`. (A vault's database is created by its first ingest.)
import { closePools, poolFor } from "../src/lib/db";
import { ensureDatabase, migrate } from "../src/lib/migrate";
import { DEFAULT_VAULT, VAULTS, databaseUrl } from "../src/lib/vaults";

async function main() {
  for (const vault of VAULTS) {
    // The default database is created by Docker; create the others on demand.
    if (vault.id !== DEFAULT_VAULT.id && (await ensureDatabase(databaseUrl(vault)))) {
      console.log(`created database ${vault.database}`);
    }
    const applied = await migrate(poolFor(vault));
    for (const name of applied) console.log(`${vault.id}: applied ${name}`);
  }
  console.log("migrations up to date");
}

main()
  .catch((err) => {
    console.error(err);
    process.exitCode = 1;
  })
  .finally(() => closePools());
