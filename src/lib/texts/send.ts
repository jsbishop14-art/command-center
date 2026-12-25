import { createHash, randomUUID } from "node:crypto";
import { getDb } from "@/lib/db";
import { nowEastern } from "@/lib/kanban/time";
import { featureOn } from "@/lib/assistant/features";
import { clearProblem, raiseProblem } from "@/lib/assistant/problems";
import { SettingError } from "@/lib/assistant/settings";
import { address } from "./keys";
import { autoOn } from "@/lib/sweep/learn";
import { Directory } from "./people";
import { confirmText, ScriptError, sendText, type SendTarget } from "./script";
import { myKey } from "./settings";
import { getThread, type Thread } from "./store";

// Sending a text Josh approved (CC14 spec section 2). The rules: only his own press of Send, only to a
// thread he already has, one at a time, at most 30 an hour. The attempt is written down before
// Messages is asked, and an attempt is never repeated by the app, so a crash cannot send twice. A reply
// kind he switched to send by itself (CC15) goes the same way, marked auto:<kind>. The other texts go to
// his own number from Settings and nowhere else: the urgent alert, the sweep's summary and its answer to
// his commands.

export const HOURLY_LIMIT = 30;
export const MAX_LENGTH = 4000;

export type SendState = "sending" | "sent" | "failed" | "unsure";
export type SendRow = { id: number; key: string; purpose: "reply" | "self"; digest: string; state: SendState; reason: string; at: string };

const REASONS: Record<string, string> = {
  not_allowed: "macOS does not let Command Center use Messages. Settings, Assistant, Texts and calls has the step.",
  not_started: "Messages could not be started on the Mac mini.",
  no_account: "Messages on the Mac mini is not signed in. Settings, Assistant, Texts and calls has the step.",
  refused: "Messages did not accept it.",
  error: "Messages could not deliver it.",
  still_sending: "Messages has it but had not sent it after a minute. Check your phone before sending again.",
  no_record: "Messages never confirmed it. Check your phone before sending again.",
  stopped: "Command Center stopped while sending. Check your phone before sending again.",
  no_access: "Command Center may not read Messages, so it could not prove a text was sent. Nothing was sent.",
  changed: "macOS changed how Messages stores texts, so nothing was sent.",
  not_installed: "This is not the installed copy, so nothing was sent.",
};
const say = (reason: string | undefined) => REASONS[reason ?? ""] ?? REASONS.no_record;

// The same rule as digest() in scripts/messages/messages.py: spacing does not matter.
export const digestOf = (text: string) => createHash("sha256").update(text.replace(/\s+/gu, " ").trim()).digest("hex");

// The words of a reply that has not gone out, so the screen can offer them again. In memory only.
type Live = { running: Set<number>; words: Map<number, string>; queue: Promise<void> };
const g = globalThis as unknown as { __ccSends?: Live };
const live = (): Live => (g.__ccSends ??= { running: new Set(), words: new Map(), queue: Promise.resolve() });

const COLUMNS = "id, key, purpose, digest, state, reason, at";
export function getSend(id: number): SendRow | null {
  return (getDb().prepare(`SELECT ${COLUMNS} FROM texts_sends WHERE id = ?`).get(id) as SendRow | undefined) ?? null;
}

// The last reply on a thread, for its screen, with the words if it did not go out.
export function lastReply(key: string): (SendRow & { words: string | null }) | null {
  const r = getDb().prepare(`SELECT ${COLUMNS} FROM texts_sends WHERE key = ? AND purpose = 'reply' ORDER BY id DESC LIMIT 1`).get(key) as SendRow | undefined;
  return r ? { ...r, words: live().words.get(r.id) ?? null } : null;
}

function finish(id: number, state: SendState, reason: string): void {
  getDb().prepare("UPDATE texts_sends SET state = ?, reason = ?, finished_at = ? WHERE id = ?").run(state, reason, nowEastern(), id);
  if (state === "sent") live().words.delete(id);
}

function sentLastHour(now: Date): number {
  const rows = getDb().prepare("SELECT at FROM texts_sends ORDER BY id DESC LIMIT ?").all(HOURLY_LIMIT) as { at: string }[];
  return rows.filter((r) => now.getTime() - new Date(r.at).getTime() < 3_600_000).length;
}

function record(purpose: "reply" | "self", key: string, text: string, formId: string, by: string, now: Date): number {
  return getDb().transaction(() => {
    if (sentLastHour(now) >= HOURLY_LIMIT) throw new SettingError(`${HOURLY_LIMIT} texts went out in the last hour, which is the limit. Try again later.`);
    const r = getDb()
      .prepare("INSERT INTO texts_sends (form_id, key, purpose, approved_by, digest, state, at) VALUES (?, ?, ?, ?, ?, 'sending', ?)")
      .run(formId, key, purpose, by, digestOf(text), nowEastern(now));
    return Number(r.lastInsertRowid);
  })();
}

// One at a time: each waits for the one before it.
function start(id: number, to: SendTarget, text: string): Promise<void> {
  const l = live();
  l.running.add(id);
  l.words.set(id, text);
  const run = l.queue.then(async () => {
    try {
      const r = await sendText(to, text);
      finish(id, r.state, r.state === "sent" ? "" : say(r.reason));
    } catch (e) {
      const kind = e instanceof ScriptError ? e.kind : "failed";
      // Refused before Messages was asked: nothing went out. Anything else is not known.
      const before = ["not_installed", "no_access", "missing", "changed"].includes(kind);
      finish(id, before ? "failed" : "unsure", say(before ? (kind === "missing" ? "no_access" : kind) : "no_record"));
    } finally {
      l.running.delete(id);
    }
  });
  l.queue = run;
  return run;
}

