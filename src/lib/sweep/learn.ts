import { getDb } from "@/lib/db";
import { getSetting, setSetting } from "@/lib/kanban/state";
import { nowEastern } from "@/lib/kanban/time";
import { featureOn } from "@/lib/assistant/features";
import { SettingError } from "@/lib/assistant/settings";
import { addNeedsYou } from "@/lib/needs/store";
import type { Conversation } from "./collect";
import type { Examples } from "./claude";
import { mentionsTime } from "./filter";
import { AUTO_KINDS, isReplyKind, REPLY_KINDS, type ReplyKind } from "./kinds";

// Learning from what Josh does with each draft, and the replies he lets go out by themselves (CC15 spec
// section 3). Nothing sends by itself until he turns that kind on. The never list is code, not Claude.

const DAY = 86_400_000;
export const AUTO_AFTER = 10;
const AUTO_KEY = "sweep_auto_kinds";
export const AUTO_SOURCE = "sweep-auto-send";

export function saveExample(kind: string | null, result: "kept" | "edited" | "skipped", draft: string, sent: string | null, now: Date): void {
  if (!featureOn("reply_learning") || !isReplyKind(kind)) return;
  getDb().prepare("INSERT INTO sweep_examples (reply_kind, result, draft, sent, at) VALUES (?, ?, ?, ?, ?)").run(kind, result, draft, sent, nowEastern(now));
}

// The words go after 30 days. The kind and the result stay.
export function forgetExamples(now: Date): void {
  const rows = getDb().prepare("SELECT id, at FROM sweep_examples WHERE draft IS NOT NULL OR sent IS NOT NULL").all() as { id: number; at: string }[];
  const drop = getDb().prepare("UPDATE sweep_examples SET draft = NULL, sent = NULL WHERE id = ?");
  for (const r of rows) if (now.getTime() - new Date(r.at).getTime() >= 30 * DAY) drop.run(r.id);
}

// Two recent replies of each kind, edited ones first because they teach the most.
export function examples(): Examples {
  if (!featureOn("reply_learning")) return {};
  const rows = getDb()
    .prepare("SELECT reply_kind AS kind, draft, sent FROM sweep_examples WHERE sent IS NOT NULL AND draft IS NOT NULL ORDER BY (result = 'edited') DESC, id DESC LIMIT 200")
    .all() as { kind: ReplyKind; draft: string; sent: string }[];
  const out: Examples = {};
  for (const r of rows) {
    const list = (out[r.kind] ??= []);
    if (list.length < 2) list.push({ draft: r.draft.slice(0, 300), sent: r.sent.slice(0, 300) });
  }
  return out;
}

// ---- Sending by itself ----------------------------------------------------------------------------------

export type KindRecord = { kind: ReplyKind; label: string; kept: number; of: number; ready: boolean; on: boolean };

function turnedOn(): ReplyKind[] {
  try {
    const v: unknown = JSON.parse(getSetting(AUTO_KEY) ?? "[]");
    return Array.isArray(v) ? AUTO_KINDS.filter((k) => v.includes(k)) : [];
  } catch {
    return [];
  }
}

export function kindRecords(): KindRecord[] {
  const on = turnedOn();
  return AUTO_KINDS.map((kind) => {
    const last = getDb().prepare("SELECT result FROM sweep_examples WHERE reply_kind = ? ORDER BY id DESC LIMIT ?").all(kind, AUTO_AFTER) as { result: string }[];
    const kept = last.filter((r) => r.result === "kept").length;
    return { kind, label: REPLY_KINDS[kind].label, kept, of: last.length, ready: kept === AUTO_AFTER, on: on.includes(kind) };
  });
}

export const autoOn = (kind: string | null): boolean => featureOn("reply_learning") && turnedOn().some((k) => k === kind);

export function setAuto(kind: string, on: boolean, by: string): void {
  if (by !== "josh") throw new SettingError("Only Josh can change which replies send by themselves.");
  const rec = kindRecords().find((r) => r.kind === kind);
  if (!rec) throw new SettingError("That kind of reply never sends by itself.");
  if (on && !rec.ready) throw new SettingError(`This can be turned on after ${AUTO_AFTER} in a row went out unchanged.`);
  if (on && !featureOn("reply_learning")) throw new SettingError("Turn on Reply learning first.");
  setSetting(AUTO_KEY, JSON.stringify(on ? [...new Set([...turnedOn(), kind])] : turnedOn().filter((k) => k !== kind)));
}

