// Loads a vault folder into its own database. Examples:
//   npm run ingest                        the Sherlock Holmes sample vault
//   npm run ingest -- --vault=lab-docs    the lab documents vault
//   npm run ingest -- /path/to/folder     any folder, into the default vault's database
// Add --force to re-parse every note even if its file hasn't changed.
// The vault's database is created and migrated first if it doesn't exist yet.
import path from "node:path";
import { closePools, poolFor } from "../src/lib/db";
import { ensureDatabase, migrate } from "../src/lib/migrate";
import { ingestVault, type IngestStats } from "../src/lib/vault/ingest";
import { databaseUrl } from "../src/lib/vaults";
import { vaultFromArgs } from "./vault-arg";

async function main() {
  const args = process.argv.slice(2);
  const vault = vaultFromArgs(args);
  const force = args.includes("--force");
  const folder = args.find((a) => !a.startsWith("--"));
  const root = path.resolve(folder ?? (vault.id === "sherlock" ? process.env.VAULT_PATH : undefined) ?? vault.folder);

  if (await ensureDatabase(databaseUrl(vault))) console.log(`created database ${vault.database}`);
  const pool = poolFor(vault);
  await migrate(pool);

  const s = await ingestVault(pool, root, { force, tagFields: vault.tagFields });
  console.log(`vault ${vault.id}: found ${s.found} notes in ${root}`);
  console.log(`added ${s.added}, updated ${s.updated}, unchanged ${s.unchanged}, removed ${s.removed}`);
  console.log(`${s.links} links (${s.unresolvedLinks} to notes that don't exist, ${s.attachmentLinks} to attachments), ${s.chunks} chunks, ${s.embedded} embedded`);
  for (const e of s.frontMatterErrors) console.warn(`warning: bad front matter in ${e.path}: ${e.error}`);
  printImportReport(s);
}

/** Lists every file a step failed on, so nothing goes missing silently. */
function printImportReport(s: IngestStats) {
  if (s.errors.length === 0) return;
  const files = new Set(s.errors.map((e) => e.path)).size;
  console.error(`\nimport report: ${files} file${files === 1 ? "" : "s"} had problems`);
  for (const e of s.errors) console.error(`  ${e.path} (${e.step}): ${e.reason}`);
  if (s.failed) console.error(`${s.failed} not imported; a previous version, if there was one, was kept.`);
  if (s.unembedded) console.error(`${s.unembedded} passages have no embedding yet; the next run retries them.`);
  process.exitCode = 1;
}

main()
  .catch((err) => {
    console.error(err);
    process.exitCode = 1;
  })
  .finally(() => closePools());
