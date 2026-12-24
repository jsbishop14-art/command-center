// The address the browser used to reach the app, so a sign-in returns to the same place and keeps its
// session. Taken from the Host header, because Next may rewrite req.url to localhost.
export function requestBase(req: Request): string {
  const host = req.headers.get("host");
  const proto = req.headers.get("x-forwarded-proto") || "http";
  return host ? new URL(`${proto}://${host}`).origin : new URL(req.url).origin;
}
