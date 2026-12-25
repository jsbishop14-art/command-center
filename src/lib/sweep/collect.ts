import { getDb } from "@/lib/db";
import { getSetting } from "@/lib/kanban/state";
import { nowEastern } from "@/lib/kanban/time";
import { featureOn } from "@/lib/assistant/features";
import { mailReady, mailSince, mailThread, myMailAddress, type MailThread } from "@/lib/mail/read";
import { allowedAddress } from "@/lib/mail/send";
import { latestLookup } from "@/lib/phone/store";
import { followTexts } from "@/lib/texts/follow";
import { handleKey, usDigits } from "@/lib/texts/keys";
import { Directory } from "@/lib/texts/people";
import { isAck, isReactionText } from "@/lib/texts/rules";
import { readMessages, type Message } from "@/lib/texts/script";
import { listThreads, type Thread } from "@/lib/texts/store";
import { allVoicemails, followVoicemails, wordsOf, type SavedVoicemail } from "@/lib/texts/voicemail";
import { dropMail, dropText, mentionsTime, newWords, settledByCode, type Dropped } from "./filter";

// Gathers what is new since the last run and settles by code whatever it can (CC15 spec section 1). Only
// people Josh lets Command Center read are in here at all: the leave-out list, people marked personal and
// spam are gone before a word is read. Nothing in this file is written to a log.

export type Line = { id: string; at: number; mine: boolean; from: string; text: string; fresh: boolean };
export type Conversation = {
  channel: "text" | "email" | "voicemail";
  thread: string; // texts thread key, Gmail thread id, or v: and the person's key
  voicemail?: number; // the newest one, by the Mac's own number for it
  key: string; // the person, as in texts/keys.ts; a group has its own
  name: string;
  known: boolean; // somebody he works with, not a new number or address
  group: boolean;
  role: string;
  jobs: string[];
  subject: string | null;
  lines: Line[];
  upto: string; // the newest message: a row, or a Gmail message id
  seen: Seen[]; // to mark once it has been dealt with
};
export type Seen = { channel: "text" | "email" | "voicemail"; ref: string; upto: number };

export type Collected = {
  ask: Conversation[]; // for Claude
  settled: Seen[]; // code dealt with these
  spamByLookup: { key: string; voicemail?: number }[]; // Phone lookup already calls them a telemarketer
  dropped: Partial<Record<Dropped | "ack", number>>;
};

const DAY = 86_400_000;
export const FIRST_RUN_DAYS = 60;
export const MAX_BATCH = 60; // conversations in one call to Claude
const CONTEXT = 6;
const MOST_LINES = 14;

export const FIRST_DONE = "sweep_first_done_at";
export const MAIL_SINCE = "sweep_mail_since";

// ---- One text thread or email thread ----------------------------------------------------------------------

// Messages with no words for Claude: only what Josh or they did not write to each other.
function textLines(messages: Message[], cursor: number, floor: number, nameOf: (from: string) => string, count: (d: Dropped) => void): Line[] {
  const out: Line[] = [];
  for (const m of messages) {
    if (m.kind !== "text" || m.failed || isReactionText(m.text)) continue;
    const fresh = m.row > cursor && m.at >= floor;
    const drop = dropText(m.text, m.mine);
    if (drop) {
      if (fresh) count(drop);
      continue;
    }
    const files = m.files?.length ? `[${m.files.length} photo or file${m.files.length === 1 ? "" : "s"}]` : "";
    const text = [m.text, files].filter(Boolean).join(" ");
    if (text) out.push({ id: String(m.row), at: m.at, mine: m.mine, from: m.mine ? "me" : nameOf(m.from), text, fresh });
  }
  return trim(out);
}

// The new messages and a few before them.
function trim(lines: Line[]): Line[] {
  const first = lines.findIndex((l) => l.fresh);
  return first < 0 ? lines : lines.slice(Math.max(0, first - CONTEXT)).slice(-(CONTEXT + MOST_LINES));
}

