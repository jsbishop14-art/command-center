import { supplierClose } from "@/lib/receipts/words";

// Matching statement lines to what is already recorded (CC16 spec section 2). Pure code: exact amounts, a
// date within 5 days and a supplier that is close. Anything less certain is left for Josh.

export type Row = { id: number; account: number; kind: "bank" | "card"; date: string; text: string; cents: number };
export type Thing = { kind: "expense" | "receipt"; ref: string; date: string; supplier: string; cents: number };
export type Matches = { links: { row: number; things: Thing[] }[]; transfers: [number, number][]; moneyIn: number[] };

const DAYS = 5;
export const apart = (a: string, b: string) => Math.abs(Date.parse(a) - Date.parse(b)) / 86_400_000;
const near = (a: string, b: string) => apart(a, b) <= DAYS;

const MOVED = /\b(payment|pymt|pmt|autopay|auto pay|transfer|xfer|epay|bill ?pay|card services|thank you)\b/i;
const REFUND = /\b(refund|return|reversal|credit memo|merchandise)\b/i;
export const looksMoved = (text: string) => MOVED.test(text);

// Every way to pick 2 to 5 of these that add up to `total`, stopping once there is more than one.
function sums<T extends { cents: number }>(list: T[], total: number): T[][] {
  const found: T[][] = [];
  const pool = list.slice(0, 14);
  const go = (from: number, left: number, picked: T[]) => {
    if (found.length > 1) return;
    if (left === 0 && picked.length > 1) return void found.push(picked);
    if (picked.length === 5) return;
    for (let i = from; i < pool.length; i++) go(i + 1, left - pool[i].cents, [...picked, pool[i]]);
  };
  go(0, total, []);
  return found;
}

export function match(rows: Row[], things: Thing[]): Matches {
  const out: Matches = { links: [], transfers: [], moneyIn: [] };
  const left = new Map(rows.map((r) => [r.id, r]));
  const free = new Set(things);
  const close = (r: Row, t: Thing) => near(r.date, t.date) && supplierClose(r.text, t.supplier);

  // Money moved between two of his own accounts: out of one, into the other. At least one side has to say so.
  const pairs = rows
    .filter((r) => r.cents > 0)
    .flatMap((r) => rows.filter((x) => x.cents === -r.cents && x.account !== r.account && near(r.date, x.date) && (looksMoved(r.text) || looksMoved(x.text)) && !(r.kind === "card" && x.kind === "bank" && !looksMoved(r.text))).map((x) => ({ r, x, days: apart(r.date, x.date) })))
    .sort((a, b) => a.days - b.days || a.r.id - b.r.id);
  for (const { r, x } of pairs) {
    if (!left.has(r.id) || !left.has(x.id)) continue;
    out.transfers.push([r.id, x.id]);
    left.delete(r.id);
    left.delete(x.id);
  }

  // One to one. Two charges of the same amount each get their own expense: the most that can be matched are,
  // nearest dates first.
  const takenBy = new Map<Thing, Row>();
  const choices = (r: Row) => things.filter((t) => t.cents === r.cents && close(r, t)).sort((a, b) => apart(r.date, a.date) - apart(r.date, b.date));
  const place = (r: Row, tried: Set<Thing>): boolean => {
    const mine = choices(r);
    const open = mine.find((t) => !takenBy.has(t));
    if (open) return !!takenBy.set(open, r);
    for (const t of mine) {
      if (tried.has(t)) continue;
      tried.add(t);
      if (place(takenBy.get(t)!, tried)) return !!takenBy.set(t, r);
    }
    return false;
  };
  const inOrder = [...left.values()].sort((a, b) => apart(a.date, choices(a)[0]?.date ?? "1970-01-01") - apart(b.date, choices(b)[0]?.date ?? "1970-01-01") || a.id - b.id);
  for (const r of inOrder) place(r, new Set());
  for (const [t, r] of takenBy) {
    out.links.push({ row: r.id, things: [t] });
    left.delete(r.id);
    free.delete(t);
  }

  // One charge that is several expenses, then several charges that are one expense (paid with two cards).
  // Only when there is exactly one way to do it.
  for (const r of [...left.values()]) {
    const ways = sums([...free].filter((t) => Math.sign(t.cents) === Math.sign(r.cents) && Math.abs(t.cents) < Math.abs(r.cents) && close(r, t)), r.cents);
    if (ways.length !== 1) continue;
    out.links.push({ row: r.id, things: ways[0] });
    left.delete(r.id);
    ways[0].forEach((t) => free.delete(t));
  }
  for (const t of [...free]) {
    const ways = sums([...left.values()].filter((r) => Math.sign(r.cents) === Math.sign(t.cents) && Math.abs(r.cents) < Math.abs(t.cents) && close(r, t)), t.cents);
    if (ways.length !== 1) continue;
    for (const r of ways[0]) {
      out.links.push({ row: r.id, things: [t] });
      left.delete(r.id);
    }
    free.delete(t);
  }

  // Money into the bank that is not a refund or a move needs no decision: it is income, which EZ Binder has.
  for (const r of left.values()) {
    if (r.cents < 0 && r.kind === "bank" && !REFUND.test(r.text) && !looksMoved(r.text) && !things.some((t) => supplierClose(r.text, t.supplier)) && !rows.some((x) => x.cents > 0 && supplierClose(r.text, x.text))) out.moneyIn.push(r.id);
  }
  return out;
}
