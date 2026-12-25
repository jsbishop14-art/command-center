// The shared lists as the screens hold them, and the changes a screen can send (CC18). No server or database
// import, so the browser uses the same rules: a change shows at once and is sent in the background.
//
// Every change names the one item it is about and what that item should become, never "the list is now
// this". So two people changing a list at the same moment both keep their change, and sending the same
// change twice (a phone that lost its signal) does nothing the second time.

export type ListItem = { key: string; text: string; done: boolean };
export type SharedList = { id: number; name: string; rev: number; items: ListItem[]; usual: string[]; givenTo: "josh" | "christine" | null };
export type ListOp =
  | { op: "add"; list: number; key: string; text: string }
  | { op: "check"; list: number; key: string; done: boolean }
  | { op: "move"; list: number; key: string; before: string | null } // null = to the end
  | { op: "drop"; list: number; key: string }
  | { op: "clear"; list: number; keys: string[] }; // the checked ones that were on the screen

export const ITEM_MAX = 120;
export const cleanText = (s: string): string => s.replace(/\s+/g, " ").trim().slice(0, ITEM_MAX);

// Open items in their order, then the checked ones, the last checked first.
export function applyOp(l: SharedList, op: ListOp): SharedList {
  if (op.list !== l.id) return l;
  const open = l.items.filter((i) => !i.done);
  const done = l.items.filter((i) => i.done);
  const it = "key" in op ? l.items.find((i) => i.key === op.key) : undefined;
  switch (op.op) {
    case "add":
      return it ? l : { ...l, items: [...open, { key: op.key, text: op.text, done: false }, ...done] };
    case "check":
      if (!it || it.done === op.done) return l;
      return { ...l, items: op.done ? [...open.filter((i) => i !== it), { ...it, done: true }, ...done] : [...open, { ...it, done: false }, ...done.filter((i) => i !== it)] };
    case "move":
      return it && !it.done ? { ...l, items: [...moved(open, op.key, op.before), ...done] } : l;
    case "drop":
      return { ...l, items: l.items.filter((i) => i.key !== op.key) };
    case "clear":
      return { ...l, items: l.items.filter((i) => !i.done || !op.keys.includes(i.key)) };
  }
}

export function moved<T extends { key: string }>(open: T[], key: string, before: string | null): T[] {
  const it = open.find((i) => i.key === key);
  if (!it || before === key) return open;
  const rest = open.filter((i) => i !== it);
  const at = before === null ? -1 : rest.findIndex((i) => i.key === before);
  return at < 0 ? [...rest, it] : [...rest.slice(0, at), it, ...rest.slice(at)];
}

const isKey = (k: unknown): k is string => typeof k === "string" && /^[\w-]{8,40}$/.test(k);
export function isOp(v: unknown): v is ListOp {
  const o = v as ListOp;
  if (!o || typeof o !== "object" || !Number.isInteger(o.list)) return false;
  if (o.op === "clear") return Array.isArray(o.keys) && o.keys.length <= 500 && o.keys.every(isKey);
  if (!isKey(o.key)) return false;
  if (o.op === "add") return typeof o.text === "string";
  if (o.op === "check") return typeof o.done === "boolean";
  if (o.op === "move") return o.before === null || isKey(o.before);
  return o.op === "drop";
}
