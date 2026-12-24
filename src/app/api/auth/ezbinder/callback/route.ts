import { NextResponse } from "next/server";
import { currentUser } from "@/lib/auth";
import { checkTools } from "@/lib/ezconnector/client";
import { finishSignIn, SignInError } from "@/lib/ezconnector/oauth";
import { requestBase } from "@/lib/request-base";

export const dynamic = "force-dynamic";

// EZ Binder sends the browser back here. Stores the sign-in, then compares EZ Binder's tools with the
// contract. The result shows in Settings. Nothing from the address is logged.
export async function GET(req: Request) {
  const base = requestBase(req);
  if (!currentUser()) return NextResponse.redirect(new URL("/signin", base));
  try {
    await finishSignIn(new URL(req.url).searchParams);
    await checkTools().catch(() => undefined); // tried again by the daily check
  } catch (e) {
    if (!(e instanceof SignInError)) throw e;
  }
  return NextResponse.redirect(new URL("/settings#assistant", base));
}
