import fs from "node:fs";
import path from "node:path";
import { dbPath, getDb } from "@/lib/db";
import type { Tender } from "./parse";

// Receipts as kept on this Mac (CC16 spec section 1).

export type ReceiptState = "open" | "entering" | "check" | "entered" | "sent" | "personal" | "aside" | "back";
export type LineChoice = { id: string; name: string; why: string };
export type Receipt = {
  id: number;
  ref: string;
  source: "email" | "drop" | "statement";
  mailId: string | null;
  partId: string | null;
  file: string | null;
  fileName: string;
  kind: "receipt" | "refund";
  supplier: string;
  supplierKey: string;
  date: string | null;
  cents: number | null;
  taxCents: number | null;
  items: string[];
  po: string;
  cards: Tender[];
  business: boolean;
  state: ReceiptState;
  filedAs: "job" | "overhead" | "personal" | null;
  projectId: string | null;
  projectName: string;
  likely: { id: string; name: string }[];
  lineId: string | null;
  lineName: string;
  lines: LineChoice[];
  lineCount: number;
  firstLine: string | null;
  expenseId: string | null;
  mailedAt: string | null;
  needsId: number | null;
  askedLine: boolean;
  note: string;
  at: string;
  filedAt: string | null;
  filedBy: string | null;
};

const COLUMNS = {
  ref: "ref", source: "source", mailId: "mail_id", partId: "part_id", file: "file", fileName: "file_name", kind: "kind", supplier: "supplier", supplierKey: "supplier_key", date: "date",
  cents: "cents", taxCents: "tax_cents", items: "items", po: "po", cards: "cards", business: "business", state: "state", filedAs: "filed_as", projectId: "project_id", projectName: "project_name",
  likely: "likely", lineId: "line_id", lineName: "line_name", lines: "lines", lineCount: "line_count", firstLine: "first_line", expenseId: "expense_id", mailedAt: "mailed_at", needsId: "needs_id",
  askedLine: "asked_line", note: "note", at: "at", filedAt: "filed_at", filedBy: "filed_by",
} as const;
const JSON_COLUMNS = new Set(["items", "cards", "likely", "lines"]);
const FLAGS = new Set(["business", "askedLine"]);
type Column = keyof typeof COLUMNS;

const toValue = (k: string, v: unknown) => (JSON_COLUMNS.has(k) ? JSON.stringify(v) : FLAGS.has(k) ? (v ? 1 : 0) : v);

// `where` is always written here in the code, never made from outside text.
export function findReceipts(where: string, ...args: unknown[]): Receipt[] {
  const rows = getDb().prepare(`SELECT * FROM receipts WHERE ${where}`).all(...args) as Record<string, unknown>[];
  return rows.map((r) => {
    const out: Record<string, unknown> = { id: r.id };
    for (const [k, c] of Object.entries(COLUMNS)) out[k] = JSON_COLUMNS.has(k) ? JSON.parse(String(r[c])) : FLAGS.has(k) ? r[c] === 1 : r[c];
    return out as unknown as Receipt;
  });
}
export const getReceipt = (id: number): Receipt | null => findReceipts("id = ?", id)[0] ?? null;
export const receiptOfNeeds = (needsId: number): Receipt | null => findReceipts("needs_id = ?", needsId)[0] ?? null;

export type NewReceipt = Pick<Receipt, "ref" | "source" | "at"> & Partial<Omit<Receipt, "id">>;
// The same source never makes two. null = it was already there.
export function addReceipt(n: NewReceipt): Receipt | null {
  const full = { kind: "receipt", state: "open", ...n } as Record<string, unknown>;
  const keys = (Object.keys(COLUMNS) as Column[]).filter((k) => full[k] !== undefined);
  const r = getDb()
    .prepare(`INSERT INTO receipts (${keys.map((k) => COLUMNS[k]).join(", ")}) VALUES (${keys.map((k) => `@${k}`).join(", ")}) ON CONFLICT(ref) DO NOTHING`)
    .run(Object.fromEntries(keys.map((k) => [k, toValue(k, full[k])])));
  return r.changes === 1 ? getReceipt(Number(r.lastInsertRowid)) : null;
}

export function updateReceipt(id: number, c: Partial<Omit<Receipt, "id" | "ref">>): void {
  const keys = (Object.keys(c) as Column[]).filter((k) => c[k as keyof typeof c] !== undefined);
  if (keys.length) getDb().prepare(`UPDATE receipts SET ${keys.map((k) => `${COLUMNS[k]} = @${k}`).join(", ")} WHERE id = @id`).run({ id, ...Object.fromEntries(keys.map((k) => [k, toValue(k, c[k as keyof typeof c])])) });
}

// ---- Dropped files --------------------------------------------------------------------------------------------

// Beside the database, so they stay on this Mac. The name is the app's own, never the file's.
const folder = () => path.join(path.dirname(path.resolve(dbPath())), "receipts");
export function saveFile(name: string, data: Buffer): string {
  fs.mkdirSync(folder(), { recursive: true, mode: 0o700 });
  fs.writeFileSync(path.join(folder(), name), data, { mode: 0o600 });
  return name;
}
export function loadFile(name: string): Buffer | null {
  if (!/^[a-f0-9]{16,64}\.(pdf|jpg)$/.test(name)) return null;
  const f = path.join(folder(), name);
  return fs.existsSync(f) ? fs.readFileSync(f) : null;
}
