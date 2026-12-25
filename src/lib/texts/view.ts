import { featureOn } from "@/lib/assistant/features";
import { sentThreads } from "@/lib/feeds/gmail";
import { latestLookup, getMark } from "@/lib/phone/store";
import { VERDICT_LABEL } from "@/lib/phone/view";
import type { Verdict } from "@/lib/phone/scoring";
import type { Role } from "@/lib/users";
import { address, handleKey, showKey, usDigits } from "./keys";
import { mergeChats } from "./follow";
import { canAskEzBinder, Directory, type Person } from "./people";
import { readMessages, scanChats, ScriptError, searchMessages, type Message } from "./script";
import { lastReply } from "./send";
import { getThread, listMarks, listMissedCalls, listThreads, type Mark, type MissedCall, type Thread } from "./store";
import { myKey } from "./settings";
import { lengthLabel, openVoicemails, wordsOf, type SavedVoicemail } from "./voicemail";

// What the Texts and Missed calls screens show. Josh only (CC14 spec section 1). Who may be shown is
// decided again here, on every view, so someone just marked personal or left out is gone at once even
// if the last look at Messages still had them. Words are read live and passed straight to the screen.

export const mayUseTexts = (role: Role | null | undefined) => role === "josh";

const DAY = 86_400_000;
const HANDLED_DAYS = 7;

export type Row = {
  key: string;
  kind: Thread["kind"];
  name: string;
  number: string;
  role: string;
  job: string;
  lastAt: string;
  waitSince: string | null;
  unread: number;
  wait: Thread["wait"];
  reason: string;
  preview: string;
};

function groupName(t: { title: string; people: string[] }, people: Directory): string {
  return t.title || t.people.map((k) => people.person(k).name).join(", ") || "Group chat";
}

function toRow(t: Thread, people: Directory): Row | null {
  const group = t.kind === "group";
  if (group ? !people.groupPicked(t.key, t.title) : people.person(t.key).standing !== t.kind) return null;
  const who = group ? null : people.person(t.key);
  return {
    key: t.key,
    kind: t.kind,
    name: who ? (t.kind === "unknown" ? "Unknown" : who.name) : groupName(t, people),
    number: who ? showKey(t.key) : `${t.people.length + 1} people`,
    role: who?.role ?? "Group",
    job: who?.jobs.map((j) => j.name).join(", ") ?? "",
    lastAt: t.lastAt,
    waitSince: t.waitSince,
    unread: t.unread,
    wait: t.wait,
    reason: t.reason,
    preview: "",
  };
}

function inWords(m: Message | undefined): string {
  if (!m) return "";
  const what = m.text || (m.files?.length ? m.files.map((f) => f.name || "Attachment").join(", ") : "Attachment or app message");
  return m.mine ? `You: ${what}` : what;
}

const plainReason = (e: unknown): string => {
  if (!(e instanceof ScriptError)) throw e;
  return e.kind === "not_installed"
    ? "This is not the installed copy, so there are no texts to show."
    : "Messages cannot be read right now. The Problems screen says why.";
};

export type TextsView = {
  rows: Row[];
  unknown: Row[];
  waitingYou: Row[];
  waitingThem: Row[];
  handled: Row[];
  unreadThreads: number;
  problem: string | null;
};

const byWait = (a: Row, b: Row) => new Date(a.waitSince!).getTime() - new Date(b.waitSince!).getTime();

export async function textsView(q = "", now: Date = new Date()): Promise<TextsView> {
  const people = new Directory();
  const threads = listThreads();
  let rows = threads.map((t) => toRow(t, people)).filter((r): r is Row => !!r);
  let problem: string | null = null;
  const readable = (list: Row[]) => list.filter((r) => r.kind !== "unknown").map((r) => ({ key: r.key, guids: threads.find((t) => t.key === r.key)!.guids }));
  const query = q.trim();
  try {
    if (query) {
      const low = query.toLowerCase();
      const digits = query.replace(/\D/g, "");
      const hits = await searchMessages(readable(rows), query, now.getTime() - 365 * DAY, people.leftOutKeys());
      rows = rows.filter((r) => {
        if (hits[r.key]) r.preview = clip(hits[r.key].text, low);
        return hits[r.key] || `${r.name} ${r.job} ${r.role}`.toLowerCase().includes(low) || (digits.length >= 3 && r.key.includes(digits));
      });
    }
    const last = await readMessages(readable(rows.filter((r) => !r.preview)), 6, people.leftOutKeys());
    for (const r of rows) r.preview ||= inWords(last[r.key]?.filter((m) => m.kind === "text").pop()).slice(0, 160);
  } catch (e) {
    problem = plainReason(e);
  }
  const work = rows.filter((r) => r.kind !== "unknown");
  return {
    rows: work,
    unknown: rows.filter((r) => r.kind === "unknown"),
    waitingYou: work.filter((r) => r.wait === "you").sort(byWait),
    waitingThem: work.filter((r) => r.wait === "them").sort(byWait),
    handled: work.filter((r) => r.wait === "none" && now.getTime() - new Date(r.lastAt).getTime() < HANDLED_DAYS * DAY),
    unreadThreads: work.filter((r) => r.unread > 0).length,
    problem,
  };
}

