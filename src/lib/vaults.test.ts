import { Pool } from "pg";
import { describe, expect, it } from "vitest";
import { ADMIN_URL, postgresIsUp } from "@/test/db";
import { ensureDatabase } from "./migrate";
import { DEFAULT_VAULT, VAULTS, databaseUrl, isVaultId, vaultById } from "./vaults";
import { vaultFromArgs } from "../../scripts/vault-arg";

const up = await postgresIsUp();

describe("vaults", () => {
  it("each vault has its own database, folder, question set and runs folder", () => {
    for (const key of ["id", "database", "folder", "questions", "runsDir"] as const) {
      expect(new Set(VAULTS.map((v) => v[key])).size, key).toBe(VAULTS.length);
    }
  });

  it("each vault has its own starter questions for the Ask page", () => {
    const all = VAULTS.flatMap((v) => v.examples);
    for (const v of VAULTS) expect(v.examples.length, v.id).toBeGreaterThan(0);
    expect(new Set(all).size).toBe(all.length);
  });

  it("keeps the shared answer prompt for the Sherlock and lab-docs vaults", () => {
    expect(vaultById("sherlock").answerStyle).toBeUndefined();
    expect(vaultById("lab-docs").answerStyle).toBeUndefined();
    expect(vaultById("sherlock").tagFields).toBeUndefined();
    expect(vaultById("lab-docs").tagFields).toBeUndefined();
    expect(vaultById("speech-library").answerStyle?.byline?.("1962-09-12_kennedy_rice")).toBe("John F. Kennedy, September 12, 1962");
  });

  it("falls back to the default vault for unknown ids", () => {
    expect(vaultById("lab-docs").id).toBe("lab-docs");
    expect(vaultById("nope")).toBe(DEFAULT_VAULT);
    expect(vaultById(undefined)).toBe(DEFAULT_VAULT);
    expect(isVaultId("../etc")).toBe(false);
  });

  it("uses DATABASE_URL as given for the default vault and swaps only the database name for others", () => {
    const base = "postgres://u:p@db.local:6000/custom?sslmode=disable";
    expect(databaseUrl(DEFAULT_VAULT, base)).toBe(base);
    expect(databaseUrl(vaultById("lab-docs"), base)).toBe("postgres://u:p@db.local:6000/cairnlight_lab_docs?sslmode=disable");
  });

  it("reads --vault, then CAIRNLIGHT_VAULT, and rejects unknown names", () => {
    expect(vaultFromArgs(["--vault=lab-docs"], {}).id).toBe("lab-docs");
    expect(vaultFromArgs([], { CAIRNLIGHT_VAULT: "lab-docs" }).id).toBe("lab-docs");
    expect(vaultFromArgs([], {}).id).toBe(DEFAULT_VAULT.id);
    expect(() => vaultFromArgs(["--vault=labdocs"], {})).toThrow(/Unknown vault "labdocs"/);
  });
});

describe.skipIf(!up)("ensureDatabase (Postgres)", () => {
  it("creates a missing database once, and refuses odd names", async () => {
    const name = `cairnlight_test_ensure_${process.pid}_${Date.now()}`;
    const url = new URL(ADMIN_URL);
    url.pathname = `/${name}`;
    try {
      expect(await ensureDatabase(url.toString())).toBe(true);
      expect(await ensureDatabase(url.toString())).toBe(false);
    } finally {
      const admin = new Pool({ connectionString: ADMIN_URL });
      await admin.query(`DROP DATABASE IF EXISTS "${name}" WITH (FORCE)`);
      await admin.end();
    }
    url.pathname = '/bad"; DROP DATABASE x; --';
    await expect(ensureDatabase(url.toString())).rejects.toThrow(/Unexpected database name/);
  });
});
