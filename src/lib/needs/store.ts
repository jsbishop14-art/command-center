import { getDb } from "@/lib/db";
import { isBoard, type Board } from "@/lib/boards";
import { nowEastern } from "@/lib/kanban/time";
import { SettingError } from "@/lib/assistant/settings";
import type { Role } from "@/lib/users";

// The Needs you list (ASSISTANT-HANDOFF section 3 item 2, CC13 spec section 2). addNeedsYou is the
// one way in for every feature. An item leaves only by being finished, skipped or snoozed, or when
// the feature that added it finds the cause is gone (settleNeedsYou). Item text is data: it is shown
// as text and never read as an instruction.
//
// Josh's texts are his (CC14 spec section 1), so an item about one is onlyJosh. Every reader below
// takes the viewer and leaves those out unless the viewer is Josh; leaving the viewer out hides them.

// A button on an item. `link` opens a page in the app; `run` calls a handler in needs/actions.ts. With
// `josh`, only Josh is shown it and only he can press it: entries, payments and drafts (CC16).
export type NeedsAction =
  | { kind: "link"; label: string; href: string; josh?: true }
  | { kind: "run"; label: string; run: string; josh?: true };

export type NeedsItem = {
  id: number;
  source: string;
  sourceLabel: string;
  sourceRef: string;
  title: string;
  detail: string;
  board: Board;
  job: string | null;
  actions: NeedsAction[];
  pinned: boolean; // no Snooze
  locked: boolean; // no Done and no Skip: only its own buttons, or the feature, close it
  status: "open" | "finished" | "skipped";
  arrivedAt: string;
  snoozedUntil: string | null;
  closedAt: string | null;
  closedBy: string | null;
  onlyJosh: boolean;
  messageText: string | null;
  draft: string | null; // words he can change on the item: a draft reply, a prepared change order
};

export type NewNeedsItem = {
  source: string; // short feature key
  sourceLabel: string; // shown on the item
  ref: string; // what it is about: a message id, a job id, a week
  title: string;
  detail?: string;
  board?: Board; // Josh's unless stated
  job?: string | null;
  actions?: NeedsAction[];
  pinned?: boolean;
  locked?: boolean;
  onlyJosh?: boolean;
  messageText?: string | null; // the words of a text or email; deleted 30 days after the item closes
  draft?: string | null; // deleted with messageText
  at?: string;
};

type Row = {
  id: number;
  source: string;
  source_label: string;
  source_ref: string;
  title: string;
  detail: string;
  board: string;
  job: string | null;
  actions: string;
  pinned: number;
  locked: number;
  status: string;
  arrived_at: string;
  snoozed_until: string | null;
  closed_at: string | null;
  closed_by: string | null;
  only_josh: number;
  message_text: string | null;
  draft: string | null;
};

function toItem(r: Row): NeedsItem {
  return {
    id: r.id,
    source: r.source,
    sourceLabel: r.source_label,
    sourceRef: r.source_ref,
    title: r.title,
    detail: r.detail,
    board: r.board as Board,
    job: r.job,
    actions: JSON.parse(r.actions) as NeedsAction[],
    pinned: r.pinned === 1,
    locked: r.locked === 1,
    status: r.status as NeedsItem["status"],
    arrivedAt: r.arrived_at,
    snoozedUntil: r.snoozed_until,
    closedAt: r.closed_at,
    closedBy: r.closed_by,
    onlyJosh: r.only_josh === 1,
    messageText: r.message_text,
    draft: r.draft,
  };
}

