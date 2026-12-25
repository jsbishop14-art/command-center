import { getDb } from "@/lib/db";
import { SettingError } from "@/lib/assistant/settings";
import { nowEastern } from "@/lib/kanban/time";
import { closeHand, openHand } from "./hand-log";
import { cleanText, moved, type ListOp, type SharedList } from "./list-ops";
import { noNumbers } from "./numbers";

// Shared lists (CC18 spec section 1). Each change is one small write inside a transaction, so when both
// logins change a list at once neither is lost. What a change may be is in list-ops.ts.

const LIST_MAX = 300;
type ListRow = { id: number; name: string; rev: number };
type ItemRow = { key: string; list_id: number; text: string; pos: number; done_at: string | null };

const lists = (): ListRow[] => getDb().prepare("SELECT id, name, rev FROM lists WHERE removed_at IS NULL ORDER BY id").all() as ListRow[];
const itemsOf = (list: number): ItemRow[] =>
  getDb().prepare("SELECT key, list_id, text, pos, done_at FROM list_items WHERE list_id = ? AND cleared_at IS NULL ORDER BY done_at IS NOT NULL, done_at DESC, pos, at, key").all(list) as ItemRow[];

// What gets added again and again and is not on the list now: one press on the touch screen.
function usual(list: number, now: string[]): string[] {
  const rows = getDb().prepare("SELECT text, count(*) AS n FROM list_items WHERE list_id = ? GROUP BY lower(text) HAVING n >= 2 ORDER BY n DESC, max(at) DESC LIMIT 40").all(list) as { text: string }[];
  const have = new Set(now.map((t) => t.toLowerCase()));
  return rows.map((r) => r.text).filter((t) => !have.has(t.toLowerCase())).slice(0, 12);
}

export const sharedLists = (): SharedList[] =>
  lists().map((l) => {
    const items = itemsOf(l.id);
    return {
      id: l.id, name: l.name, rev: l.rev, givenTo: openHand("list", l.id)?.taker ?? null,
      items: items.map((i) => ({ key: i.key, text: i.text, done: !!i.done_at })),
      usual: usual(l.id, items.filter((i) => !i.done_at).map((i) => i.text)),
    };
  });

export function listName(id: number): string {
  const l = lists().find((x) => x.id === id);
  if (!l) throw new SettingError("That list is no longer here.");
  return l.name;
}

const bump = (list: number) => getDb().prepare("UPDATE lists SET rev = rev + 1 WHERE id = ?").run(list);

export function applyListOp(op: ListOp, by: string, now: Date = new Date()): void {
  listName(op.list);
  const at = nowEastern(now);
  const db = getDb();
  let changed = 0;
  db.transaction(() => {
    switch (op.op) {
      case "add": {
        const text = cleanText(op.text);
        if (!text) throw new SettingError("Type what to add.");
        noNumbers(text);
        const n = db.prepare("SELECT count(*) AS n, COALESCE(max(pos), 0) AS last FROM list_items WHERE list_id = ? AND cleared_at IS NULL").get(op.list) as { n: number; last: number };
        if (n.n >= LIST_MAX) throw new SettingError(`A list holds up to ${LIST_MAX} items. Clear the checked ones first.`);
        changed = db.prepare("INSERT INTO list_items (key, list_id, text, pos, by, at) VALUES (?, ?, ?, ?, ?, ?) ON CONFLICT(key) DO NOTHING").run(op.key, op.list, text, n.last + 1, by, at).changes;
        break;
      }
      case "check":
        changed = op.done
          ? db.prepare("UPDATE list_items SET done_at = ?, done_by = ? WHERE key = ? AND list_id = ? AND done_at IS NULL AND cleared_at IS NULL").run(at, by, op.key, op.list).changes
          : db
              .prepare("UPDATE list_items SET done_at = NULL, done_by = NULL, pos = (SELECT max(pos) + 1 FROM list_items WHERE list_id = @list) WHERE key = @key AND list_id = @list AND done_at IS NOT NULL AND cleared_at IS NULL")
              .run({ key: op.key, list: op.list }).changes;
        break;
      case "move": {
        const open = itemsOf(op.list).filter((i) => !i.done_at);
        const set = db.prepare("UPDATE list_items SET pos = ? WHERE key = ? AND pos != ?");
        moved(open, op.key, op.before).forEach((i, n) => (changed += set.run(n + 1, i.key, n + 1).changes));
        break;
      }
      case "drop":
        changed = db.prepare("UPDATE list_items SET cleared_at = ? WHERE key = ? AND list_id = ? AND cleared_at IS NULL").run(at, op.key, op.list).changes;
        break;
      case "clear": {
        // One the other person has just unchecked stays.
        const clear = db.prepare("UPDATE list_items SET cleared_at = ? WHERE key = ? AND list_id = ? AND done_at IS NOT NULL AND cleared_at IS NULL");
        for (const k of op.keys) changed += clear.run(at, k, op.list).changes;
        break;
      }
    }
    if (changed) bump(op.list);
  })();
}

export function addList(name: string, by: string, now: Date = new Date()): number {
  const clean = cleanText(name).slice(0, 40);
  if (!clean) throw new SettingError("Give the list a name.");
  noNumbers(clean);
  const same = lists().find((l) => l.name.toLowerCase() === clean.toLowerCase());
  if (same) return same.id; // pressed twice, or it is already there
  if (lists().length >= 40) throw new SettingError("There are 40 lists. Remove one first.");
  return Number(getDb().prepare("INSERT INTO lists (name, made_by, at) VALUES (?, ?, ?)").run(clean, by, nowEastern(now)).lastInsertRowid);
}

export function removeList(id: number, now: Date = new Date()): void {
  listName(id);
  getDb().prepare("UPDATE lists SET removed_at = ? WHERE id = ?").run(nowEastern(now), id);
  closeHand("list", id, "back", now);
}

// Whether everything on it is checked, and something was since then: that is a list handed over and done.
export function listDoneSince(id: number, since: string): boolean {
  const items = itemsOf(id);
  return items.every((i) => i.done_at) && items.some((i) => new Date(i.done_at!).getTime() >= new Date(since).getTime());
}
