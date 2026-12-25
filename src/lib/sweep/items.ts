import { getDb } from "@/lib/db";
import { nowEastern } from "@/lib/kanban/time";
import { getNeedsItem, removeNeedsYou, settleNeedsYou, skipNeedsYou, type NeedsItem } from "@/lib/needs/store";
import type { Conversation } from "./collect";
import { SWEEP_SOURCE } from "./kinds";
import { saveExample } from "./learn";
import type { ItemData, ItemKind, Plan } from "./plan";

// The sweep's own record of what it found (CC15). Whether an item is still open is decided by its Needs
// you item alone, so approving, skipping or finishing it in one place closes it everywhere.

export type SweepItem = {
  id: number;
  ref: string;
  state: "review" | "landed" | "dropped";
  kind: ItemKind;
  channel: "text" | "email";
  thread: string;
  upto: string;
  title: string;
  detail: string;
  job: string | null;
  data: ItemData;
  draft: string | null;
  replyKind: string | null;
  number: number | null;
  numberedAt: string | null;
  needsId: number | null;
  outcome: string;
  summaryId: number | null;
  at: string;
};

type Row = Omit<SweepItem, "data" | "replyKind" | "numberedAt" | "needsId" | "summaryId"> & { data: string; reply_kind: string | null; numbered_at: string | null; needs_id: number | null; summary_id: number | null };
const toItem = ({ data, reply_kind, numbered_at, needs_id, summary_id, ...r }: Row): SweepItem => ({
  ...r,
  data: JSON.parse(data) as ItemData,
  replyKind: reply_kind,
  numberedAt: numbered_at,
  needsId: needs_id,
  summaryId: summary_id,
});

// `where` is always written here in the code, never made from outside text.
export function findItems(where: string, ...args: unknown[]): SweepItem[] {
  return (getDb().prepare(`SELECT * FROM sweep_items WHERE ${where} ORDER BY id`).all(...args) as Row[]).map(toItem);
}
export const getItem = (id: number): SweepItem | null => findItems("id = ?", id)[0] ?? null;
export const itemOfNeeds = (needsId: number): SweepItem | null => findItems("needs_id = ?", needsId)[0] ?? null;

// Saved before anything is done with it. The same message never makes the same item twice.
export function saveItem(c: Conversation, p: Plan, index: number, now: Date): SweepItem | null {
  const r = getDb()
    .prepare(
      `INSERT INTO sweep_items (ref, state, kind, channel, thread, upto, title, detail, job, data, draft, reply_kind, at)
       VALUES (@ref, 'review', @kind, @channel, @thread, @upto, @title, @detail, @job, @data, @draft, @replyKind, @at) ON CONFLICT(ref) DO NOTHING`,
    )
    .run({
      ref: `${c.channel}:${c.thread}#${c.upto}:${p.kind}:${index}`,
      kind: p.kind,
      channel: c.channel === "email" ? "email" : "text", // a voicemail is told apart by data.voicemail
      thread: c.thread,
      upto: c.upto,
      title: p.title,
      detail: p.detail,
      job: p.job,
      data: JSON.stringify(p.data),
      draft: p.draft,
      replyKind: p.replyKind,
      at: nowEastern(now),
    });
  return r.changes === 1 ? getItem(Number(r.lastInsertRowid)) : null;
}

export function updateItem(id: number, c: Partial<Pick<SweepItem, "state" | "upto" | "outcome" | "needsId" | "summaryId" | "draft" | "data">>): void {
  const cur = getItem(id)!;
  const n = { ...cur, ...c };
  getDb()
    .prepare("UPDATE sweep_items SET state = ?, upto = ?, outcome = ?, needs_id = ?, summary_id = ?, draft = ?, data = ? WHERE id = ?")
    .run(n.state, n.upto, n.outcome, n.needsId, n.summaryId, n.draft, JSON.stringify(n.data), id);
}

export const needsOf = (i: SweepItem): NeedsItem | null => (i.needsId === null ? null : getNeedsItem(i.needsId));
export const isOpen = (i: SweepItem): boolean => needsOf(i)?.status === "open";

// ---- Numbers ------------------------------------------------------------------------------------------------

const DAY = 86_400_000;
export const REUSE_DAYS = 7;

