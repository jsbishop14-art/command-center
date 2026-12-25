import { featureOn, switchOn } from "@/lib/assistant/features";
import { SettingError } from "@/lib/assistant/settings";
import { getDb } from "@/lib/db";
import { ActionError, moveCard, readCard, updateCard } from "@/lib/kanban/actions-layer";
import { nowEastern } from "@/lib/kanban/time";
import type { Board } from "@/lib/boards";
import { addNeedsYou, closeOwnItem, lastFrom, removeNeedsYou } from "@/lib/needs/store";
import type { Role } from "@/lib/users";
import { closeHand, getHand, logHand, openHand, openHands, type HandKind, type HandOver } from "./hand-log";
import { listDoneSince, listName } from "./lists";
import { assignReminder, getReminder } from "./reminders";

// Hand to Christine, and back the other way (CC18 spec section 1). A reminder changes who does it and whose
// board it is on. A list or a card becomes an item on the other person's Needs you list, and finishing
// the item, the card or everything on the list closes it. Either way the giver sees how it ended on Home.

export const HAND = "hand";
export const NAME: Record<Role, string> = { josh: "Josh", christine: "Christine" };
export const other = (r: Role): Role => (r === "josh" ? "christine" : "josh");
export const handOn = (): boolean => featureOn("hand_over") && switchOn("needs_you");

// The giver's own board becomes the other person's. The Bishops board is both of theirs, so it stays.
const swap = (boards: Board[], from: Role, to: Role): Board[] => [...new Set([...boards.map((b) => (b === from ? to : b)), ...(boards.includes(from) ? [] : [to])])];

function card(id: string) {
  try {
    return readCard(id);
  } catch (e) {
    if (e instanceof ActionError) throw new SettingError("That card is no longer here.");
    throw e;
  }
}

export function give(kind: HandKind, ref: string, giver: Role, now: Date = new Date()): HandOver {
  if (!handOn()) throw new SettingError("Turn on Hand to the other person and the Needs you list in Settings first.");
  const taker = other(giver);
  if (openHand(kind, ref)) throw new SettingError("That was already given.");
  if (kind === "reminder") {
    const r = getReminder(Number(ref));
    if (!r) throw new SettingError("That reminder is no longer here.");
    if (r.who === taker) throw new SettingError(`That is already ${NAME[taker]}'s.`);
    const h = logHand({ kind, ref, title: r.title, giver, taker }, now);
    assignReminder(r.id, taker, r.board === giver ? taker : r.board, now);
    return h;
  }
  const c = kind === "card" ? card(ref) : null;
  if (c && (c.stage === "done" || c.stage === "discarded")) throw new SettingError("That card is already closed.");
  const title = c ? c.title : listName(Number(ref));
  if (c) updateCard(giver, c.id, { boards: swap(c.boards, giver, taker) }, { at: nowEastern(now) });
  const h = logHand({ kind, ref, title, giver, taker }, now);
  addNeedsYou({
    source: HAND, sourceLabel: "Handed over", ref: String(h.id), board: taker, title: `From ${NAME[giver]}: ${title}`,
    detail: c ? "Done also moves the card to Done." : "Closes by itself when everything on the list is checked.",
    actions: [{ kind: "link", label: c ? "Open the card" : "Open the list", href: c ? `/kanban?card=${encodeURIComponent(c.id)}` : `/lists?l=${ref}` }], at: nowEastern(now),
  });
  return h;
}

// Taken back by the giver, or given back by the other one.
export function takeBack(id: number, by: Role, now: Date = new Date()): void {
  const h = getHand(id);
  if (!h || h.closedAt) throw new SettingError("That is already closed.");
  if (h.kind === "reminder") {
    const r = getReminder(Number(h.ref));
    if (r) assignReminder(r.id, h.giver, r.board === h.taker ? h.giver : r.board, now);
  } else {
    if (h.kind === "card") {
      const c = card(h.ref);
      updateCard(by, c.id, { boards: swap(c.boards, h.taker, h.giver) }, { at: nowEastern(now) });
    }
    removeNeedsYou(HAND, String(h.id));
  }
  closeHand(h.kind, h.ref, "back", now);
}

// Whether each list or card given has been finished, from its item, the card itself or the list itself.
// Runs right after a press that could finish one, and with the timer.
export function settleHands(now: Date = new Date(), by?: Role): void {
  for (const h of openHands()) {
    if (h.kind === "reminder") continue; // closed when the reminder is (reminders.ts)
    const item = lastFrom(HAND, String(h.id));
    getDb().transaction(() => {
      if (item && item.status !== "open") {
        if (h.kind === "card" && item.status === "finished") finishCard(h.ref, by ?? h.taker, now);
        closeHand(h.kind, h.ref, item.status === "finished" ? "done" : "skipped", now);
        return;
      }
      const end = h.kind === "card" ? cardEnd(h.ref) : listDoneSince(Number(h.ref), h.at) ? "done" : null;
      if (!end) return;
      if (item) closeOwnItem(item.id, end === "done" ? "finished" : "skipped", by ?? h.taker, nowEastern(now));
      closeHand(h.kind, h.ref, end, now);
    })();
  }
}

function cardEnd(id: string): "done" | "skipped" | null {
  try {
    const s = readCard(id).stage;
    return s === "done" ? "done" : s === "discarded" ? "skipped" : null;
  } catch (e) {
    if (e instanceof ActionError) return "skipped"; // the card is gone
    throw e;
  }
}
function finishCard(id: string, by: Role, now: Date): void {
  if (cardEnd(id) === null) moveCard(by, id, "done", undefined, { at: nowEastern(now) });
}

export const handsTick = (now: Date = new Date()): void => {
  if (featureOn("hand_over")) settleHands(now);
};
