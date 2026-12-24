import { getDb } from "@/lib/db";
import { nowEastern } from "@/lib/kanban/time";
import { settleNeedsYou, removeNeedsYou } from "@/lib/needs/store";

// What is kept about texts: who, when, and who is waiting. Never the words (CC14 spec section 3).

export const URGENT_SOURCE = "urgent-text";
export const ADD_SOURCE = "add-contact";
export const waitRef = (key: string, row: number) => `${key}#${row}`;

export type ThreadKind = "work" | "unknown" | "group";
export type Thread = {
  key: string;
  kind: ThreadKind;
  guids: string[];
  title: string;
  people: string[];
  service: string;
  lastAt: string;
  lastMineAt: string | null;
  unread: number;
  wait: "you" | "them" | "none";
  waitSince: string | null;
  waitRow: number | null;
  reason: string;
  seenRow: number;
  dismissedRow: number | null;
};

type Row = {
  key: string;
  kind: ThreadKind;
  guids: string;
  title: string;
  people: string;
  service: string;
  last_at: string;
  last_mine_at: string | null;
  unread: number;
  wait: Thread["wait"];
  wait_since: string | null;
  wait_row: number | null;
  reason: string;
  seen_row: number;
  dismissed_row: number | null;
};

const toThread = (r: Row): Thread => ({
  key: r.key,
  kind: r.kind,
  guids: JSON.parse(r.guids) as string[],
  title: r.title,
  people: JSON.parse(r.people) as string[],
  service: r.service,
  lastAt: r.last_at,
  lastMineAt: r.last_mine_at,
  unread: r.unread,
  wait: r.wait,
  waitSince: r.wait_since,
  waitRow: r.wait_row,
  reason: r.reason,
  seenRow: r.seen_row,
  dismissedRow: r.dismissed_row,
});

// Newest first. Compared as moments, because the text form changes offset at a clock change.
export function listThreads(): Thread[] {
  return (getDb().prepare("SELECT * FROM texts_threads").all() as Row[])
    .map(toThread)
    .sort((a, b) => new Date(b.lastAt).getTime() - new Date(a.lastAt).getTime());
}

export function getThread(key: string): Thread | null {
  const r = getDb().prepare("SELECT * FROM texts_threads WHERE key = ?").get(key) as Row | undefined;
  return r ? toThread(r) : null;
}

export function saveThread(t: Thread): void {
  getDb()
    .prepare(
      `INSERT INTO texts_threads (key, kind, guids, title, people, service, last_at, last_mine_at, unread, wait, wait_since, wait_row, reason, seen_row, dismissed_row)
       VALUES (@key, @kind, @guids, @title, @people, @service, @lastAt, @lastMineAt, @unread, @wait, @waitSince, @waitRow, @reason, @seenRow, @dismissedRow)
       ON CONFLICT(key) DO UPDATE SET kind = excluded.kind, guids = excluded.guids, title = excluded.title, people = excluded.people,
         service = excluded.service, last_at = excluded.last_at, last_mine_at = excluded.last_mine_at, unread = excluded.unread,
         wait = excluded.wait, wait_since = excluded.wait_since, wait_row = excluded.wait_row, reason = excluded.reason,
         seen_row = excluded.seen_row, dismissed_row = excluded.dismissed_row`,
    )
    .run({ ...t, guids: JSON.stringify(t.guids), people: JSON.stringify(t.people) });
}

// The thread may no longer be shown (marked personal, left out): it goes, and so do its items.
export function dropThread(key: string): void {
  const db = getDb();
  db.prepare("DELETE FROM texts_threads WHERE key = ?").run(key);
  for (const r of db.prepare("SELECT source_ref FROM needs_you WHERE source = ?").all(URGENT_SOURCE) as { source_ref: string }[]) {
    if (r.source_ref.startsWith(`${key}#`)) removeNeedsYou(URGENT_SOURCE, r.source_ref);
  }
  removeNeedsYou(ADD_SOURCE, key);
}

// The wait is over, so its urgent item closes by itself.
export function endWait(key: string, row: number | null): void {
  if (row !== null) settleNeedsYou(URGENT_SOURCE, waitRef(key, row));
}

// No reply needed: off the list until a new message arrives.
export function dismissThread(key: string): boolean {
  const t = getThread(key);
  if (!t) return false;
  endWait(key, t.waitRow);
  saveThread({ ...t, wait: "none", waitSince: null, waitRow: null, reason: "No reply needed", dismissedRow: t.seenRow });
  return true;
}

// ---- Marks -------------------------------------------------------------------------------------------

export type Mark = "work" | "personal" | "spam" | "group";
export const MARKS: readonly Mark[] = ["work", "personal", "spam", "group"];

export function getMarks(): Map<string, Mark> {
  return new Map((getDb().prepare("SELECT key, mark FROM texts_marks").all() as { key: string; mark: Mark }[]).map((r) => [r.key, r.mark]));
}
export function listMarks(): { key: string; mark: Mark; at: string }[] {
  return getDb().prepare("SELECT key, mark, at FROM texts_marks ORDER BY at DESC, key").all() as { key: string; mark: Mark; at: string }[];
}
export function setTextMark(key: string, mark: Mark): void {
  getDb()
    .prepare("INSERT INTO texts_marks (key, mark, at) VALUES (?, ?, ?) ON CONFLICT(key) DO UPDATE SET mark = excluded.mark, at = excluded.at")
    .run(key, mark, nowEastern());
}
export function clearTextMark(key: string): void {
  getDb().prepare("DELETE FROM texts_marks WHERE key = ?").run(key);
}

// ---- Missed calls --------------------------------------------------------------------------------------

export type MissedCall = { key: string; kind: "work" | "unknown"; callId: number; at: string; count: number };

export function replaceMissedCalls(list: MissedCall[]): void {
  const db = getDb();
  db.transaction(() => {
    db.prepare("DELETE FROM texts_calls").run();
    const add = db.prepare("INSERT INTO texts_calls (key, kind, call_id, at, count) VALUES (@key, @kind, @callId, @at, @count)");
    for (const c of list) add.run(c);
  })();
}
export function listMissedCalls(): MissedCall[] {
  return (getDb().prepare("SELECT key, kind, call_id AS callId, at, count FROM texts_calls").all() as MissedCall[]).sort(
    (a, b) => new Date(b.at).getTime() - new Date(a.at).getTime(),
  );
}
export function doneCalls(): Map<string, number> {
  return new Map((getDb().prepare("SELECT key, call_id FROM texts_calls_done").all() as { key: string; call_id: number }[]).map((r) => [r.key, r.call_id]));
}
export function finishCall(key: string): void {
  const c = listMissedCalls().find((x) => x.key === key);
  if (!c) return;
  getDb().prepare("INSERT INTO texts_calls_done (key, call_id) VALUES (?, ?) ON CONFLICT(key) DO UPDATE SET call_id = excluded.call_id").run(key, c.callId);
  getDb().prepare("DELETE FROM texts_calls WHERE key = ?").run(key);
}
