import type { SearchMode } from "./search";

const MODES: SearchMode[] = ["hybrid", "keyword", "semantic"];

/** Reads search options from URL params, ignoring anything invalid. */
export function readSearchParams(get: (key: string) => string | null | undefined) {
  const q = (get("q") ?? "").slice(0, 500);
  const modeParam = get("mode");
  const mode: SearchMode = MODES.includes(modeParam as SearchMode) ? (modeParam as SearchMode) : "hybrid";
  const tag = (get("tag") ?? "").trim().slice(0, 100);
  const limitParam = Number(get("limit"));
  const limit = Number.isInteger(limitParam) && limitParam > 0 ? Math.min(limitParam, 50) : 10;
  return { q, mode, tag, limit };
}
