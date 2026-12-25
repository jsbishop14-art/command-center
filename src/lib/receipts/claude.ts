import fs from "node:fs";
import { askClaude, ClaudeError } from "@/lib/claude/run";
import { schemaError, type JsonSchema } from "@/lib/claude/schema";
import type { StartedBy } from "@/lib/claude/usage";
import { isInstalled } from "@/lib/installed";
import { liveAI } from "@/lib/sync/mode";
import type { Line } from "@/lib/ezconnector/answer";
import { maskNumbers } from "./mask";
import type { Read } from "./parse";
import { toCents, toDate, wordsOf } from "./words";

// The two things Claude is asked about receipts, each in one batch and once per receipt (CC16 spec section
// 1): reading one that code could not, and choosing a line when code has no clear first choice. It gets words
// with card and account numbers already cut, never a file. What it answers is checked against those words.

const string = (maxLength: number, description: string): JsonSchema => ({ type: ["string", "null"], maxLength, description });
const object = (properties: Record<string, JsonSchema>): JsonSchema => ({ type: "object", properties, required: Object.keys(properties), additionalProperties: false });
const list = (items: JsonSchema): JsonSchema => object({ items: { type: "array", maxItems: 40, items } });

type Said = { id: string; what: "receipt" | "refund" | "not_a_receipt" | "unclear"; supplier: string | null; date: string | null; total: number | null; tax: number | null; items: string[]; po: string | null; card: string | null };
export const READ_SCHEMA = list(
  object({
    id: { type: "string", maxLength: 20 },
    what: { type: "string", enum: ["receipt", "refund", "not_a_receipt", "unclear"], description: "a quote, an unpaid invoice, a shipping notice or a statement is not_a_receipt" },
    supplier: string(80, "the store's name, or null"),
    date: { type: ["string", "null"], pattern: "^\\d{4}-\\d{2}-\\d{2}$" },
    total: { type: ["number", "null"], description: "the total paid or refunded, exactly as printed" },
    tax: { type: ["number", "null"] },
    items: { type: "array", maxItems: 15, items: { type: "string", maxLength: 80 } },
    po: string(60, "the PO or job name written on it, or null"),
    card: { type: ["string", "null"], pattern: "^\\d{4}$", description: "the last four digits of the card, or null" },
  }),
);
type Pick = { id: string; line: string | null; why: string };
export const LINE_SCHEMA = list(object({ id: { type: "string", maxLength: 20 }, line: string(20, "the id of one line from that receipt's list, or null if none fits"), why: { type: "string", maxLength: 80, description: "a few plain words" } }));

const sameIds = (count: number) => (r: { items: { id: string }[] }) =>
  r.items.length === count && new Set(r.items.map((i) => i.id)).size === count && r.items.every((i) => /^r\d+$/.test(i.id) && Number(i.id.slice(1)) >= 1 && Number(i.id.slice(1)) <= count) ? null : "each receipt must be answered once";

async function ask<T extends { id: string }>(feature: string, startedBy: StartedBy, instructions: string, input: unknown, schema: JsonSchema, count: number, stub: () => T[]): Promise<T[]> {
  let items: T[];
  if (liveAI()) items = (await askClaude<{ items: T[] }>({ feature, startedBy, job: "sorting", instructions, input, schema, check: sameIds(count) })).value.items;
  else {
    if (isInstalled()) throw new ClaudeError("off", "Live Claude is not turned on.");
    const reply = { items: stub() };
    const wrong = schemaError(schema, reply) ?? sameIds(count)(reply);
    if (wrong) throw new ClaudeError("invalid", `Claude's answer was not usable (${wrong}). Nothing was changed.`);
    items = reply.items;
  }
  const by = new Map(items.map((i) => [i.id, i]));
  return Array.from({ length: count }, (_, i) => by.get(`r${i + 1}`)!);
}

// The stand-in's answers, by words in the receipt: { "words": { ...fields } }, in the file CC_STUB_SWEEP names.
function stubFor(words: string, key: "read" | "line"): object {
  const file = process.env.CC_STUB_SWEEP;
  const all = file && fs.existsSync(file) ? (JSON.parse(fs.readFileSync(file, "utf8")) as Record<string, Record<string, object>>) : {};
  return Object.entries(all).find(([w, v]) => v[key] && words.includes(w))?.[1][key] ?? {};
}

