import { maskAll, maskNumbers } from "@/lib/receipts/mask";
import { toCents, toDate } from "@/lib/receipts/words";

// Reading a bank or card statement by code (CC16 spec section 2): a CSV through a map of its columns, set
// once per account, and a PDF only when everything in it adds up to the cent. Every word that leaves here
// has any number of five digits or more cut to its last four. Money out is positive, money in is negative.

export type Kind = "bank" | "card";
export type StatementRow = { date: string; text: string; cents: number; card: string | null };
export type Statement = { opening: number | null; closing: number | null; rows: StatementRow[] };
export type Mapping = { head: string; date: number; text: number; amount: number | null; out: number | null; in: number | null; card: number | null; balance: number | null; outIs: "minus" | "plus" };

export class StatementError extends Error {}

// What the balance does: money out of a bank account lowers it, a card charge raises what is owed.
export const activity = (kind: Kind, cents: number[]): number => (kind === "bank" ? -1 : 1) * cents.reduce((a, b) => a + b, 0);

// ---- CSV ------------------------------------------------------------------------------------------------------

export function cells(text: string): string[][] {
  const clean = text.replace(/^\ufeff/, "").replace(/\r\n?/g, "\n");
  const first = clean.split("\n").find((l) => l.trim()) ?? "";
  const cut = [",", ";", "\t"].map((c) => [c, first.split(c).length] as const).sort((a, b) => b[1] - a[1])[0][0];
  const out: string[][] = [];
  let row: string[] = [];
  let cell = "";
  let quoted = false;
  for (let i = 0; i < clean.length; i++) {
    const c = clean[i];
    if (quoted) {
      if (c !== '"') cell += c;
      else if (clean[i + 1] === '"') cell += clean[++i];
      else quoted = false;
    } else if (c === '"' && !cell.trim()) {
      quoted = true;
      cell = "";
    } else if (c === cut) {
      row.push(cell.trim());
      cell = "";
    } else if (c === "\n") {
      out.push([...row, cell.trim()]);
      row = [];
      cell = "";
    } else cell += c;
  }
  if (cell || row.length) out.push([...row, cell.trim()]);
  return out.filter((r) => r.some(Boolean));
}

const OPENING = /\b(beginning|opening|starting|previous) balance\b/i;
const CLOSING = /\b(ending|closing|new) balance\b/i;
const lastAmount = (r: string[]): number | null => [...r].reverse().map((c) => (/\d/.test(c) ? toCents(c) : null)).find((v) => v !== null) ?? null;

// The table inside the file: its headings, if it has them, and the lines under them.
function table(all: string[][]): { head: string[]; body: string[][]; before: string[][] } {
  const at = all.findIndex((r) => r.length >= 3 && r.some((c) => /\bdate\b/i.test(c)) && !r.some((c) => toDate(c)));
  if (at >= 0) return { head: all[at], body: all.slice(at + 1), before: all.slice(0, at) };
  const from = all.findIndex((r) => r.length >= 3 && r.some((c) => toDate(c)));
  if (from < 0) throw new StatementError("No table with dates was found in that file. Download the CSV from the bank again.");
  return { head: all[from].map((_, i) => `Column ${i + 1}`), body: all.slice(from), before: all.slice(0, from) };
}

const signature = (head: string[]) => head.map((h) => maskAll(h).toLowerCase()).join("|").slice(0, 400);