// Add an item. If the same source and ref already has an open one (snoozed counts as open), nothing
// is added or changed and that one is returned.
export function addNeedsYou(n: NewNeedsItem): { item: NeedsItem; created: boolean } {
  const board = n.board ?? "josh";
  if (!n.source || !n.ref || !n.title.trim()) throw new Error("A Needs you item needs a source, a ref and a title.");
  if (!isBoard(board)) throw new Error(`Unknown board: ${board}`);
  for (const a of n.actions ?? []) {
    // Links stay inside the app, so text from outside can never put a web address behind a button.
    if (a.kind === "link" && !/^\/(?!\/)/.test(a.href)) throw new Error("A Needs you link must be a page in the app.");
  }
  const res = getDb()
    .prepare(
      `INSERT INTO needs_you (source, source_label, source_ref, title, detail, board, job, actions, pinned, locked, only_josh, message_text, draft, arrived_at)
       VALUES (@source, @label, @ref, @title, @detail, @board, @job, @actions, @pinned, @locked, @onlyJosh, @messageText, @draft, @at)
       ON CONFLICT(source, source_ref) WHERE status = 'open' DO NOTHING`,
    )
    .run({
      source: n.source,
      label: n.sourceLabel,
      ref: n.ref,
      title: n.title,
      detail: n.detail ?? "",
      board,
      job: n.job ?? null,
      actions: JSON.stringify(n.actions ?? []),
      pinned: n.pinned ? 1 : 0,
      locked: n.locked ? 1 : 0,
      onlyJosh: n.onlyJosh ? 1 : 0,
      messageText: n.messageText ?? null,
      draft: n.draft ?? null,
      at: n.at ?? nowEastern(),
    });
  const row = getDb()
    .prepare("SELECT * FROM needs_you WHERE source = ? AND source_ref = ? AND status = 'open'")
    .get(n.source, n.ref) as Row;
  return { item: toItem(row), created: res.changes === 1 };
}

// The feature that added an open item changes what it says or offers. Its place in the list stays.
export function updateNeedsYou(id: number, c: { title?: string; detail?: string; job?: string | null; locked?: boolean; actions?: NeedsAction[]; messageText?: string | null; draft?: string | null }): void {
  const item = getNeedsItem(id);
  if (!item || item.status !== "open") return;
  if ((c.actions ?? []).some((a) => a.kind === "link" && !/^\/(?!\/)/.test(a.href))) throw new Error("A Needs you link must be a page in the app.");
  getDb()
    .prepare("UPDATE needs_you SET title = ?, job = ?, locked = ?, detail = ?, actions = ?, message_text = ?, draft = ? WHERE id = ?")
    .run(c.title ?? item.title, c.job === undefined ? item.job : c.job, (c.locked ?? item.locked) ? 1 : 0, c.detail ?? item.detail, JSON.stringify(c.actions ?? item.actions), c.messageText === undefined ? item.messageText : c.messageText, c.draft === undefined ? item.draft : c.draft, id);
}

export function getNeedsItem(id: number): NeedsItem | null {
  const r = getDb().prepare("SELECT * FROM needs_you WHERE id = ?").get(id) as Row | undefined;
  return r ? toItem(r) : null;
}

// Whether this person may see the item and press its buttons.
export function maySee(item: NeedsItem, viewer: Role | null): boolean {
  return !item.onlyJosh || viewer === "josh";
}

const isSnoozed = (i: NeedsItem, now: Date) => !!i.snoozedUntil && new Date(i.snoozedUntil).getTime() > now.getTime();

function openItems(board: Board, viewer: Role | null): NeedsItem[] {
  return (
    getDb()
      .prepare("SELECT * FROM needs_you WHERE board = ? AND status = 'open' ORDER BY pinned DESC, arrived_at, id")
      .all(board) as Row[]
  )
    .map(toItem)
    .filter((i) => maySee(i, viewer))
    .map((i) => (viewer === "josh" ? i : { ...i, actions: i.actions.filter((a) => !a.josh) }));
}

// What needs attention now: pinned first, then oldest first. A snoozed item is back at its time.
export function listNeedsYou(board: Board, now: Date = new Date(), viewer: Role | null = null): NeedsItem[] {
  return openItems(board, viewer).filter((i) => !isSnoozed(i, now));
}

export function listSnoozed(board: Board, now: Date = new Date(), viewer: Role | null = null): NeedsItem[] {
  return openItems(board, viewer)
    .filter((i) => isSnoozed(i, now))
    .sort((a, b) => new Date(a.snoozedUntil!).getTime() - new Date(b.snoozedUntil!).getTime());
}

export function countNeedsYou(board: Board, now: Date = new Date(), viewer: Role | null = null): number {
  return listNeedsYou(board, now, viewer).length;
}

