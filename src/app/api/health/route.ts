import { NextResponse } from "next/server";
import { currentUser } from "@/lib/auth";
import { listUsers } from "@/lib/users";
import { VERSION } from "@/lib/version";

export const dynamic = "force-dynamic";

// Asked on this Mac itself, not through the tunnel, which passes on the public name and marks what it carries.
const onThisMac = (h: Headers) => /^(localhost|127\.0\.0\.1|\[::1\])(:\d+)?$/.test(h.get("host") ?? "") && !["cf-ray", "cf-connecting-ip", "cdn-loop"].some((n) => h.has(n));

// "The app answers" (handoff 7.4 step 6), for the updater's smoke check, which runs on this Mac and needs the
// logins to try. A signed-in screen asks which version is running (CC21). Anyone else is refused.
export function GET(req: Request) {
  const here = onThisMac(req.headers);
  const headers = { "Cache-Control": "private, no-store" };
  if (!here && !currentUser()) return NextResponse.json({ ok: false, error: "Sign in first." }, { status: 401, headers });
  try {
    return NextResponse.json({ ok: true, version: VERSION, ...(here ? { users: listUsers().map((u) => u.username) } : {}) }, { headers });
  } catch (e) {
    return NextResponse.json({ ok: false, error: here && e instanceof Error ? e.message : "unavailable" }, { status: 500, headers });
  }
}
