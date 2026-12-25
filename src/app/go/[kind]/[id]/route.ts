import { currentUser } from "@/lib/auth";
import { mayOpen, realAddress, toPlace } from "@/lib/links";
import { spamState } from "@/lib/sweep/spam";

export const dynamic = "force-dynamic";

// Opens the place a hand step is about (CC19 spec section 3). A web address opens at once. Messages and the
// Phone app are not web pages, so a small page with one big link opens them. Josh's messages, voicemail and
// mailbox answer "not found" to anybody else.

const HEADERS = { "Cache-Control": "private, no-store", "Referrer-Policy": "no-referrer", "X-Content-Type-Options": "nosniff" };
const notFound = () => new Response("Not found.", { status: 404, headers: HEADERS });
const escape = (s: string) => s.replace(/[&<>"']/g, (c) => `&#${c.charCodeAt(0)};`);

const page = (title: string, steps: string[], links: { href: string; label: string }[]) => `<!doctype html>
<html lang="en"><head><meta charset="utf-8"><meta name="viewport" content="width=device-width, initial-scale=1"><title>${escape(title)}</title>
<style>body{font:18px/1.5 -apple-system,system-ui,sans-serif;margin:0;padding:32px 20px;background:#F5F5F2;color:#1F2430}main{max-width:480px;margin:auto}h1{font-size:22px}a{display:block;margin:14px 0;padding:14px 18px;border-radius:10px;background:#1F2430;color:#fff;text-align:center;text-decoration:none}a+a{background:#fff;color:#1F2430;border:1px solid #C9CAC4}</style></head>
<body><main><h1>${escape(title)}</h1>${steps.map((s) => `<p>${escape(s)}</p>`).join("")}${links.map((l) => `<a href="${escape(l.href)}">${escape(l.label)}</a>`).join("")}</main></body></html>`;

export function GET(req: Request): Response {
  const user = currentUser();
  if (!user) return new Response(null, { status: 307, headers: { ...HEADERS, Location: "/signin" } });
  // From the address itself: the id is one encoded piece of it.
  const [, , kind, raw = ""] = new URL(req.url).pathname.split("/");
  let id: string;
  try {
    id = decodeURIComponent(raw);
  } catch {
    return notFound();
  }
  const place = toPlace(kind, id);
  if (!place || !mayOpen(place, user.role)) return notFound();
  const to = realAddress(place);
  if (to.startsWith("https://") || to.startsWith("/")) return new Response(null, { status: 307, headers: { ...HEADERS, Location: to } });
  const html =
    place.to === "voicemail"
      ? page("Voicemail", ["In the Phone app, open the voicemail. If it is spam, tap Report Spam."], [{ href: to, label: "Open voicemail in Phone" }, { href: `/api/voicemail/${place.id}`, label: "Play it here" }])
      : page("Open the conversation in Messages", place.to === "text" && spamState(place.id) && spamState(place.id) !== "wrong" ? ["Under the message, tap Report Spam, then Delete and Report Spam."] : [], [{ href: to, label: "Open in Messages" }]);
  return new Response(html, { headers: { ...HEADERS, "Content-Type": "text/html; charset=utf-8", "Content-Security-Policy": "default-src 'none'; style-src 'unsafe-inline'" } });
}