// When everything new is from Josh, only a promise or a time could matter.
const PROMISE = /\b(i'?ll|i will|we'?ll|we will|i'?m going to|let me|i can (get|send|have|be|come|check|do)|will (do|send|get|call|check|have|be|swing|stop|come|let))\b/i;
function nothingInOwnWords(lines: Line[]): boolean {
  const fresh = lines.filter((l) => l.fresh);
  if (fresh.some((l) => !l.mine)) return false;
  if (featureOn("promises") && fresh.some((l) => PROMISE.test(l.text))) return false;
  const answered = lines.slice(-4).some((l) => mentionsTime(l.text));
  return !(featureOn("appointments") && answered);
}

const settled = (lines: Line[]) => !lines.some((l) => l.fresh) || settledByCode(lines) || nothingInOwnWords(lines);

// ---- Everything new ------------------------------------------------------------------------------------------

export async function collect(now: Date): Promise<Collected> {
  const firstDone = getSetting(FIRST_DONE);
  const oldest = now.getTime() - FIRST_RUN_DAYS * DAY;
  // After the first run, a thread seen for the first time (somebody just marked work) brings only what came
  // since then, and the day before: a text can reach the Mac later than its own time says.
  const newFloor = firstDone ? Math.max(oldest, new Date(firstDone).getTime() - DAY) : oldest;
  const out: Collected = { ask: [], settled: [], spamByLookup: [], dropped: {} };
  const count = (d: Dropped | "ack") => (out.dropped[d] = (out.dropped[d] ?? 0) + 1);
  const people = new Directory();
  if (featureOn("texts")) await fromTexts(now, { known: oldest, first: newFloor }, people, out, count, !firstDone);
  if (featureOn("voicemail")) await fromVoicemail(now, newFloor, people, out, count);
  if (mailReady()) await fromMail(newFloor, people, out, count);
  out.ask.sort((a, b) => a.lines[a.lines.length - 1].at - b.lines[b.lines.length - 1].at);
  return out;
}

async function fromTexts(now: Date, floors: { known: number; first: number }, people: Directory, out: Collected, count: (d: Dropped | "ack") => void, first: boolean): Promise<void> {
  await followTexts(now);
  const cursors = new Map((getDb().prepare("SELECT ref, upto FROM sweep_seen WHERE channel = 'text'").all() as { ref: string; upto: number }[]).map((r) => [r.ref, r.upto]));
  const allowed = (t: Thread) => (t.kind === "group" ? people.groupPicked(t.key, t.title) : people.person(t.key).standing !== "hidden");
  const recent = listThreads().filter((t) => allowed(t) && new Date(t.lastAt).getTime() >= floors.known);
  const words = await readMessages(recent.map((t) => ({ key: t.key, guids: t.guids })), first ? 200 : 40, people.leftOutKeys());
  for (const t of recent) {
    const messages = words[t.key] ?? [];
    const cursor = cursors.get(t.key) ?? 0;
    const floor = cursor ? floors.known : floors.first;
    const upto = Math.max(cursor, ...messages.map((m) => m.row));
    if (upto === cursor) continue;
    const seen: Seen = { channel: "text", ref: t.key, upto };
    const group = t.kind === "group";
    const who = group ? null : people.person(t.key);
    const ten = usDigits(t.key);
    // Phone lookup already said what this number is. Only a stored answer: looking up costs money.
    if (t.kind === "unknown" && !messages.some((m) => m.mine) && ten && latestLookup(ten)?.verdict === "telemarketer") {
      out.spamByLookup.push({ key: t.key });
      out.settled.push(seen);
      continue;
    }
    const nameOf = (from: string) => {
      const k = handleKey(from);
      return k ? people.person(k).name : "them";
    };
    const lines = textLines(messages, cursor, floor, nameOf, count);
    if (settled(lines)) {
      if (lines.some((l) => l.fresh && isAck(l.text))) count("ack");
      out.settled.push(seen);
      continue;
    }
    out.ask.push({
      channel: "text",
      thread: t.key,
      key: t.key,
      name: who ? who.name : t.title || "Group chat",
      known: group || who!.standing === "work",
      group,
      role: who?.role ?? "Group",
      jobs: who?.jobs.map((j) => j.name) ?? [],
      subject: null,
      lines,
      upto: String(upto),
      seen: [seen],
    });
  }
}

// Voicemails, by the same rules as texts: nobody left out, personal or spam, and code decides before a word
// is read whether there is anything to ask. One with no caller ID stays on Missed calls only.
const WAIT_FOR_WORDS = DAY;
async function fromVoicemail(now: Date, floor: number, people: Directory, out: Collected, count: (d: Dropped | "ack") => void): Promise<void> {
  await followVoicemails(now);
  const done = new Set((getDb().prepare("SELECT ref FROM sweep_seen WHERE channel = 'voicemail'").all() as { ref: string }[]).map((r) => r.ref));
  const seenOf = (v: SavedVoicemail): Seen => ({ channel: "voicemail", ref: String(v.id), upto: 0 });
  const by = new Map<string, SavedVoicemail[]>();
  for (const v of allVoicemails()) {
    if (done.has(String(v.id))) continue;
    const at = new Date(v.at).getTime();
    const who = v.key ? people.person(v.key) : null;
    const ten = usDigits(v.key);
    if (!who || who.standing === "hidden" || at < floor || v.doneAt) out.settled.push(seenOf(v));
    else if (who.standing === "unknown" && ten && latestLookup(ten)?.verdict === "telemarketer") {
      out.spamByLookup.push({ key: v.key, voicemail: v.id });
      out.settled.push(seenOf(v));
    } else if (!v.words) {
      if (now.getTime() - at > WAIT_FOR_WORDS) out.settled.push(seenOf(v)); // it never got one: he still sees the voicemail
    } else by.set(v.key, [...(by.get(v.key) ?? []), v]);
  }
  const said = await wordsOf([...by.values()].flat());
  for (const [key, list] of by) {
    const lines: Line[] = [];
    for (const v of list) {
      const text = (said[v.id] ?? "").trim();
      const drop = text ? dropText(text) : null;
      if (drop) count(drop);
      else if (text) lines.push({ id: `v${v.id}`, at: new Date(v.at).getTime(), mine: false, from: "them", text, fresh: true });
    }
    if (settled(lines)) {
      out.settled.push(...list.map(seenOf));
      continue;
    }
    const who = people.person(key);
    const newest = list[list.length - 1].id;
    out.ask.push({
      channel: "voicemail", thread: `v:${key}`, voicemail: newest, key, name: who.name, known: who.standing === "work", group: false, role: who.role,
      jobs: who.jobs.map((j) => j.name), subject: null, lines: trim(lines), upto: String(newest), seen: list.map(seenOf),
    });
  }
}

async function fromMail(newFloor: number, people: Directory, out: Collected, count: (d: Dropped | "ack") => void): Promise<void> {
  const since = Number(getSetting(MAIL_SINCE) ?? newFloor);
  const done = new Set((getDb().prepare("SELECT ref FROM sweep_seen WHERE channel = 'email'").all() as { ref: string }[]).map((r) => r.ref));
  const fresh = (await mailSince(since)).filter((m) => !done.has(m.id));
  if (fresh.length === 0) return;
  const me = await myMailAddress();
  const ids = [...new Set(fresh.map((m) => m.threadId))];
  const isNew = new Set(fresh.map((m) => m.id));
  for (let i = 0; i < ids.length; i += 5) {
    for (const t of await Promise.all(ids.slice(i, i + 5).map((id) => mailThread(id, me)))) {
      const seen = t.messages.filter((m) => isNew.has(m.id)).map((m): Seen => ({ channel: "email", ref: m.id, upto: 0 }));
      const c = mailConversation(t, me, isNew, people, count);
      if (c) out.ask.push({ ...c, seen });
      else out.settled.push(...seen);
    }
  }
}

// One email thread as a conversation, or null when code settles it.
export function mailConversation(t: MailThread, me: string, isNew: Set<string>, people: Directory, count: (d: Dropped | "ack") => void = () => {}): Omit<Conversation, "seen"> | null {
  const own = new Set([me, allowedAddress("summary")]);
  const lines: Line[] = [];
  for (const m of t.messages) {
    const fresh = isNew.has(m.id);
    if (m.mine && m.to.every((a) => own.has(a))) continue; // a note, or Command Center's own summary, to himself
    if (!m.mine && people.person(`e:${m.from}`).standing === "hidden") continue;
    const said = newWords(m.body);
    const drop = m.mine ? dropText(said, true) : dropMail({ from: m.from, subject: m.subject, headers: m.headers, labels: m.labels }, said);
    if (drop) {
      if (fresh) count(drop);
      continue;
    }
    if (said) lines.push({ id: m.id, at: m.at, mine: m.mine, from: m.mine ? "me" : m.fromName || m.from, text: said, fresh });
  }
  const theirs = t.messages.filter((m) => !m.mine).pop();
  const address = theirs?.from ?? t.messages[0]?.to.find((a) => !own.has(a));
  if (!address) return null;
  const who = people.person(`e:${address}`);
  const kept = trim(lines);
  if (who.standing === "hidden" || settled(kept)) return null;
  return {
    channel: "email",
    thread: t.id,
    key: `e:${address}`,
    name: who.standing === "work" ? who.name : theirs?.fromName || address,
    known: who.standing === "work",
    group: false,
    role: who.role,
    jobs: who.jobs.map((j) => j.name),
    subject: t.messages[0]?.subject ?? "",
    lines: kept,
    upto: t.messages[t.messages.length - 1].id,
  };
}

// Again, for one conversation: what Draft reply and Prepare it work from.
export async function openConversation(channel: "text" | "email", thread: string): Promise<Conversation | null> {
  const people = new Directory();
  if (channel === "email") {
    const t = await mailThread(thread, await myMailAddress());
    const c = mailConversation(t, await myMailAddress(), new Set(t.messages.map((m) => m.id)), people);
    return c ? { ...c, seen: [] } : null;
  }
  if (thread.startsWith("v:")) {
    const key = thread.slice(2);
    const who = people.person(key);
    const list = allVoicemails().filter((v) => v.key === key && v.words);
    if (who.standing === "hidden" || list.length === 0) return null;
    const said = await wordsOf(list);
    const lines = list.flatMap((v): Line[] => (said[v.id] ? [{ id: `v${v.id}`, at: new Date(v.at).getTime(), mine: false, from: "them", text: said[v.id], fresh: true }] : []));
    return { channel: "voicemail", thread, voicemail: list[list.length - 1].id, key, name: who.name, known: who.standing === "work", group: false, role: who.role, jobs: who.jobs.map((j) => j.name), subject: null, lines: trim(lines), upto: "", seen: [] };
  }
  const t = listThreads().find((x) => x.key === thread);
  if (!t) return null;
  const messages = (await readMessages([{ key: t.key, guids: t.guids }], 30, people.leftOutKeys()))[t.key] ?? [];
  const who = t.kind === "group" ? null : people.person(t.key);
  if (who?.standing === "hidden") return null;
  const lines = textLines(messages, 0, 0, () => who?.name ?? "them", () => {});
  return {
    channel, thread, key: t.key, name: who?.name ?? (t.title || "Group chat"), known: who?.standing === "work", group: t.kind === "group", role: who?.role ?? "Group",
    jobs: who?.jobs.map((j) => j.name) ?? [], subject: null, lines, upto: String(Math.max(0, ...messages.map((m) => m.row))), seen: [],
  };
}

export function markSeen(list: Seen[], now: Date): void {
  const put = getDb().prepare(
    "INSERT INTO sweep_seen (channel, ref, upto, at) VALUES (@channel, @ref, @upto, @at) ON CONFLICT(channel, ref) DO UPDATE SET upto = max(upto, excluded.upto), at = excluded.at",
  );
  for (const s of list) put.run({ ...s, at: nowEastern(now) });
}