function guess(head: string[], body: string[][], kind: Kind): Mapping {
  const find = (...res: RegExp[]) => {
    for (const re of res) {
      const i = head.findIndex((h) => re.test(h));
      if (i >= 0) return i;
    }
    return null;
  };
  const sample = body.slice(0, 30);
  const most = (ok: (c: string) => boolean) => head.map((_, i) => sample.filter((r) => ok(r[i] ?? "")).length).reduce((best, n, i, a) => (n > a[best] ? i : best), 0);
  const out = find(/\b(debit|withdrawals?|money out|paid out|charges?)\b/i);
  const into = find(/\b(credit|deposits?|money in|paid in|payments?)\b/i);
  const both = out !== null && into !== null && out !== into;
  const amount = both ? null : (find(/\bamount\b/i) ?? most((c) => /\.\d{2}\b/.test(c) && toCents(c) !== null));
  const positive = amount === null ? 0 : sample.filter((r) => (toCents(r[amount]) ?? 0) > 0).length;
  const negative = amount === null ? 0 : sample.filter((r) => (toCents(r[amount]) ?? 0) < 0).length;
  // On a card, which way payments go says which way purchases do not. Else the more common way is purchases.
  const paid = amount === null ? 0 : body.filter((r) => /\b(payment|thank you|autopay)\b/i.test(r.join(" "))).reduce((t, r) => t + Math.sign(toCents(r[amount]) ?? 0), 0);
  const minus = kind === "bank" || (paid ? paid > 0 : negative > positive);
  return {
    head: signature(head),
    date: find(/\btrans\w*\.? date\b/i, /^date$/i, /\bdate\b/i) ?? most((c) => !!toDate(c)),
    text: find(/\b(description|payee|merchant|details|memo|name)\b/i) ?? most((c) => /[a-z]{4}/i.test(c)),
    amount, out: both ? out : null, in: both ? into : null,
    card: find(/\bcard\b.*\b(no|number|ending|last)\b|^card$/i),
    balance: find(/\bbalance\b/i),
    outIs: minus ? "minus" : "plus",
  };
}

export type CsvLook = { head: string[]; sample: string[][]; guess: Mapping };
export function lookAtCsv(text: string, kind: Kind): CsvLook {
  const { head, body } = table(cells(text));
  return { head: head.map((h) => maskAll(h).slice(0, 60)), sample: body.slice(0, 3).map((r) => r.map((c) => maskAll(c).slice(0, 60))), guess: guess(head, body, kind) };
}

export function readCsv(text: string, m: Mapping, kind: Kind): Statement {
  const { head, body, before } = table(cells(text));
  if (signature(head) !== m.head) throw new StatementError("The columns in that file are not the ones set for this account.");
  let opening = before.filter((r) => r.some((c) => OPENING.test(c))).map(lastAmount).find((v) => v !== null) ?? null;
  let closing = before.filter((r) => r.some((c) => CLOSING.test(c))).map(lastAmount).find((v) => v !== null) ?? null;
  const rows: (StatementRow & { balance: number | null })[] = [];
  let unread = 0;
  for (const r of body) {
    const value = (i: number | null) => (i === null || !r[i] ? null : toCents(r[i]));
    const words = r[m.text] ?? "";
    const line = r.join(" ");
    const balance = value(m.balance);
    const [a, o, n] = [value(m.amount), value(m.out), value(m.in)];
    const cents = m.amount !== null ? (a === null ? null : m.outIs === "minus" ? -a : a) : o === null && n === null ? null : Math.abs(o ?? 0) - Math.abs(n ?? 0);
    if (cents === null || OPENING.test(line) || CLOSING.test(line)) {
      // A line with a balance and no amount: the bank's own opening or closing line.
      if (OPENING.test(line)) opening = lastAmount(r) ?? opening;
      else if (CLOSING.test(line)) closing = lastAmount(r) ?? closing;
      else if (toDate(r[m.date] ?? "") || r.filter(Boolean).length > 2) unread++;
      continue;
    }
    const date = toDate(r[m.date] ?? "");
    if (!date) {
      unread++;
      continue;
    }
    if (cents === 0) continue;
    const card = m.card === null ? null : (/(\d{4})\D*$/.exec(r[m.card] ?? "")?.[1] ?? null);
    rows.push({ date, text: maskAll(words).slice(0, 160) || "No description", cents, card, balance });
  }
  if (unread) throw new StatementError(`${unread} line${unread === 1 ? "" : "s"} could not be read with these columns, so nothing was added. Check which column is which.`);
  if (!rows.length) throw new StatementError("There are no charges in that file.");
  if (opening === null && closing === null && rows.every((r) => r.balance !== null)) [opening, closing] = fromBalances(rows as { cents: number; balance: number }[], kind);
  return { opening, closing, rows: rows.map(({ balance: _b, ...r }) => r) };
}