export function allAutoOff(by: string): void {
  if (by !== "josh") throw new SettingError("Only Josh can change which replies send by themselves.");
  setSetting(AUTO_KEY, "[]");
}

// 10 of the last 10 went out unchanged: ask once whether this kind may send by itself.
export function offerAuto(now: Date): void {
  if (!featureOn("reply_learning")) return;
  for (const r of kindRecords()) {
    if (!r.ready || r.on) continue;
    if (getDb().prepare("SELECT 1 FROM needs_you WHERE source = ? AND source_ref = ?").get(AUTO_SOURCE, r.kind)) continue;
    addNeedsYou({
      source: AUTO_SOURCE,
      sourceLabel: "Reply learning",
      ref: r.kind,
      title: `Send "${r.label}" replies without asking?`,
      detail: `The last ${AUTO_AFTER} went out exactly as drafted. Money, scope, contracts, complaints, new dates, new numbers and anything unclear still wait for you. Settings turns it off again.`,
      onlyJosh: true,
      actions: [{ kind: "run", label: "Turn it on", run: "sweep-auto-on" }],
      at: nowEastern(now),
    });
  }
}

const NEVER: [string, RegExp][] = [
  ["a price", /\$|\b\d[\d,]*(\.\d+)?\s?(k|dollars?|bucks|usd)\b|\b(price|pricing|cost|costs|quote|quoted|estimate|bid|rate|budget|fee|discount|markup|allowance)\b/i],
  ["a payment", /\b(pay|paid|pays|payment|payments|invoice|invoices|deposit|check|cheque|zelle|venmo|wire|ach|card|refund|balance|owed?|retainage|draw)\b/i],
  ["the scope of work", /\b(scope|change order|extra|add|adding|added|addition(al)?|remove|swap|upgrade|instead|include|included|different|more work|also (do|want|need)|while you('re| are))\b/i],
  ["a contract", /\b(contract|agreement|sign|signed|signature|terms|warranty|lien|insurance|permit|liability|legal|lawyer|attorney)\b/i],
  ["a complaint", /\b(unhappy|upset|angry|disappointed|unacceptable|frustrat\w*|complain\w*|terrible|awful|wrong|broken?|damaged?|leak\w*|crack\w*|mess|mistake|problem|issue|late again|still (not|isn'?t|hasn'?t|waiting)|never (showed|came|called)|no.?show|ridiculous|sue)\b/i],
];

const TIMES =
  /\b(today|tomorrow|tonight|noon|(mon|tues|wednes|thurs|fri|satur|sun)day|mon|tues?|wed|thurs?|fri|sat|(next|this) week|weekend|january|february|march|april|june|july|august|september|october|november|december|jan|feb|mar|apr|jun|jul|aug|sept?|oct|nov|dec)\b|\b\d{1,2}(:\d{2})? ?(am|pm)\b|\b\d{1,2}[:/]\d{1,2}\b|\b\d+\b/gi;
const times = (s: string) => new Set((s.toLowerCase().match(TIMES) ?? []).map((t) => t.replace(/\s|(?<=^[a-z]{3})(day|sday|nesday|rsday|urday)$/g, "")));

// Why this reply may not go out by itself, or null. Looks at the draft and at what it answers.
export function neverAuto(c: Pick<Conversation, "channel" | "known" | "group" | "lines">, draft: string, sure: boolean, payment: boolean, kind: string | null): string | null {
  if (c.channel !== "text" || !draft.trim()) return "it is not a text reply";
  if (!isReplyKind(kind) || !REPLY_KINDS[kind].auto) return "it is not a kind that can send by itself";
  if (!sure) return "Claude was not sure";
  if (c.group) return "it goes to a group";
  if (!c.known || !c.lines.some((l) => l.mine)) return "it is a new number";
  if (payment) return "a payment";
  const unanswered: string[] = [];
  for (let i = c.lines.length - 1; i >= 0 && !c.lines[i].mine; i--) unanswered.push(c.lines[i].text);
  const all = [draft, ...unanswered].join("\n");
  for (const [what, words] of NEVER) if (words.test(all)) return what;
  // A day or time is only safe when Josh himself already said it in this conversation.
  if (mentionsTime(all) || /\d/.test(all)) {
    const his = times(c.lines.filter((l) => l.mine).map((l) => l.text).join("\n"));
    if ([...times(all)].some((t) => !his.has(t))) return "a new date or time";
  }
  if (draft.length > 200 || draft.includes("?") || /https?:|www\./i.test(draft)) return "it says more than a short confirmation";
  return null;
}
