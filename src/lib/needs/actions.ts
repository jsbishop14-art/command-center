import { overrideCap } from "@/lib/claude/usage";
import { draftReminder } from "@/lib/money/followups";
import { paymentOf, preparePayment, recordPayment, skipPayment, wasRecorded } from "@/lib/money/payments";
import { fileOverhead, filePersonal, pickJob, putBack } from "@/lib/receipts/enter";
import { receiptOfNeeds } from "@/lib/receipts/store";
import { SettingError } from "@/lib/assistant/settings";
import { finishNeedsYou, getNeedsItem, maySee, updateNeedsYou, type NeedsItem } from "./store";
import type { Role } from "@/lib/users";
import { dismissThread } from "@/lib/texts/store";
import { confirmTrip, refuseTrip, tripOfItem } from "@/lib/personal/trips";
import { itemOfNeeds, type SweepItem } from "@/lib/sweep/items";
import { SWEEP_SOURCE } from "@/lib/sweep/kinds";
import { reportSpam, revertItem } from "@/lib/sweep/land";
import { setAuto } from "@/lib/sweep/learn";
import { draftEmail, prepareIt, sendDraft } from "@/lib/sweep/replies";
import { notSpam, setAutoSpam } from "@/lib/sweep/spam";

// What an item's own buttons do ({kind: "run"} actions in needs/store.ts). Later builds add theirs
// here. Each returns one plain sentence for the screen. `draft` is the words as he left them on the item.

const sweepItem = (item: NeedsItem): SweepItem => {
  const i = item.source === SWEEP_SOURCE ? itemOfNeeds(item.id) : null;
  if (!i) throw new SettingError("That item is already closed.");
  return i;
};

const receipt = (item: NeedsItem): number => {
  const r = receiptOfNeeds(item.id);
  if (!r) throw new SettingError("That item is already closed.");
  return r.id;
};
async function overhead(item: NeedsItem, by: string, again: boolean): Promise<string> {
  const r = await fileOverhead(receipt(item), { again }, by);
  if (r.kind === "done") return r.said;
  // Looks already entered: only a second yes sends it.
  updateNeedsYou(item.id, { detail: r.why, actions: item.actions.map((a) => (a.kind === "run" && a.run === "receipt-overhead" ? { ...a, label: "Overhead, send it anyway", run: "receipt-overhead-again" } : a)) });
  throw new SettingError(`${r.why}. Nothing was sent.`);
}

const payment = (item: NeedsItem): number => {
  const p = paymentOf(sweepItem(item).id);
  if (!p) throw new SettingError("That payment is no longer here.");
  return p.id;
};

// `arg` is what follows a colon in the button's own name, as the app wrote it.
const HANDLERS: Record<string, (item: NeedsItem, by: string, draft: string | null, arg: string) => string | Promise<string>> = {
  "money-draft": (item, by) => draftReminder(item.id, by),
  "payment-prepare": (item, by) => preparePayment(payment(item), by),
  "payment-record": (item, by, draft) => recordPayment(payment(item), draft ?? "", by, new Date()),
  "payment-was": (item, by) => wasRecorded(payment(item), true, by),
  "payment-not": (item, by) => wasRecorded(payment(item), false, by),
  "payment-skip": (item, by) => skipPayment(payment(item), by),
  "receipt-job": (item, by, _draft, arg) => pickJob(receipt(item), arg, by),
  "receipt-overhead": (item, by) => overhead(item, by, false),
  "receipt-overhead-again": (item, by) => overhead(item, by, true),
  "receipt-personal": (item, by) => filePersonal(receipt(item), by),
  "receipt-back": (item, by) => putBack(receipt(item), by),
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
  "sweep-spam": async (item, by) => `Marked spam. ${(await reportSpam(sweepItem(item), by, new Date())).said}`,
  "sweep-not-spam": (item, by) => {
    notSpam(sweepItem(item).data.key, by, new Date());
    finishNeedsYou(item.id, by);
    return "Back on the Texts screen within a minute.";
  },
  "trip-mine": (item) => confirmTrip(tripOfItem(item)),
  "trip-not-mine": (item) => refuseTrip(tripOfItem(item)),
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
  const [name, arg = ""] = run.split(/:(.*)/s);
  const button = item.actions.find((a) => a.kind === "run" && a.run === run);
  if (!button || !Object.hasOwn(HANDLERS, name)) throw new SettingError("That button is not on this item.");
  if (button.josh && by !== "josh") throw new SettingError("Only Josh can do that.");
  return HANDLERS[name](item, by, draft, arg);
}
