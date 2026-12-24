import { NextResponse } from "next/server";
import { currentUser } from "@/lib/auth";
import { switchOn } from "@/lib/assistant/features";
import { isInstalled } from "@/lib/installed";
import { SignInError, startSignIn } from "@/lib/ezconnector/oauth";
import { requestBase } from "@/lib/request-base";

export const dynamic = "force-dynamic";

// Connect EZ Binder (EZ-BINDER-CONNECTOR.md): off to EZ Binder's own sign-in page. A plain link, like
// Google's Connect. If EZ Binder refuses, Settings says why.
export async function GET(req: Request) {
  const base = requestBase(req);
  const settings = new URL("/settings#assistant", base);
  const user = currentUser();
  if (!user) return NextResponse.redirect(new URL("/signin", base));
  if (!switchOn("ez_connector")) return NextResponse.redirect(settings);
  try {
    const url = await startSignIn(new URL("/api/auth/ezbinder/callback", base).toString(), user.username);
    if (isInstalled()) return NextResponse.redirect(url);
    const consent = new URL("/api/auth/ezbinder/stub-consent", base);
    consent.searchParams.set("to", url);
    return NextResponse.redirect(consent);
  } catch (e) {
    if (e instanceof SignInError) return NextResponse.redirect(settings); // the reason is on the panel
    throw e;
  }
}
