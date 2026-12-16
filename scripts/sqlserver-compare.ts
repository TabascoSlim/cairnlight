// Meaning search on both backends, side by side, for one question.
//   npm run sqlserver:compare -- --vault=lab-docs "How is color measured?"
//
// The question is embedded once, here, and the same vector goes to Postgres
// (pgvector, HNSW index: approximate) and to the C# search service on SQL Server
// (VECTOR_DISTANCE: exact). Start the service first: npm run sqlserver:api
import { closePools, poolFor } from "../src/lib/db";
import { embedQuery, toVectorLiteral } from "../src/lib/search/embed";
import { vaultFromArgs } from "./vault-arg";

const TOP = 10;
const API = process.env.SEARCH_API_URL ?? "http://127.0.0.1:5288";

interface Hit {
  chunkId: number;
  title: string;
  headingPath: string[];
  distance: number;
}

async function main() {
  const args = process.argv.slice(2);
  const vault = vaultFromArgs(args);
  const question = args.filter((a) => !a.startsWith("--")).join(" ").trim();
  if (!question) throw new Error('Usage: npm run sqlserver:compare -- [--vault=lab-docs] "your question"');

  const vector = await embedQuery(question);

  const pgStart = performance.now();
  const { rows } = await poolFor(vault).query<{ chunkId: number; title: string; headingPath: string[]; distance: number }>(
    `SELECT c.id AS "chunkId", n.title, c.heading_path AS "headingPath", c.embedding <=> $1::vector AS distance
       FROM chunks c JOIN notes n ON n.id = c.note_id
      WHERE c.embedding IS NOT NULL
      ORDER BY distance, c.id
      LIMIT ${TOP}`,
    [toVectorLiteral(vector)],
  );
  const pgMs = performance.now() - pgStart;

  const res = await fetch(`${API}/search`, {
    method: "POST",
    headers: { "content-type": "application/json" },
    body: JSON.stringify({ vault: vault.id, vector, limit: TOP }),
  }).catch(() => {
    throw new Error(`The SQL Server search service isn't answering at ${API}. Start it with: npm run sqlserver:api`);
  });
  if (!res.ok) throw new Error(`Search service: ${res.status} ${await res.text()}`);
  const sql = (await res.json()) as { tookMs: number; results: Hit[] };

  console.log(`\n${vault.label}: "${question}"\n`);
  const label = (h?: Hit) => (h ? `${h.title}${h.headingPath.length > 1 ? " › " + h.headingPath.at(-1) : ""}` : "");
  const width = 46;
  console.log(`  #  ${"Postgres (pgvector)".padEnd(width)} dist    ${"SQL Server (C# API)".padEnd(width)} dist`);
  for (let i = 0; i < TOP; i++) {
    const p = rows[i];
    const s = sql.results[i];
    const same = p && s && p.chunkId === s.chunkId ? " " : "≠";
    console.log(
      `${same}${String(i + 1).padStart(2)}  ${label(p).slice(0, width).padEnd(width)} ${p ? p.distance.toFixed(4) : "      "}  ` +
        `${label(s).slice(0, width).padEnd(width)} ${s ? s.distance.toFixed(4) : ""}`,
    );
  }
  const pgIds = new Set(rows.map((r) => r.chunkId));
  const overlap = sql.results.filter((h) => pgIds.has(h.chunkId)).length;
  const sameOrder = rows.every((r, i) => sql.results[i]?.chunkId === r.chunkId);
  console.log(
    `\n${sameOrder ? "Same passages in the same order." : `${overlap}/${TOP} passages in both lists; ≠ marks a different passage at that rank.`}` +
      `\nTime: Postgres ${pgMs.toFixed(0)} ms, SQL Server ${sql.tookMs.toFixed(0)} ms (query only, embedding excluded).\n`,
  );
}

main()
  .catch((err) => {
    console.error(err instanceof Error ? err.message : err);
    process.exitCode = 1;
  })
  .finally(() => closePools());
