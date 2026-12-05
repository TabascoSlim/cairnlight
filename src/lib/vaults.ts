// The vaults Cairnlight knows about. Each has its own Postgres database on the
// same server, so notes, links, passages and searches can never mix between
// vaults, and loading one never touches another.
import type { AnswerStyle } from "./answer/prompt";
import { speechByline } from "./speeches/speakers";

export interface Vault {
  id: string;
  label: string;
  /** Folder of Markdown notes, relative to the project root. */
  folder: string;
  /** Database name on the Postgres server in DATABASE_URL. */
  database: string;
  /** Eval question set for this vault, relative to the project root. */
  questions: string;
  /** Where this vault's eval runs are saved, relative to the project root. */
  runsDir: string;
  /**
   * Starter questions on the Ask page. The last one is deliberately not
   * answered by the notes, to show the app saying "I don't know".
   */
  examples: readonly string[];
  /**
   * Extra answer rules for this vault only. Vaults without them get exactly the
   * shared prompt, so their eval scores don't move.
   */
  answerStyle?: AnswerStyle;
  /** Front matter fields whose values also count as tags, for the tag filter and search. */
  tagFields?: readonly string[];
}

export const VAULTS: readonly Vault[] = [
  {
    id: "sherlock",
    label: "Sherlock Holmes",
    folder: "sample-vault",
    database: "cairnlight",
    questions: "evals/questions.json",
    runsDir: "evals/runs",
    examples: [
      "How did Grimesby Roylott die?",
      "Who did Irene Adler marry, and who was the witness?",
      "Why did the Red-Headed League pay Jabez Wilson?",
      "What is Sherlock Holmes's favourite food?",
    ],
  },
  {
    id: "lab-docs",
    label: "Lab docs",
    folder: "lab-docs",
    database: "cairnlight_lab_docs",
    questions: "evals/lab-docs/questions.json",
    runsDir: "evals/runs/lab-docs",
    examples: [
      "What is the default salt fog test duration?",
      "How often is the xenon arc chamber calibrated?",
      "What should I wear when changing a xenon lamp?",
      "How much does a salt fog test cost?",
    ],
  },
  {
    id: "speech-library",
    label: "Speech library",
    folder: "speech-library",
    database: "cairnlight_speech_library",
    questions: "evals/speech-library/questions.json",
    runsDir: "evals/runs/speech-library",
    examples: [
      "What has been said about the space program?",
      "What did presidents promise after a hurricane?",
      "What did Eisenhower warn about in his farewell address?",
      "What did any president say about artificial intelligence?",
    ],
    tagFields: ["topics", "event_type", "audience", "tone"],
    answerStyle: {
      byline: speechByline,
      guidance:
        "These passages are from speeches. Each label says who gave the speech and when. " +
        "Write every sentence like this example, with the year, the speaker's last name and the passage number: " +
        "\"In 1998, Clinton said the station would bring nations together [3].\" " +
        "Every sentence needs its [n]. Never write \"it has been said\".",
    },
  },
];

export const DEFAULT_VAULT = VAULTS[0];

/** The vault with this id, or the default one for anything unknown (a stale cookie, a typo). */
export function vaultById(id: string | null | undefined): Vault {
  return VAULTS.find((v) => v.id === id) ?? DEFAULT_VAULT;
}

export function isVaultId(id: string | null | undefined): boolean {
  return VAULTS.some((v) => v.id === id);
}

export const BASE_DATABASE_URL = "postgres://cairnlight:cairnlight@localhost:5433/cairnlight";

/**
 * The connection string for a vault's database. The default vault uses
 * DATABASE_URL exactly as given; the others use the same server and
 * credentials with their own database name.
 */
export function databaseUrl(vault: Vault, base = process.env.DATABASE_URL ?? BASE_DATABASE_URL): string {
  if (vault.id === DEFAULT_VAULT.id) return base;
  const url = new URL(base);
  url.pathname = `/${vault.database}`;
  return url.toString();
}
