// The speech library's speakers, and a plain-English byline for a speech file name.
// Kept free of other imports: the vault list (and so this file) is loaded in the browser too.

/** File-name speaker part → full name, as in docs/SPEECH_RULES.md. */
export const SPEAKERS: Record<string, string> = {
  truman: "Harry S. Truman",
  eisenhower: "Dwight D. Eisenhower",
  kennedy: "John F. Kennedy",
  johnson: "Lyndon B. Johnson",
  nixon: "Richard Nixon",
  ford: "Gerald R. Ford",
  carter: "Jimmy Carter",
  "ghw-bush": "George H. W. Bush",
  clinton: "William J. Clinton",
  "gw-bush": "George W. Bush",
  obama: "Barack Obama",
};

/** A known speaker slug. Not `slug in SPEAKERS`, which also accepts "constructor" and other built-in names. */
export function isSpeaker(slug: unknown): slug is string {
  return typeof slug === "string" && Object.hasOwn(SPEAKERS, slug);
}

const MONTHS = ["January", "February", "March", "April", "May", "June", "July", "August", "September", "October", "November", "December"];

/**
 * "1961-01-17_eisenhower_farewell-address" → "Dwight D. Eisenhower, January 17, 1961".
 * Undefined for anything that isn't a speech file name.
 */
export function speechByline(title: string): string | undefined {
  const m = title.match(/^(\d{4})-(\d{2})-(\d{2})_([a-z-]+?)_/);
  if (!m) return undefined;
  const [, year, month, day, slug] = m;
  const monthName = MONTHS[Number(month) - 1];
  if (!isSpeaker(slug) || !monthName) return undefined;
  const speaker = SPEAKERS[slug];
  return `${speaker}, ${monthName} ${Number(day)}, ${year}`;
}