// The part of a long message around the words searched for.
function clip(text: string, low: string): string {
  const at = Math.max(0, text.toLowerCase().indexOf(low) - 40);
  return `${at ? "…" : ""}${text.slice(at, at + 160)}`;
}

export function waitingCount(): number {
  const people = new Directory();
  return listThreads().filter((t) => t.wait === "you" && toRow(t, people)).length;
}

// ---- One thread ----------------------------------------------------------------------------------------

export type Bubble = { row: number; at: number; mine: boolean; from: string; text: string; files: { name: string; type: string }[]; note: string; reactions: string[] };
export type ThreadView = {
  row: Row;
  who: Person | null;
  addresses: string[];
  bubbles: Bubble[];
  problem: string | null;
  mark: Mark | null;
  canSend: boolean;
  canAdd: boolean; // EZ Binder has nobody with this number
  last: ReturnType<typeof lastReply>;
};

export async function threadView(key: string): Promise<ThreadView | null> {
  const t = getThread(key);
  const people = new Directory();
  const row = t && toRow(t, people);
  if (!t || !row) return null;
  let bubbles: Bubble[] = [];
  let problem: string | null = null;
  try {
    bubbles = toBubbles((await readMessages([{ key, guids: t.guids }], 100, people.leftOutKeys()))[key] ?? [], t.kind === "group", people);
  } catch (e) {
    problem = plainReason(e);
  }
  const who = t.kind === "group" ? null : people.person(key);
  return {
    row,
    who,
    addresses: t.kind === "group" ? t.people.map(address) : [address(key)],
    bubbles,
    problem,
    mark: listMarks().find((m) => m.key === key)?.mark ?? null,
    canSend: featureOn("send_replies"),
    canAdd: who?.standing === "work" && who.inEzBinder === false && canAskEzBinder(),
    last: lastReply(key),
  };
}

function toBubbles(messages: Message[], group: boolean, people: Directory): Bubble[] {
  const nameOf = (from: string) => {
    const k = handleKey(from);
    return k ? people.person(k).name : from;
  };
  const reactions = new Map<string, Map<string, string>>();
  for (const m of messages) {
    if (m.kind !== "reaction" || !m.target) continue;
    const who = m.mine ? "You" : group ? nameOf(m.from) : "They";
    const on = reactions.get(m.target) ?? new Map<string, string>();
    if (m.removed) on.delete(who);
    else on.set(who, `${who} ${m.reaction} this`);
    reactions.set(m.target, on);
  }
  return messages
    .filter((m) => m.kind !== "reaction")
    .map((m) => ({
      row: m.row,
      at: m.at,
      mine: m.mine,
      from: m.mine ? "You" : group ? nameOf(m.from) : "",
      text: m.kind === "unsent" ? "" : m.text || (m.files?.length ? "" : "Attachment or app message"),
      files: m.files ?? [],
      note: m.kind === "unsent" ? "Unsent" : [m.edited ? "Edited" : "", m.failed ? "Not delivered" : ""].filter(Boolean).join(" · "),
      reactions: [...(reactions.get(m.guid)?.values() ?? [])],
    }));
}

// ---- Group chats to pick from, and what is hidden ----------------------------------------------------------

export type GroupRow = { key: string; name: string; members: string; lastAt: number; picked: boolean; byName: boolean };
export async function groupsView(now: Date = new Date()): Promise<{ groups: GroupRow[]; problem: string | null }> {
  const people = new Directory();
  const marks = new Map(listMarks().map((m) => [m.key, m.mark]));
  try {
    const chats = (await scanChats(now.getTime(), now.getTime())).filter((c) => c.group);
    const groups = mergeChats(chats, myKey()).map((c) => {
      const members = c.people.filter((k) => !people.isLeftOut(k)).map((k) => people.person(k).name);
      const picked = people.groupPicked(c.key, c.name);
      return { key: c.key, name: c.name || "No name", members: members.join(", "), lastAt: c.lastAt, picked, byName: picked && marks.get(c.key) !== "group" };
    });
    return { groups: groups.sort((a, b) => Number(b.picked) - Number(a.picked) || b.lastAt - a.lastAt).slice(0, 60), problem: null };
  } catch (e) {
    return { groups: [], problem: plainReason(e) };
  }
}

