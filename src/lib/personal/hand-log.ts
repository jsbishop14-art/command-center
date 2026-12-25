import { getDb } from "@/lib/db";
import { nowEastern } from "@/lib/kanban/time";
import type { Role } from "@/lib/users";

// The record of what one person gave the other (CC18): who gave it, and how it ended, so the giver sees when
// it is done. What giving does to the reminder, list or card itself is in hand.ts.

export type HandKind = "reminder" | "list" | "card";
export type HandOver = { id: number; kind: HandKind; ref: string; title: string; giver: Role; taker: Role; at: string; closedAt: string | null; result: "done" | "skipped" | "back" | null; seenAt: string | null };
type Row = { id: number; kind: HandKind; ref: string; title: string; giver: Role; taker: Role; at: string; closed_at: string | null; result: HandOver["result"]; seen_at: string | null };
const toHand = (r: Row): HandOver => ({ id: r.id, kind: r.kind, ref: r.ref, title: r.title, giver: r.giver, taker: r.taker, at: r.at, closedAt: r.closed_at, result: r.result, seenAt: r.seen_at });

export const getHand = (id: number): HandOver | null => {
  const r = getDb().prepare("SELECT * FROM hand_overs WHERE id = ?").get(id) as Row | undefined;
  return r ? toHand(r) : null;
};
export const openHand = (kind: HandKind, ref: string | number): HandOver | null => {
  const r = getDb().prepare("SELECT * FROM hand_overs WHERE kind = ? AND ref = ? AND closed_at IS NULL").get(kind, String(ref)) as Row | undefined;
  return r ? toHand(r) : null;
};
export const openHands = (kind?: HandKind): HandOver[] =>
  (getDb().prepare("SELECT * FROM hand_overs WHERE closed_at IS NULL ORDER BY id").all() as Row[]).map(toHand).filter((h) => !kind || h.kind === kind);

export function logHand(h: { kind: HandKind; ref: string | number; title: string; giver: Role; taker: Role }, now: Date = new Date()): HandOver {
  const r = getDb().prepare("INSERT INTO hand_overs (kind, ref, title, giver, taker, at) VALUES (?, ?, ?, ?, ?, ?)").run(h.kind, String(h.ref), h.title, h.giver, h.taker, nowEastern(now));
  return getHand(Number(r.lastInsertRowid))!;
}
export function closeHand(kind: HandKind, ref: string | number, result: NonNullable<HandOver["result"]>, now: Date = new Date()): boolean {
  return getDb().prepare("UPDATE hand_overs SET closed_at = ?, result = ? WHERE kind = ? AND ref = ? AND closed_at IS NULL").run(nowEastern(now), result, kind, String(ref)).changes > 0;
}

// What this person gave: still open, and finished ones they have not pressed OK on. Taking something back
// is the giver's own act, so that is not news to them.
export const givenBy = (giver: Role): HandOver[] =>
  (getDb().prepare("SELECT * FROM hand_overs WHERE giver = ? AND seen_at IS NULL AND COALESCE(result, '') != 'back' ORDER BY closed_at IS NULL, id").all(giver) as Row[]).map(toHand);
export function seenHand(id: number, giver: Role, now: Date = new Date()): boolean {
  return getDb().prepare("UPDATE hand_overs SET seen_at = ? WHERE id = ? AND giver = ? AND closed_at IS NOT NULL").run(nowEastern(now), id, giver).changes === 1;
}