function target(t: Thread): SendTarget {
  const texting = /^(sms|rcs)$/i.test(t.service);
  return { guids: t.guids, group: t.kind === "group", handle: t.kind === "group" ? "" : address(t.key), services: texting ? ["SMS"] : ["iMessage", "SMS"] };
}

// Josh pressed Send. `formId` belongs to that one press, so a double click or a resent form is the
// same reply. Returns at once; the screen then asks how it went.
export function sendReply(input: { key: string; text: string; formId: string; by: string }, now: Date = new Date()): { id: number; done: Promise<void> } {
  // "auto:" is his own switch for that kind, asked again here so nothing else can claim it.
  if (input.by !== "josh" && !(input.by.startsWith("auto:") && autoOn(input.by.slice(5)))) throw new SettingError("Only Josh can send a text.");
  if (!featureOn("texts") || !featureOn("send_replies")) throw new SettingError("Turn on Send approved replies in Settings first.");
  const text = input.text.replace(/\r\n?/g, "\n"); // a browser form changes line ends; nothing else is touched
  if (!text.trim()) throw new SettingError("Type a reply first.");
  if (text.length > MAX_LENGTH || text.includes("\0")) throw new SettingError(`Keep a text under ${MAX_LENGTH.toLocaleString("en-US")} characters.`);
  if (!/^[\w-]{8,64}$/.test(input.formId)) throw new SettingError("Open the thread again, then send.");
  const t = getThread(input.key);
  const people = new Directory();
  const allowed = t && (t.kind === "group" ? people.groupPicked(t.key, t.title) : people.person(t.key).standing !== "hidden");
  if (!t || !allowed) throw new SettingError("That thread is not on the Texts screen.");
  const again = getDb().prepare("SELECT id FROM texts_sends WHERE form_id = ?").get(input.formId) as { id: number } | undefined;
  if (again) return { id: again.id, done: Promise.resolve() };
  const id = record("reply", t.key, text, input.formId, input.by, now);
  return { id, done: start(id, target(t), text) };
}

// A text to Josh's own number: the urgent alert, nothing on tomorrow's schedule (CC17), or the sweep's summary and its answer to his commands.
const SELF = {
  alert: { feature: "urgent_texts", label: "Urgent text alert", what: "The alert" },
  crew: { feature: "crew_check", label: "Crew schedule check", what: "The text about tomorrow's schedule" },
  summary: { feature: "text_approvals", label: "Summary by text", what: "The summary or an answer to your commands" },
} as const;
export async function sendToSelf(text: string, now: Date = new Date(), why: keyof typeof SELF = "alert"): Promise<SendState | null> {
  const mine = myKey();
  if (!mine || !featureOn(SELF[why].feature)) return null;
  const problemKey = why === "alert" ? "texts:self" : `texts:self:${why}`;
  const problem = (reason: string) =>
    raiseProblem({ key: problemKey, label: SELF[why].label, reason: `${SELF[why].what} to your own number was not sent. ${reason}`, linkHref: "/settings#texts", linkLabel: "Open Settings" });
  let id: number;
  try {
    id = record("self", mine, text, `self-${randomUUID()}`, why, now);
  } catch (e) {
    if (!(e instanceof SettingError)) throw e;
    problem(e.message);
    return "failed";
  }
  await start(id, { guids: [], group: false, handle: address(mine), services: ["iMessage", "SMS"] }, text);
  live().words.delete(id);
  const r = getSend(id)!;
  if (r.state === "sent") clearProblem(problemKey);
  else problem(r.reason);
  return r.state;
}

// Attempts with no answer: the app stopped in the middle, or Messages was slow. Looks for the text in
// Messages and says what happened. It never sends again.
export async function resolveSends(now: Date = new Date()): Promise<void> {
  if (!["send_replies", "urgent_texts", "text_approvals", "crew_check"].some(featureOn)) return;
  const rows = getDb().prepare(`SELECT ${COLUMNS} FROM texts_sends WHERE state IN ('sending', 'unsure')`).all() as SendRow[];
  for (const r of rows) {
    const age = now.getTime() - new Date(r.at).getTime();
    if (live().running.has(r.id) || (r.state === "unsure" && age > 3_600_000)) continue;
    const t = getThread(r.key);
    const to = { guids: t?.guids ?? [], handle: r.key.startsWith("g:") ? "" : address(r.key) };
    try {
      const state = await confirmText(to, r.digest, Math.floor(new Date(r.at).getTime() / 1000) * 1000 - 1000);
      if (state === "sent") finish(r.id, "sent", "");
      else if (state === "failed") finish(r.id, "failed", say("error"));
      else if (r.state === "sending") finish(r.id, "unsure", say("stopped"));
    } catch (e) {
      if (!(e instanceof ScriptError)) throw e;
      if (r.state === "sending") finish(r.id, "unsure", say("stopped"));
    }
  }
}

// Whether these are words Command Center itself texted to his number, so they are never read as a command.
export function isOwnText(text: string): boolean {
  return !!getDb().prepare("SELECT 1 FROM texts_sends WHERE purpose = 'self' AND digest = ?").get(digestOf(text));
}
export function resetSendsForTest(): void {
  g.__ccSends = undefined;
}