export const hiddenList = () => listMarks().filter((m) => m.mark === "personal" || m.mark === "spam").map((m) => ({ ...m, number: showKey(m.key) }));

// ---- Missed calls -------------------------------------------------------------------------------------------

export type CallRow = {
  key: string;
  kind: "work" | "unknown";
  name: string;
  number: string;
  at: string;
  count: number;
  job: string;
  lastText: string;
  lastEmail: { subject: string; at: string } | null;
  phone: string | null; // 10 digits, when it can be looked up
  lookup: string | null;
  hasThread: boolean;
  voicemails: { id: number; at: string; length: string; words: string }[];
};

// The missed calls, each with its voicemail beside it, and voicemails whose call is not on the list.
type Listed = MissedCall & { mails: SavedVoicemail[] };
function listed(now: Date, people: Directory): Listed[] {
  const calls = featureOn("missed_calls") ? listMissedCalls().filter((c) => people.person(c.key).standing === c.kind) : [];
  const mails = openVoicemails(now);
  const rows: Listed[] = calls.map((c) => ({ ...c, mails: mails.filter((v) => v.key === c.key) }));
  for (const v of mails) {
    if (calls.some((c) => c.key === v.key)) continue;
    const row = v.key ? rows.find((r) => r.key === v.key) : undefined;
    if (row) {
      row.mails.push(v);
      row.at = v.at;
    } else rows.push({ key: v.key || `v:${v.id}`, kind: v.key && people.person(v.key).standing === "work" ? "work" : "unknown", callId: 0, at: v.at, count: 0, mails: [v] });
  }
  return rows.sort((a, b) => new Date(b.at).getTime() - new Date(a.at).getTime());
}

export async function missedCallsView(now: Date = new Date()): Promise<CallRow[]> {
  const people = new Directory();
  const calls = listed(now, people);
  const textsOn = featureOn("texts");
  const threads = textsOn ? calls.map((c) => getThread(c.key)).filter((t): t is Thread => !!t) : [];
  let words: Record<string, Message[]> = {};
  try {
    words = await readMessages(threads.map((t) => ({ key: t.key, guids: t.guids })), 6, []);
  } catch (e) {
    plainReason(e); // the list still shows, without the last text
  }
  let said: Record<string, string> = {};
  try {
    said = await wordsOf(calls.flatMap((c) => c.mails));
  } catch (e) {
    plainReason(e); // the list still shows, without what was said
  }
  const emails = sentThreads(now);
  return calls.map((c) => {
    const who = people.person(c.key);
    const phone = usDigits(c.key);
    const mail = emails.filter((m) => who.emails.includes(m.to.toLowerCase())).sort((a, b) => new Date(b.lastMessageAt).getTime() - new Date(a.lastMessageAt).getTime())[0];
    const mark = phone ? getMark(phone) : null;
    const found = phone && c.kind === "unknown" ? latestLookup(phone) : null;
    return {
      key: c.key,
      kind: c.kind,
      name: c.kind === "unknown" ? "Unknown" : who.name,
      number: c.key.startsWith("v:") ? "No caller ID" : showKey(c.key),
      at: c.at,
      count: c.count,
      job: who.jobs.map((j) => j.name).join(", "),
      lastText: inWords(words[c.key]?.filter((m) => m.kind === "text").pop()).slice(0, 160),
      lastEmail: mail ? { subject: mail.subject, at: mail.lastMessageAt } : null,
      phone,
      lookup: mark ? `Marked ${mark.label}` : found ? [VERDICT_LABEL[found.verdict as Verdict], String(found.detail.callerName ?? "")].filter(Boolean).join(" · ") : null,
      hasThread: textsOn && !!getThread(c.key),
      voicemails: c.mails.map((v) => ({ id: v.id, at: v.at, length: lengthLabel(v.seconds), words: said[v.id] ?? "" })),
    };
  });
}

export function missedCallsCount(): number {
  return listed(new Date(), new Directory()).length;
}
