import { NextResponse } from "next/server";
import { currentUser } from "@/lib/auth";
import { featureOn } from "@/lib/assistant/features";
import { SettingError } from "@/lib/assistant/settings";
import { settleHands } from "@/lib/personal/hand";
import { isOp } from "@/lib/personal/list-ops";
import { applyListOp, sharedLists } from "@/lib/personal/lists";

export const dynamic = "force-dynamic";

// The shared lists for the Lists screen and the touch screen (CC18). Both ask every few seconds, so a change
// shows for the other person within 5 seconds. Signed in only: no token reaches it. Local reads, no
// outside call. An answer always holds every list as it now stands.

const reply = (body: object, status = 200) => NextResponse.json(body, { status, headers: { "cache-control": "no-store" } });
const refuse = (): NextResponse | null => (!currentUser() ? reply({ error: "Sign in first." }, 401) : featureOn("shared_lists") ? null : reply({ error: "Shared lists are switched off in Settings." }, 404));

export function GET() {
  return refuse() ?? reply({ lists: sharedLists() });
}

export async function POST(req: Request) {
  const no = refuse();
  if (no) return no;
  // A form on some other page cannot send this type, so a press can only come from the app.
  if (!req.headers.get("content-type")?.startsWith("application/json")) return reply({ error: "Not known." }, 415);
  const op: unknown = await req.json().catch(() => null);
  if (!isOp(op)) return reply({ error: "Not known." }, 400);
  const user = currentUser()!;
  try {
    applyListOp(op, user.username);
    settleHands(new Date(), user.role); // everything checked: a list handed over is done
    return reply({ lists: sharedLists() });
  } catch (e) {
    // 422: this change will never be accepted, so the screen drops it instead of trying again.
    if (e instanceof SettingError) return reply({ error: e.message, lists: sharedLists() }, 422);
    throw e;
  }
}
