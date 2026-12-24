import { featureOn } from "@/lib/assistant/features";
import { SettingError } from "@/lib/assistant/settings";
import { checkPermissions, ScriptError } from "./script";
import { describeCheck, saveCheck } from "./settings";

// The Check button in Settings. It looks only at what is switched on, so with the switches off neither
// database is opened, and it sends nothing.
export async function runCheck(): Promise<string> {
  const look: ("messages" | "calls")[] = [...(featureOn("texts") ? (["messages"] as const) : []), ...(featureOn("missed_calls") ? (["calls"] as const) : [])];
  const sending = featureOn("send_replies") || featureOn("urgent_texts");
  if (look.length === 0 && !sending) throw new SettingError("Turn on Texts, Missed calls or Send approved replies first.");
  try {
    const list = describeCheck(await checkPermissions(look, sending), process.execPath);
    saveCheck(list);
    const left = list.filter((p) => !p.ready).length;
    return left ? `${left} to fix, listed below.` : "Everything is ready.";
  } catch (e) {
    if (!(e instanceof ScriptError)) throw e;
    throw new SettingError(e.kind === "not_installed" ? "This is not the installed copy, so there is nothing to check." : "The check could not run. Try again in a minute.");
  }
}
