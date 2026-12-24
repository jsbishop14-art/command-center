import { NextResponse } from "next/server";
import { currentUser } from "@/lib/auth";
import { stubApprove } from "@/lib/ezconnector/stub";
import { isInstalled } from "@/lib/installed";
import { requestBase } from "@/lib/request-base";

export const dynamic = "force-dynamic";

// Stands in for EZ Binder's sign-in page in tests and build sessions. Absent from the installed copy.
export async function GET(req: Request) {
  const base = requestBase(req);
  if (isInstalled()) return new NextResponse(null, { status: 404 });
  if (!currentUser()) return NextResponse.redirect(new URL("/signin", base));
  const back = new URL(stubApprove(new URL(req.url).searchParams.get("to") ?? ""));
  // Only ever back to this app.
  if (back.origin !== base) return new NextResponse(null, { status: 400 });
  return NextResponse.redirect(back);
}
