import { overrideCap } from "@/lib/claude/usage";
import { SettingError } from "@/lib/assistant/settings";
import { finishNeedsYou, getNeedsItem, maySee, type NeedsItem } from "./store";
import type { Role } from "@/lib/users";
import { dismissThread } from "@/lib/texts/store";
import { reportSpam } from "@/lib/sweep/commands";
import { itemOfNeeds, type SweepItem } from "@/lib/sweep/items";
import { SWEEP_SOURCE } from "@/lib/sweep/kinds";
import { revertItem } from "@/lib/sweep/land";
import { setAuto } from "@/lib/sweep/learn";
import { draftEmail, prepareIt, sendDraft } from "@/lib/sweep/replies";
import { notSpam, ON_IPHONE, setAutoSpam } from "@/lib/sweep/spam";

// What an item's own buttons do ({kind: "run"} actions in needs/store.ts). Later builds add theirs
// here. Each returns one plain sentence for the screen. `draft` is the words as he left them on the item.

const sweepItem = (item: NeedsItem): SweepItem => {
  const i = item.source === SWEEP_SOURCE ? itemOfNeeds(item.id) : null;
  if (!i) throw new SettingError("That item is already closed.");
  return i;
};

const HANDLERS: Record<string, (item: NeedsItem, by: string, draft: string | null) => string | Promise<string>> = {
  "claude-cap-override": () => {
    overrideCap();
    return "Claude runs again until Monday at 2:00 AM.";
  },
  // An urgent text: its ref is the thread key and the message that started the wait.
  "texts-no-reply": (item) => {
    dismissThread(item.sourceRef.slice(0, item.sourceRef.lastIndexOf("#")));
    return "Marked no reply needed.";
  },
  "sweep-send": async (item, by, draft) => {
    const r = await sendDraft(sweepItem(item).id, draft, by);
    if (r.kind === "sent") return "Sent.";
    throw new SettingError(r.kind === "held" ? `Held: ${r.why}. Press Send reply again if it still fits.` : `Not sent: ${r.why}.`);
  },
  "sweep-draft": (item) => draftEmail(sweepItem(item).id),
  "sweep-prepare": (item) => prepareIt(sweepItem(item).id),
  "sweep-revert": (item, by) => revertItem(sweepItem(item), by),
  "sweep-spam": (item, by) => {
    reportSpam(sweepItem(item), by, new Date());
    return `Marked spam. ${ON_IPHONE}`;
  },
  "sweep-not-spam": (item, by) => {
    notSpam(sweepItem(item).data.key, by, new Date());
    finishNeedsYou(item.id, by);
    return "Back on the Texts screen within a minute.";
  },
  "sweep-auto-on": (item, by) => {
    setAuto(item.sourceRef, true, by);
    finishNeedsYou(item.id, by);
    return "On. Settings turns it off again.";
  },
  "sweep-auto-spam": (item, by) => {
    setAutoSpam(true, by);
    finishNeedsYou(item.id, by);
    return "On. Settings turns it off again.";
  },
};

export function runNeedsAction(id: number, run: string, by: Role, draft: string | null = null): string | Promise<string> {
  const item = getNeedsItem(id);
  if (!item || !maySee(item, by) || item.status !== "open") throw new SettingError("That item is already closed.");
  // Only a button this very item carries, never just any handler named by the browser.
  if (!item.actions.some((a) => a.kind === "run" && a.run === run) || !Object.hasOwn(HANDLERS, run)) {
    throw new SettingError("That button is not on this item.");
  }
  return HANDLERS[run](item, by, draft);
}
