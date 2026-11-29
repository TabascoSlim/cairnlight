// Loads a vault folder into Postgres. Run with `npm run ingest`
// (uses VAULT_PATH, default ./sample-vault), `npm run ingest -- /path/to/vault`,
// and add --force to re-parse every note even if its file hasn't changed.
import path from "node:path";
import { pool } from "../src/lib/db";
import { ingestVault } from "../src/lib/vault/ingest";

const args = process.argv.slice(2);
const force = args.includes("--force");
const folder = args.find((a) => !a.startsWith("--"));
const root = path.resolve(folder ?? process.env.VAULT_PATH ?? "sample-vault");

ingestVault(pool, root, { force })
  .then((s) => {
    console.log(`found ${s.found} notes in ${root}`);
    console.log(`added ${s.added}, updated ${s.updated}, unchanged ${s.unchanged}, removed ${s.removed}`);
    console.log(`${s.links} links (${s.unresolvedLinks} to notes that don't exist, ${s.attachmentLinks} to attachments), ${s.chunks} chunks, ${s.embedded} embedded`);
    for (const e of s.frontMatterErrors) console.warn(`warning: bad front matter in ${e.path}: ${e.error}`);
  })
  .catch((err) => {
    console.error(err);
    process.exitCode = 1;
  })
  .finally(() => pool.end());
