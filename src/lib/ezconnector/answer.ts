import { toCents, toDate } from "@/lib/receipts/words";

// Reading EZ Binder's answers. The contract names what each tool returns but not every field's exact name,
// so each value is looked for under the names it could have, and a missing one is empty, never a guess.

export type Loose = Record<string, unknown>;
export const str = (v: unknown): string => (typeof v === "string" ? v : "");
const obj = (v: unknown): Loose | null => (v && typeof v === "object" && !Array.isArray(v) ? (v as Loose) : null);

// The list in an answer: the answer itself, or the first list in it.
export function records(answer: unknown): Loose[] {
  if (Array.isArray(answer)) return answer as Loose[];
  for (const v of Object.values((answer ?? {}) as Loose)) if (Array.isArray(v)) return v as Loose[];
  return [];
}

// The first of these fields that holds something. "client.name" looks inside.
export function field(r: unknown, ...names: string[]): unknown {
  for (const n of names) {
    const v = n.split(".").reduce<unknown>((o, k) => obj(o)?.[k], r);
    if (v !== undefined && v !== null && v !== "") return v;
  }
  return undefined;
}
export const text = (r: unknown, ...names: string[]): string => {
  const v = field(r, ...names);
  return typeof v === "string" ? v.trim() : typeof v === "number" ? String(v) : "";
};
export const cents = (r: unknown, ...names: string[]): number | null => toCents(field(r, ...names));
// A date, or the date of a time such as 2026-12-07T08:00:00Z.
export const day = (r: unknown, ...names: string[]): string | null => toDate(text(r, ...names).replace(/^(\d{4}-\d{2}-\d{2})T.*$/, "$1"));

export type Line = { id: string; name: string; code: string; kind: string };
export function linesIn(answer: unknown): Line[] {
  const list = field(answer, "line_items", "project.line_items");
  return (Array.isArray(list) ? (list as Loose[]) : [])
    .map((l) => ({ id: text(l, "id"), name: text(l, "name", "title", "description"), code: text(l, "cost_code", "cost_code.code", "cost_code.name"), kind: text(l, "kind") }))
    .filter((l) => l.id && l.name);
}

export function addressOf(r: unknown): string {
  const a = field(r, "address", "site_address", "job_address", "location");
  if (typeof a === "string") return a;
  return [text(a ?? r, "street", "address_line1", "address1", "line1"), text(a ?? r, "city")].filter(Boolean).join(", ");
}

export type Expense = { id: string; date: string; supplier: string; cents: number; projectId: string; project: string; lineId: string; lineName: string; description: string };
export function expensesIn(answer: unknown): Expense[] {
  return records(answer).flatMap((r) => {
    const date = day(r, "date", "expense_date");
    const amount = cents(r, "amount", "total");
    if (!date || amount === null) return [];
    return [{
      id: text(r, "id", "expense_id"), date, cents: amount, supplier: text(r, "supplier", "supplier_name", "vendor"),
      projectId: text(r, "project_id", "project.id"), project: text(r, "project_name", "project.name"),
      lineId: text(r, "line_item_id", "line_item.id"), lineName: text(r, "line_item_name", "line_item.name"), description: text(r, "description"),
    }];
  });
}

// An answer in plain words, for "what EZ Binder read back". Ids and links are left out.
export function inWords(answer: unknown, depth = 0): string[] {
  if (depth > 3) return [];
  const label = (k: string) => k.replace(/_/g, " ").replace(/^./, (c) => c.toUpperCase());
  if (Array.isArray(answer)) return answer.slice(0, 10).map((v) => (obj(v) ? inWords(v, depth + 1).join(", ") : String(v))).filter(Boolean);
  return Object.entries(obj(answer) ?? {}).flatMap(([k, v]) => {
    if (/(^|_)(id|ids|url|link|token)$/i.test(k) || v === null || v === "" || v === undefined) return [];
    if (typeof v === "object") {
      const inside = inWords(v, depth + 1);
      return inside.length ? [`${label(k)}: ${inside.join("; ")}`] : [];
    }
    return [`${label(k)}: ${String(v).slice(0, 200)}`];
  });
}
