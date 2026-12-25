import { getDb } from "@/lib/db";
import { nowEastern, todayEastern } from "@/lib/kanban/time";
import { ClaudeError } from "@/lib/claude/run";
import { SettingError } from "@/lib/assistant/settings";
import { GoogleError } from "@/lib/mail/api";
import { openTimes } from "@/lib/mail/calendar";
import { mailThread, myMailAddress } from "@/lib/mail/read";
import { draftReply } from "@/lib/mail/send";
import { finishNeedsYou, updateNeedsYou } from "@/lib/needs/store";
import { Directory } from "@/lib/texts/people";
import { readMessages, ScriptError, type Message } from "@/lib/texts/script";
import { getSend, sendReply } from "@/lib/texts/send";
import { getThread } from "@/lib/texts/store";
import { openConversation, type Conversation } from "./collect";
import { writeEmailReply, writeExtraWork } from "./claude";
import { getItem, isOpen, needsOf, updateItem, type SweepItem } from "./items";
import { examples, saveExample } from "./learn";

// Sending a draft Josh approved, by text, in the app, or by a kind he switched on (CC15 spec sections 2
// and 3), and the two buttons that ask Claude to write something.

export type SendOutcome =
  | { kind: "sent" }
  | { kind: "held"; why: string } // the thread changed since the draft was made
  | { kind: "not"; why: string };

// One attempt at a time per item, so "1 1", a double press, or the app and a text at once send one reply.
const g = globalThis as unknown as { __ccSweepSending?: Set<number> };
const busy = (): Set<number> => (g.__ccSweepSending ??= new Set());

async function newest(thread: string): Promise<Message[]> {
  const t = getThread(thread);
  if (!t) return [];
  return ((await readMessages([{ key: t.key, guids: t.guids }], 30, new Directory().leftOutKeys()))[t.key] ?? []).filter((m) => m.kind === "text");
}

export async function sendDraft(id: number, text: string | null, by: string, now: Date = new Date()): Promise<SendOutcome> {
  if (busy().has(id)) return { kind: "not", why: "it is being sent" };
  busy().add(id);
  try {
    return await attempt(id, text, by, now);
  } finally {
    busy().delete(id);
  }
}

async function attempt(id: number, text: string | null, by: string, now: Date): Promise<SendOutcome> {
  const item = getItem(id);
  if (!item || !isOpen(item)) return { kind: "not", why: "it is already closed" };
  const needs = needsOf(item)!;
  if (item.channel !== "text") return { kind: "not", why: "it is an email. Press Draft reply in Command Center" };
  if (!item.draft || item.kind === "extra") return { kind: "not", why: "it has no reply to send" };
  const words = (text ?? needs.draft ?? item.draft).replace(/\r\n?/g, "\n").trim();
  if (!words) return { kind: "not", why: "the reply is empty" };

  let after: Message[];
  try {
    after = (await newest(item.thread)).filter((m) => m.row > Number(item.upto));
  } catch (e) {
    if (!(e instanceof ScriptError)) throw e;
    return { kind: "not", why: "Messages could not be read, so it was not checked for newer messages" };
  }
  if (after.length) {
    // Shown on the item, so approving it again is a decision about the thread as it is now.
    const last = after[after.length - 1];
    updateItem(id, { upto: String(Math.max(...after.map((m) => m.row))), draft: item.draft });
    const said = (last.text || "a photo or file").slice(0, 200);
    const why = last.mine ? `you already wrote "${said}"` : `they wrote again: "${said}"`;
    updateNeedsYou(needs.id, { detail: `Held, because ${last.mine ? "you wrote to them yourself since" : "they wrote again since"}. Read it, then send if it still fits`, messageText: said, draft: words });
    return { kind: "held", why };
  }

  const tries = (getDb().prepare("SELECT count(*) AS n FROM texts_sends WHERE form_id LIKE ?").get(`sweep-item-${id}-%`) as { n: number }).n;
  let sent: { id: number; done: Promise<void> };
  try {
    sent = sendReply({ key: item.thread, text: words, formId: `sweep-item-${id}-${tries + 1}`, by }, now);
  } catch (e) {
    if (!(e instanceof SettingError)) throw e;
    return { kind: "not", why: lower(e.message) };
  }
  await sent.done;
  const r = getSend(sent.id)!;
  if (r.state !== "sent") {
    updateNeedsYou(needs.id, { detail: `Not sent. ${r.reason}`, draft: words });
    return { kind: "not", why: lower(r.reason) };
  }
  finishNeedsYou(needs.id, by.startsWith("auto:") ? "app" : by, nowEastern(now));
  if (!by.startsWith("auto:")) saveExample(item.replyKind, same(words, item.draft) ? "kept" : "edited", item.draft, words, now);
  return { kind: "sent" };
}

const same = (a: string, b: string) => a.replace(/\s+/g, " ").trim() === b.replace(/\s+/g, " ").trim();
const lower = (s: string) => `${s.slice(0, 1).toLowerCase()}${s.slice(1)}`.replace(/\.$/, "");

// ---- Buttons that ask Claude --------------------------------------------------------------------------------

async function pressed(id: number, work: (item: SweepItem, c: Conversation) => Promise<string>): Promise<string> {
  if (busy().has(id)) throw new SettingError("It is being written.");
  busy().add(id);
  try {
    const item = getItem(id);
    if (!item || !isOpen(item)) throw new SettingError("That item is already closed.");
    const c = await openConversation(item.channel, item.thread);
    if (!c) throw new SettingError("That conversation can no longer be read.");
    return await work(item, c);
  } catch (e) {
    if (e instanceof ClaudeError || e instanceof GoogleError) throw new SettingError(e.message);
    if (e instanceof ScriptError) throw new SettingError("Messages cannot be read right now. The Problems screen says why.");
    throw e;
  } finally {
    busy().delete(id);
  }
}

const without = (item: SweepItem, run: string) => needsOf(item)!.actions.filter((a) => !(a.kind === "run" && a.run === run));

// Draft reply: one Gmail draft in that thread. The button goes away with it, so there is only ever one.
export function draftEmail(id: number, now: Date = new Date()): Promise<string> {
  return pressed(id, async (item, c) => {
    if (item.channel !== "email") throw new SettingError("That is a text, not an email.");
    const times = item.kind === "lead" ? await openTimes(todayEastern(now)).catch(() => []) : [];
    const body = await writeEmailReply(c, times.map((t) => t.replace("T", " ")), examples());
    const t = await mailThread(item.thread, await myMailAddress());
    const last = t.messages.filter((m) => !m.mine).pop();
    if (!last) throw new SettingError("Nobody else has written in that email, so there is nobody to answer.");
    await draftReply(last, item.thread, body);
    updateNeedsYou(needsOf(item)!.id, { detail: `A draft is in Gmail, in "${last.subject}". Read it and send it from there`, actions: without(item, "sweep-draft") });
    return "The draft is in Gmail. Nothing was sent.";
  });
}

// Prepare it: words for Josh to change and copy. They stay on the item.
export function prepareIt(id: number): Promise<string> {
  return pressed(id, async (item, c) => {
    if (item.kind !== "extra") throw new SettingError("There is nothing to prepare for that one.");
    const text = await writeExtraWork(c, item.data.extra ?? "change_order");
    updateNeedsYou(needsOf(item)!.id, { draft: text, actions: without(item, "sweep-prepare") });
    return "Ready to copy. Check it first: anything not stated says [to fill in].";
  });
}