// The lowest number no open item has and no item that closed in the last 7 days had. "3" and "J3" are
// never both in use.
export function giveNumber(id: number, now: Date): number {
  const rows = getDb().prepare("SELECT i.number AS n, y.status, y.closed_at AS closed FROM sweep_items i JOIN needs_you y ON y.id = i.needs_id WHERE i.number IS NOT NULL").all() as { n: number; status: string; closed: string | null }[];
  const taken = new Set(rows.filter((r) => r.status === "open" || now.getTime() - new Date(r.closed ?? 0).getTime() < REUSE_DAYS * DAY).map((r) => r.n));
  let n = 1;
  while (taken.has(n)) n++;
  getDb().prepare("UPDATE sweep_items SET number = ?, numbered_at = ? WHERE id = ?").run(n, nowEastern(now), id);
  return n;
}

// The item that had this number at that moment: the newest one numbered before it.
export function itemByNumber(n: number, at: Date): SweepItem | null {
  return findItems("number = ?", n).filter((i) => i.numberedAt && new Date(i.numberedAt).getTime() <= at.getTime()).pop() ?? null;
}

// ---- Closing ------------------------------------------------------------------------------------------------

export function skipItem(item: SweepItem, by: string, now: Date = new Date()): boolean {
  if (item.needsId === null || !skipNeedsYou(item.needsId, by, nowEastern(now))) return false;
  if (item.draft) saveExample(item.replyKind, "skipped", item.draft, null, now);
  return true;
}

const REPLY_KINDS_OF_ITEM: ItemKind[] = ["question", "waiting", "lead", "unsure"];

// Older open items about the same thread that this one replaces, or that Josh has answered himself.
export function settleThread(thread: string, exceptId: number | null, now: Date): void {
  for (const i of findItems("thread = ? AND needs_id IS NOT NULL", thread)) {
    if (i.id !== exceptId && REPLY_KINDS_OF_ITEM.includes(i.kind)) settleNeedsYou(SWEEP_SOURCE, String(i.id), nowEastern(now));
  }
}

// He left someone out, or marked them personal or spam: what was found in their messages goes, words and
// all. A likely-spam item stays, because it is the question itself.
export function forgetHidden(isHidden: (key: string) => boolean): void {
  for (const i of findItems("kind != 'spam' AND state != 'dropped' AND thread NOT LIKE 'g:%'")) {
    if (!isHidden(i.data.key)) continue;
    // A payment EZ Binder has prepared stays until he records it or skips it, or it would be stuck there.
    const paid = i.kind === "payment" ? (getDb().prepare("SELECT state FROM payments WHERE item_id = ?").get(i.id) as { state: string } | undefined)?.state : undefined;
    if (paid && ["preparing", "prepared", "recording"].includes(paid)) continue;
    getDb().transaction(() => {
      getDb().prepare("DELETE FROM payments WHERE item_id = ? AND state = 'found'").run(i.id);
      updateItem(i.id, { state: "dropped", needsId: null, draft: null, outcome: "", data: { ...i.data, quote: "", name: "" } });
      getDb().prepare("UPDATE sweep_items SET title = '', detail = '' WHERE id = ?").run(i.id);
      removeNeedsYou(SWEEP_SOURCE, String(i.id));
    })();
  }
}

// ---- What the sweep changed ------------------------------------------------------------------------------------

export type Change = { id: number; itemId: number; kind: "calendar" | "card" | "reminder"; target: string; label: string; note: string; at: string; revertedAt: string | null };

export function addChange(itemId: number, kind: Change["kind"], target: string, label: string, note: string, now: Date): void {
  getDb().prepare("INSERT INTO sweep_changes (item_id, kind, target, label, note, at) VALUES (?, ?, ?, ?, ?, ?)").run(itemId, kind, target, label, note, nowEastern(now));
}
export function listChanges(where = "1", ...args: unknown[]): Change[] {
  return getDb().prepare(`SELECT id, item_id AS itemId, kind, target, label, note, at, reverted_at AS revertedAt FROM sweep_changes WHERE ${where} ORDER BY id DESC LIMIT 200`).all(...args) as Change[];
}

// Their words and the drafts go 30 days after an item is closed. The title and the result stay.
export function forgetWords(now: Date): void {
  for (const i of findItems("draft IS NOT NULL OR data LIKE '%\"quote\":\"_%'")) {
    const closed = needsOf(i)?.closedAt ?? (i.needsId === null && i.state !== "review" ? i.at : null);
    if (closed && now.getTime() - new Date(closed).getTime() >= 30 * DAY) updateItem(i.id, { draft: null, data: { ...i.data, quote: "" } });
  }
}
