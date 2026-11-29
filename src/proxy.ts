import { NextResponse, type NextRequest } from "next/server";
import { checkRequest } from "@/lib/request-guard";

// Runs before every request; see request-guard.ts for why.
export function proxy(request: NextRequest) {
  const result = checkRequest({
    method: request.method,
    host: request.headers.get("host"),
    secFetchSite: request.headers.get("sec-fetch-site"),
    allowedHosts: process.env.ALLOWED_HOSTS,
  });
  if (result.ok) return NextResponse.next();
  return new NextResponse(result.reason, { status: result.status, headers: { "content-type": "text/plain" } });
}
