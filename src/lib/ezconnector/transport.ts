import { isInstalled } from "@/lib/installed";
import { stubFetch } from "./stub";

// Every request to EZ Binder's connector goes through here. Only the installed copy reaches the real
// one; tests and build sessions get the stand-in, which answers the same requests from memory, so
// the same code runs in both.

export const EZB_MCP_URL = "https://ezcontractorbinder.com/api/mcp";

export type HttpFetch = (url: string, init?: RequestInit) => Promise<Response>;

let testFetch: HttpFetch | null = null;
export function setFetchForTest(f: HttpFetch | null): void {
  testFetch = f;
}

export async function ezFetch(url: string, init: RequestInit = {}): Promise<Response> {
  // Tokens travel in these requests, so nothing goes out unencrypted, and a redirect is never
  // followed: it could carry them somewhere else.
  if (!url.startsWith("https://")) throw new Error("EZ Binder requests must use https");
  const opts: RequestInit = { ...init, redirect: "error", cache: "no-store", signal: AbortSignal.timeout(30_000) };
  if (testFetch) return testFetch(url, opts);
  return isInstalled() ? fetch(url, opts) : stubFetch(url, opts);
}
