import { currentUser } from "@/lib/auth";
import { featureOn } from "@/lib/assistant/features";
import { readRecording, ScriptError } from "@/lib/texts/script";
import { mayUseTexts } from "@/lib/texts/view";
import { getVoicemail } from "@/lib/texts/voicemail";

export const dynamic = "force-dynamic";

const TYPE = { amr: "audio/amr", m4a: "audio/mp4", MOV: "video/quicktime" } as const;

// One voicemail's sound, for Josh only (CC19 spec section 2). It is read from the Mac each time and kept
// nowhere. Tokens never reach it.
export async function GET(_req: Request, { params }: { params: { id: string } }): Promise<Response> {
  const user = currentUser();
  if (!user) return new Response("Sign in first.", { status: 401 });
  const id = /^\d{1,12}$/.test(params.id) ? Number(params.id) : 0;
  if (!mayUseTexts(user.role) || !featureOn("voicemail") || !getVoicemail(id)) return new Response("Not found.", { status: 404 });
  try {
    const r = await readRecording(id);
    return new Response(new Uint8Array(Buffer.from(r.data, "base64")), {
      headers: { "Content-Type": TYPE[r.type], "Content-Disposition": "inline", "X-Content-Type-Options": "nosniff", "Cache-Control": "private, no-store" },
    });
  } catch (e) {
    if (!(e instanceof ScriptError)) throw e;
    return new Response("That recording is not on this Mac. Play it in the Phone app.", { status: 404 });
  }
}