// Finished and skipped items, newest first. Search looks at the title, detail, job and source.
export function searchHistory(board: Board, query = "", viewer: Role | null = null, limit = 100): NeedsItem[] {
  const like = `%${query.trim().replace(/[\\%_]/g, "\\$&")}%`;
  return (
    getDb()
      .prepare(
        `SELECT * FROM needs_you WHERE board = @board AND status != 'open' AND (only_josh = 0 OR @josh)
           AND (title LIKE @like ESCAPE '\\' OR detail LIKE @like ESCAPE '\\'
                OR COALESCE(job, '') LIKE @like ESCAPE '\\' OR source_label LIKE @like ESCAPE '\\')
         ORDER BY closed_at DESC, id DESC LIMIT @limit`,
      )
      .all({ board, like, limit, josh: viewer === "josh" ? 1 : 0 }) as Row[]
  ).map(toItem);
}

function close(id: number, status: "finished" | "skipped", by: string, at: string, own = false): boolean {
  return (
    getDb()
      .prepare(
        `UPDATE needs_you SET status = ?, closed_at = ?, closed_by = ?, snoozed_until = NULL WHERE id = ? AND status = 'open'${own ? "" : " AND locked = 0"}`,
      )
      .run(status, at, by, id).changes === 1
  );
}

export function finishNeedsYou(id: number, by: string, at: string = nowEastern()): boolean {
  return close(id, "finished", by, at);
}

export function skipNeedsYou(id: number, by: string, at: string = nowEastern()): boolean {
  return close(id, "skipped", by, at);
}

// The feature that made the item closes it, locked or not, once Josh pressed one of its own buttons.
export function closeOwnItem(id: number, status: "finished" | "skipped", by: string, at: string = nowEastern()): boolean {
  return close(id, status, by, at, true);
}

export function snoozeNeedsYou(id: number, until: Date, now: Date = new Date()): void {
  const item = getNeedsItem(id);
  if (!item || item.status !== "open") throw new SettingError("That item is already closed.");
  if (item.pinned) throw new SettingError("This item is pinned, so it cannot be snoozed.");
  if (Number.isNaN(until.getTime())) throw new SettingError("Pick a date and time.");
  if (until.getTime() <= now.getTime()) throw new SettingError("Pick a time later than now.");
  getDb().prepare("UPDATE needs_you SET snoozed_until = ? WHERE id = ? AND status = 'open'").run(nowEastern(until), id);
}

// The cause went away by itself (a connection came back). Closes the open item, if there is one.
export function settleNeedsYou(source: string, ref: string, at: string = nowEastern()): void {
  const r = getDb()
    .prepare("SELECT id FROM needs_you WHERE source = ? AND source_ref = ? AND status = 'open'")
    .get(source, ref) as { id: number } | undefined;
  if (r) close(r.id, "finished", "app", at, true);
}

// The open items one feature has, oldest first.
export function openFrom(source: string): NeedsItem[] {
  return (getDb().prepare("SELECT * FROM needs_you WHERE source = ? AND status = 'open' ORDER BY id").all(source) as Row[]).map(toItem);
}

// The newest item a feature made about one thing, open or closed.
export function lastFrom(source: string, ref: string): NeedsItem | null {
  const r = getDb().prepare("SELECT * FROM needs_you WHERE source = ? AND source_ref = ? ORDER BY id DESC LIMIT 1").get(source, ref) as Row | undefined;
  return r ? toItem(r) : null;
}

// Someone turned out to be private, or the feature no longer applies: the item goes, words and all.
export function removeNeedsYou(source: string, ref: string): void {
  getDb().prepare("DELETE FROM needs_you WHERE source = ? AND source_ref = ?").run(source, ref);
}

// The words of texts are kept only while an item is open and 30 days after (CC14 spec section 3).
export function forgetMessageText(now: Date = new Date(), days = 30): number {
  const rows = getDb().prepare("SELECT id, closed_at FROM needs_you WHERE (message_text IS NOT NULL OR draft IS NOT NULL) AND closed_at IS NOT NULL").all() as { id: number; closed_at: string }[];
  const old = rows.filter((r) => now.getTime() - new Date(r.closed_at).getTime() >= days * 86_400_000);
  const forget = getDb().prepare("UPDATE needs_you SET message_text = NULL, draft = NULL WHERE id = ?");
  for (const r of old) forget.run(r.id);
  return old.length;
}
