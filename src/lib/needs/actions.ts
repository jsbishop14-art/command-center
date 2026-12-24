import { overrideCap } from "@/lib/claude/usage";
import { SettingError } from "@/lib/assistant/settings";
import { getNeedsItem, maySee, type NeedsItem } from "./store";
import type { Role } from "@/lib/users";
import { dismissThread } from "@/lib/texts/store";

// What an item's own buttons do ({kind: "run"} actions in needs/store.ts). Later builds add theirs
// here. Each returns one plain sentence for the screen.

const HANDLERS: Record<string, (item: NeedsItem, by: string) => string> = {
  "claude-cap-override": () => {
    overrideCap();
    return "Claude runs again until Monday at 2:00 AM.";
  },
  // An urgent text: its ref is the thread key and the message that started the wait.
  "texts-no-reply": (item) => {
    dismissThread(item.sourceRef.slice(0, item.sourceRef.lastIndexOf("#")));
    return "Marked no reply needed.";
  },
};

export function runNeedsAction(id: number, run: string, by: Role): string {
  const item = getNeedsItem(id);
  if (!item || !maySee(item, by) || item.status !== "open") throw new SettingError("That item is already closed.");
  // Only a button this very item carries, never just any handler named by the browser.
  if (!item.actions.some((a) => a.kind === "run" && a.run === run) || !Object.hasOwn(HANDLERS, run)) {
    throw new SettingError("That button is not on this item.");
  }
  return HANDLERS[run](item, by);
}
