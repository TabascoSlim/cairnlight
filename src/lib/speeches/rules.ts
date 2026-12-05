// The speech library's naming and tagging rules, as code. docs/SPEECH_RULES.md is the
// human version; rules.test.ts fails if the two lists drift apart.
import { parse as parseYaml } from "yaml";
import { SPEAKERS, isSpeaker } from "./speakers";

export { SPEAKERS };

export const EVENT_TYPES = [
  "inaugural",
  "state-of-the-union",
  "joint-session",
  "address-to-the-nation",
  "farewell",
  "commencement",
  "memorial",
  "acceptance",
  "remarks",
] as const;

export const AUDIENCES = [
  "nation",
  "congress",
  "graduates",
  "university",
  "space-workforce",
  "astronauts",
  "mourners",
  "party-delegates",
  "international",
  "invited-guests",
] as const;

export const TOPICS = [
  "space",
  "science-technology",
  "economy",
  "health-care",
  "energy",
  "education",
  "civil-rights",
  "democracy",
  "national-unity",
  "foreign-policy",
  "war-and-peace",
  "terrorism",
  "disaster-recovery",
  "grief-and-healing",
  "faith",
  "leadership-transition",
] as const;

export const TONES = ["hopeful", "resolute", "urgent", "solemn", "consoling", "celebratory", "reflective"] as const;

export const TEXT_ORIGINS = ["born-digital", "scanned-ocr"] as const;

export const REQUIRED_FIELDS = [
  "title",
  "date",
  "speaker",
  "event_type",
  "audience",
  "topics",
  "tone",
  "source",
  "source_text",
  "text_origin",
  "retrieved",
] as const;

export const MAX_TOPICS = 3;
export const MIN_WORDS = 100;

export type Problem = { rule: string; message: string };

// date _ speaker _ short name. Underscores only separate the three parts; words inside a part use hyphens.
const FILE_NAME = /^(\d{4}-\d{2}-\d{2})_([a-z]+(?:-[a-z]+)*)_([a-z0-9]+(?:-[a-z0-9]+){0,5})\.md$/;
const STAGE_DIRECTION = /\[(Laughter|Applause|Cheers|Boos|At this point|The President)[^\]]*\]|^NOTE:/m;
const GOVINFO = "https://www.govinfo.gov/";

/** A real calendar date written YYYY-MM-DD. */
export function isIsoDate(value: unknown): boolean {
  if (typeof value !== "string" || !/^\d{4}-\d{2}-\d{2}$/.test(value)) return false;
  const d = new Date(`${value}T00:00:00Z`);
  return !Number.isNaN(d.getTime()) && d.toISOString().slice(0, 10) === value;
}

/** Splits a file name into date, speaker slug and short name; null if it doesn't fit the pattern. */
export function parseFileName(name: string): { date: string; speaker: string; slug: string } | null {
  const m = name.match(FILE_NAME);
  return m ? { date: m[1], speaker: m[2], slug: m[3] } : null;
}

function oneOf(rule: string, field: string, value: unknown, allowed: readonly string[]): Problem[] {
  if (typeof value === "string" && allowed.includes(value)) return [];
  return [{ rule, message: `${field} is "${String(value)}"; allowed: ${allowed.join(", ")}` }];
}