export async function readByClaude(texts: string[], startedBy: StartedBy): Promise<Said[]> {
  const input = { receipts: texts.map((t, i) => ({ id: `r${i + 1}`, text: maskNumbers(t).slice(0, 4000) })) };
  return ask<Said>(
    "receipt_read", startedBy,
    "Each entry is the words of a receipt that could not be read by code, often from a photo. For each one, return what it says. Copy the total, tax, supplier, PO and card digits exactly as printed. If something is not there or cannot be read, return null. Never work out or guess a value.",
    input, READ_SCHEMA, texts.length,
    () => texts.map((t, i) => ({ what: "unclear", supplier: null, date: null, total: null, tax: null, items: [], po: null, card: null, ...stubFor(t, "read"), id: `r${i + 1}` })),
  );
}

// Only what is really in the receipt's words is kept. Anything else is left empty for Josh to fill in.
export function checked(said: Said, text: string, before: Read, day: string): Read {
  const plain = maskNumbers(text);
  const amounts = new Set((plain.match(/\d[\d,]*\.\d{2}/g) ?? []).map((a) => Math.abs(toCents(a)!)));
  const has = (n: number | null) => (n !== null && amounts.has(Math.abs(Math.round(n * 100))) ? Math.abs(Math.round(n * 100)) : null);
  const spoken = new Set(wordsOf(plain));
  const written = (s: string | null) => (s && wordsOf(s).length > 0 && wordsOf(s).every((w) => spoken.has(w)) ? maskNumbers(s) : "");
  const dates = new Set(plain.split("\n").map(toDate));
  const total = has(said.total);
  const verdict = said.what === "not_a_receipt" ? "not" : said.what;
  const sign = verdict === "refund" || (before.cents ?? 0) < 0 ? -1 : 1;
  const card = said.card && new RegExp(`(?<!\\d)${said.card}(?!\\d)`).test(plain) ? said.card : null;
  return {
    verdict,
    supplier: written(said.supplier) || before.supplier,
    date: said.date && said.date <= day && dates.has(said.date) ? said.date : before.date,
    cents: total !== null ? sign * total : before.cents,
    taxCents: has(said.tax) ?? before.taxCents,
    items: said.items.map(written).filter(Boolean).slice(0, 15).concat(said.items.length ? [] : before.items),
    po: written(said.po) || before.po,
    cards: before.cards.length || !card ? before.cards : [{ last4: card, cents: null }],
  };
}

export type LineQuestion = { supplier: string; items: string[]; job: string; lines: Line[] };
export async function lineByClaude(list: LineQuestion[], startedBy: StartedBy): Promise<{ id: string; why: string }[]> {
  const input = { receipts: list.map((q, i) => ({ id: `r${i + 1}`, supplier: q.supplier, items: q.items, job: q.job, lines: q.lines.slice(0, 150).map((l, n) => ({ id: `l${n + 1}`, name: l.name, code: l.code, kind: l.kind })) })) };
  const said = await ask<Pick>(
    "receipt_line", startedBy,
    "For each receipt from a contractor's job, choose the one budget line of that job it most likely belongs to, from its own list. Return the line's id and a few plain words why. If nothing fits, return null.",
    input, LINE_SCHEMA, list.length,
    () => list.map((q, i) => {
      const s = stubFor([q.supplier, ...q.items].join("\n"), "line") as { name?: string; why?: string };
      const at = q.lines.findIndex((l) => l.name === s.name);
      return { id: `r${i + 1}`, line: at < 0 ? null : `l${at + 1}`, why: s.why ?? "" };
    }),
  );
  // Only a line that was on that receipt's own list counts.
  return said.map((p, i) => ({ id: list[i].lines[Number(/^l(\d+)$/.exec(p.line ?? "")?.[1] ?? 0) - 1]?.id ?? "", why: maskNumbers(p.why) }));
}
