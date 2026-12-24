import { overrideCap } from "@/lib/claude/usage";
import { SettingError } from "@/lib/assistant/settings";
import { getNeedsItem, type NeedsItem } from "./store";

// What an item's own buttons do ({kind: "run"} actions in needs/store.ts). Later builds add theirs
// here. Each returns one plain sentence for the screen.

const HANDLERS: Record<string, (item: NeedsItem, by: string) => string> = {
  "claude-cap-override": () => {
    overrideCap();
    return "Claude runs again until Monday at 2:00 AM.";
  },
};

export function runNeedsAction(id: number, run: string, by: string): string {
  const item = getNeedsItem(id);
  if (!item || item.status !== "open") throw new SettingError("That item is already closed.");
  // Only a button this very item carries, never just any handler named by the browser.
  if (!item.actions.some((a) => a.kind === "run" && a.run === run) || !Object.hasOwn(HANDLERS, run)) {
    throw new SettingError("That button is not on this item.");
  }
  return HANDLERS[run](item, by);
}