/** Every rule this speech file breaks; an empty list means it follows them all. */
export function checkSpeech(fileName: string, content: string): Problem[] {
  const problems: Problem[] = [];
  const name = parseFileName(fileName);
  if (!name) {
    problems.push({
      rule: "N1",
      message: "file name must look like YYYY-MM-DD_speaker_short-name.md (lowercase, hyphens, up to 6 words)",
    });
  } else {
    if (!isIsoDate(name.date)) problems.push({ rule: "N2", message: `${name.date} in the file name isn't a real date` });
    if (!isSpeaker(name.speaker)) {
      problems.push({ rule: "N3", message: `speaker "${name.speaker}" isn't in the list: ${Object.keys(SPEAKERS).join(", ")}` });
    }
  }

  const fm = content.match(/^---\n([\s\S]*?)\n---\n/);
  if (!fm) return [...problems, { rule: "F1", message: "file must start with front matter between --- lines" }];
  let data: Record<string, unknown>;
  try {
    const parsed: unknown = parseYaml(fm[1]);
    if (!parsed || typeof parsed !== "object" || Array.isArray(parsed)) throw new Error("not a list of fields");
    data = parsed as Record<string, unknown>;
  } catch (e) {
    return [...problems, { rule: "F1", message: `front matter isn't valid YAML: ${(e as Error).message.split("\n")[0]}` }];
  }

  for (const field of REQUIRED_FIELDS) {
    if (data[field] === undefined || data[field] === null || data[field] === "") {
      problems.push({ rule: "F2", message: `missing ${field}` });
    }
  }
  for (const field of Object.keys(data)) {
    if (!(REQUIRED_FIELDS as readonly string[]).includes(field)) problems.push({ rule: "F2", message: `unknown field ${field}` });
  }

  if (data.date !== undefined && !isIsoDate(data.date)) problems.push({ rule: "F3", message: `date "${String(data.date)}" must be YYYY-MM-DD` });
  if (name && data.date !== undefined && data.date !== name.date) {
    problems.push({ rule: "N2", message: `file name date ${name.date} doesn't match date ${String(data.date)}` });
  }
  if (name && isSpeaker(name.speaker) && data.speaker !== undefined && data.speaker !== SPEAKERS[name.speaker]) {
    problems.push({ rule: "N3", message: `speaker should be "${SPEAKERS[name.speaker]}" for "${name.speaker}", not "${String(data.speaker)}"` });
  }

  if (data.event_type !== undefined) problems.push(...oneOf("F4", "event_type", data.event_type, EVENT_TYPES));
  if (data.audience !== undefined) problems.push(...oneOf("F4", "audience", data.audience, AUDIENCES));
  if (data.tone !== undefined) problems.push(...oneOf("F4", "tone", data.tone, TONES));
  if (data.topics !== undefined) {
    const topics = data.topics;
    if (!Array.isArray(topics) || topics.length < 1 || topics.length > MAX_TOPICS) {
      problems.push({ rule: "F5", message: `topics must be a list of 1 to ${MAX_TOPICS}, like [space, economy]` });
    } else {
      for (const t of topics) {
        if (!(TOPICS as readonly string[]).includes(t)) problems.push({ rule: "F5", message: `topic "${String(t)}" isn't in the list` });
      }
      if (new Set(topics).size !== topics.length) problems.push({ rule: "F5", message: "topics repeat a value" });
    }
  }

  for (const field of ["source", "source_text"] as const) {
    const v = data[field];
    if (v !== undefined && (typeof v !== "string" || !v.startsWith(GOVINFO))) {
      problems.push({ rule: "F6", message: `${field} must be a ${GOVINFO} link` });
    }
  }
  if (data.text_origin !== undefined) problems.push(...oneOf("F6", "text_origin", data.text_origin, TEXT_ORIGINS));
  if (data.retrieved !== undefined && !isIsoDate(data.retrieved)) problems.push({ rule: "F6", message: "retrieved must be YYYY-MM-DD" });

  const body = content.slice(fm[0].length);
  const firstLine = body.split("\n").find((l) => l.trim() !== "") ?? "";
  if (typeof data.title === "string" && firstLine !== `# ${data.title}`) {
    problems.push({ rule: "B1", message: "the first line after the front matter must be \"# \" plus the title" });
  }
  const stage = body.match(STAGE_DIRECTION);
  if (stage) problems.push({ rule: "B2", message: `contains editor's text: "${stage[0]}"` });
  const gap = body.match(/\S*(--|—)\s+(--|—)\S*/);
  if (gap) problems.push({ rule: "B2", message: `"${gap[0]}" looks like a gap where a stage direction was removed` });
  const words = body.split(/\s+/).filter(Boolean).length;
  if (words < MIN_WORDS) problems.push({ rule: "B3", message: `only ${words} words; a transcript needs at least ${MIN_WORDS}` });

  return problems;
}
