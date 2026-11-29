import { describe, expect, it } from "vitest";
import { checkRequest, hostName } from "./request-guard";

const get = (host: string | null, extra: Partial<Parameters<typeof checkRequest>[0]> = {}) =>
  checkRequest({ method: "GET", host, secFetchSite: null, ...extra });

describe("hostName", () => {
  it("drops the port and lower-cases, including IPv6", () => {
    expect(hostName("LocalHost:3000")).toBe("localhost");
    expect(hostName("[::1]:3100")).toBe("[::1]");
    expect(hostName("127.0.0.1")).toBe("127.0.0.1");
  });
});

describe("checkRequest", () => {
  it("allows this machine on any port", () => {
    for (const host of ["localhost:3000", "127.0.0.1:3100", "[::1]:3000", "localhost"]) {
      expect(get(host)).toEqual({ ok: true });
    }
  });

  it("refuses other host names, which is what DNS rebinding sends", () => {
    expect(get("evil.example:3000")).toMatchObject({ ok: false, status: 421 });
    expect(get("192.168.1.20:3000")).toMatchObject({ ok: false, status: 421 });
    expect(get("localhost.evil.example")).toMatchObject({ ok: false, status: 421 });
    expect(get(null)).toMatchObject({ ok: false, status: 421 });
  });

  it("allows hosts listed in ALLOWED_HOSTS", () => {
    expect(get("notes.example.com", { allowedHosts: " notes.example.com, other.test" })).toEqual({ ok: true });
    expect(get("NOTES.example.com:443", { allowedHosts: "notes.example.com" })).toEqual({ ok: true });
  });

  it("refuses cross-site writes but not cross-site reads or same-origin writes", () => {
    const post = (secFetchSite: string | null) =>
      checkRequest({ method: "POST", host: "localhost:3000", secFetchSite });
    expect(post("cross-site")).toMatchObject({ ok: false, status: 403 });
    expect(post("same-origin")).toEqual({ ok: true });
    expect(post(null)).toEqual({ ok: true }); // curl, scripts, older browsers
    expect(get("localhost:3000", { secFetchSite: "cross-site" })).toEqual({ ok: true });
  });
});
