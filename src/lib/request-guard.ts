// Decides whether a request may reach the app. Cairnlight serves private notes
// with no login, so by default it only answers requests meant for this machine.
//
// - Host check: the Host header must be localhost, 127.0.0.1 or [::1] (any
//   port), or a host listed in ALLOWED_HOSTS. This blocks DNS rebinding, where a
//   web page you visit points its own domain at 127.0.0.1 to read your notes.
// - Cross-site writes: browsers mark requests from other sites with
//   Sec-Fetch-Site: cross-site. Those are refused for anything but GET/HEAD, so
//   another site can't make the app run (and pay for) model calls.

export interface GuardInput {
  method: string;
  host: string | null;
  secFetchSite: string | null;
  /** Comma-separated extra host names, e.g. "notes.example.com". */
  allowedHosts?: string;
}

export type GuardResult = { ok: true } | { ok: false; status: 403 | 421; reason: string };

const LOCAL_HOSTS = new Set(["localhost", "127.0.0.1", "[::1]"]);

/** "localhost:3000" → "localhost", "[::1]:3000" → "[::1]", lower-cased. */
export function hostName(host: string): string {
  const h = host.trim().toLowerCase();
  if (h.startsWith("[")) return h.slice(0, h.indexOf("]") + 1);
  const colon = h.indexOf(":");
  return colon === -1 ? h : h.slice(0, colon);
}

export function checkRequest({ method, host, secFetchSite, allowedHosts = "" }: GuardInput): GuardResult {
  const allowed = new Set([
    ...LOCAL_HOSTS,
    ...allowedHosts.split(",").map((h) => h.trim().toLowerCase()).filter(Boolean),
  ]);
  if (!host || !allowed.has(hostName(host))) {
    return { ok: false, status: 421, reason: "Unknown host. Add it to ALLOWED_HOSTS to serve it." };
  }
  const safe = method === "GET" || method === "HEAD" || method === "OPTIONS";
  if (!safe && secFetchSite === "cross-site") {
    return { ok: false, status: 403, reason: "Cross-site requests can't change anything here." };
  }
  return { ok: true };
}