// From a running balance, whichever way the lines are ordered, and only if every step of it adds up.
function fromBalances(rows: { cents: number; balance: number }[], kind: Kind): [number | null, number | null] {
  for (const list of [rows, [...rows].reverse()]) {
    if (list.every((r, i) => i === 0 || list[i - 1].balance + activity(kind, [r.cents]) === r.balance)) return [list[0].balance - activity(kind, [list[0].cents]), list[list.length - 1].balance];
  }
  return [null, null];
}

// ---- PDF ------------------------------------------------------------------------------------------------------

const MONEY = "[-(]?\\$?\\s?-?[\\d,]*\\.\\d{2}\\)?-?";
const ROW = new RegExp(`^(\\d{1,2}[/-]\\d{1,2}(?:[/-]\\d{2,4})?)\\s+(?:\\d{1,2}[/-]\\d{1,2}(?:[/-]\\d{2,4})?\\s+)?(.*[a-z].*?)\\s+(${MONEY})(?:\\s+${MONEY})?$`, "i");
const INTO = /^\W*(deposits?|credits?|payments?|additions?)\b(?!.*\d\.\d{2})/i;
const OUT = /^\W*(withdrawals?|purchases?|charges?|debits?|checks?|fees?|subtractions?|transactions?|other subtractions)\b(?!.*\d\.\d{2})/i;

// The year of a "12/03" on the statement for this month: the one that puts it nearest.
function dated(d: string, month: string): string | null {
  const [m, day, y] = d.split(/[/-]/);
  if (y) return toDate(`${m}/${day}/${y}`);
  const mid = Date.parse(`${month}-15T12:00:00Z`);
  const year = Number(month.slice(0, 4));
  const all = [year - 1, year, year + 1].flatMap((n) => toDate(`${m}/${day}/${n}`) ?? []);
  return all.sort((a, b) => Math.abs(Date.parse(a) - mid) - Math.abs(Date.parse(b) - mid))[0] ?? null;
}

// null = it could not be read exactly, so the CSV is asked for instead.
export function readStatementText(text: string, month: string, kind: Kind): Statement | null {
  const lines = text.replace(/\r\n?/g, "\n").split("\n").map((l) => l.replace(/\s+/g, " ").trim()).filter(Boolean);
  const balance = (re: RegExp) => lines.filter((l) => re.test(l) && !ROW.test(l)).map((l) => new RegExp(`(${MONEY})\\s*$`).exec(l)?.[1]).map((v) => (v ? toCents(v) : null)).find((v) => v !== null) ?? null;
  const opening = balance(OPENING);
  const closing = balance(CLOSING);
  if (opening === null || closing === null) return null;
  const rows: StatementRow[] = [];
  let into: boolean | null = null;
  for (const l of lines) {
    const m = ROW.exec(l);
    if (!m) {
      if (INTO.test(l)) into = true;
      else if (OUT.test(l)) into = false;
      continue;
    }
    const date = dated(m[1], month);
    const cents = toCents(m[3]);
    if (!date || cents === null) return null;
    if (!cents) continue;
    // A minus on a bank statement is money out; on a card it is a payment or a refund.
    const isIn = cents < 0 ? kind === "card" : (into ?? kind === "bank");
    rows.push({ date, text: maskAll(maskNumbers(m[2])).slice(0, 160), cents: isIn ? -Math.abs(cents) : Math.abs(cents), card: null });
  }
  return rows.length && opening + activity(kind, rows.map((r) => r.cents)) === closing ? { opening, closing, rows } : null;
}
