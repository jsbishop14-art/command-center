import { getDb } from "@/lib/db";
import { nowEastern } from "@/lib/kanban/time";
import { featureOn, switchOn } from "@/lib/assistant/features";
import { linkTo } from "@/lib/links";
import { clearProblem, raiseProblem } from "@/lib/assistant/problems";
import { addNeedsYou, forgetMessageText, settleNeedsYou } from "@/lib/needs/store";
import { forgetHidden } from "@/lib/sweep/items";
import { handleKey } from "./keys";
import { askEzBinder, canAskEzBinder, Directory, refreshJobs } from "./people";
import { judge } from "./rules";
import { readCalls, readMessages, scanChats, ScriptError, type Message, type ScannedChat } from "./script";
import { resolveSends, sendToSelf } from "./send";
import { isUrgent, myKey, urgentHours } from "./settings";
import {
  ADD_SOURCE,
  doneCalls,
  dropThread,
  endWait,
  getMarks,
  getThread,
  listMissedCalls,
  listThreads,
  replaceMissedCalls,
  saveThread,
  URGENT_SOURCE,
  waitRef,
  type MissedCall,
  type Thread,
  type ThreadKind,
} from "./store";

// Follows Josh's texts and calls (CC14 spec sections 1 and 2). Runs on the Assistant's timer. Each
// part checks its own switch first, so with the switch off its database is never opened. All code, no
// Claude. Nothing here writes a message's words to a log.

const DAY = 86_400_000;
const RECENT_DAYS = 90; // how far back counts, unread and EZ Binder matching look
const UNKNOWN_DAYS = 30; // an unknown number older than this is not listed
const WAIT_DAYS = 60; // a question older than this is no longer "waiting"
const CALL_DAYS = 14;
const JUDGE_LAST = 40;

const eastern = (ms: number) => nowEastern(new Date(ms));

// Tells Josh in plain words why reading stopped. Everything already kept stays as it was, and the
// next look continues from the same place.
function readingFailed(key: string, what: string, e: unknown): void {
  if (!(e instanceof ScriptError)) throw e;
  if (e.kind === "busy" || e.kind === "not_installed") return;
  const reason = {
    no_access: `macOS does not let Command Center read ${what}. Settings, Assistant, Texts and calls has the step to allow it.`,
    missing: `${what} was not found on this Mac. Settings, Assistant, Texts and calls has the step to fix it.`,
    changed: `macOS changed how ${what} is stored (${e.detail}), so reading is stopped. Nothing is lost. It needs a Command Center update.`,
    failed: `${what} could not be read. It is tried again every 30 seconds.`,
  }[e.kind];
  raiseProblem({ key, label: "Texts and calls", reason, linkHref: "/settings#texts", linkLabel: "Open Settings" });
}

// ---- Threads -------------------------------------------------------------------------------------------

type Seen = Omit<ScannedChat, "guid" | "people"> & { key: string; guids: string[]; people: string[] };

// Messages keeps SMS and iMessage with one person as two conversations. Josh sees one.
export function mergeChats(chats: ScannedChat[], mine: string | null): Seen[] {
  const by = new Map<string, Seen>();
  for (const c of [...chats].sort((a, b) => b.lastAt - a.lastAt)) {
    const key = c.group ? `g:${c.guid}` : (handleKey(c.handle) ?? handleKey(c.people[0]));
    if (!key || key === mine) continue; // a short code, or his own number
    const had = by.get(key);
    if (!had) {
      const { guid, ...rest } = c;
      by.set(key, { ...rest, key, guids: [guid], people: c.group ? c.people.map(handleKey).filter((k): k is string => !!k && k !== mine) : [] });
      continue;
    }
    had.guids.push(c.guid);
    had.lastMineAt = Math.max(had.lastMineAt ?? 0, c.lastMineAt ?? 0) || null;
    had.lastRow = Math.max(had.lastRow, c.lastRow);
    had.unread += c.unread;
    had.edited ||= c.edited;
  }
  return [...by.values()];
}

const g = globalThis as unknown as { __ccTextsBusy?: Promise<void>; __ccTextsLookedAt?: number; __ccSelfChat?: SelfChat };

// Josh's conversation with himself, found on the way past. It is not one of his work texts: only
// sweep/commands.ts reads it, for his answers to the summary (CC15 spec section 2).
export type SelfChat = { guids: string[]; lastRow: number };
export const selfChat = (): SelfChat | null => g.__ccSelfChat ?? null;

// One look at a time. A second caller waits for its own fresh look, so a mark takes effect at once.
export async function followTexts(now: Date = new Date()): Promise<void> {
  while (g.__ccTextsBusy) await g.__ccTextsBusy.catch(() => {});
  const run = follow(now);
  g.__ccTextsBusy = run;
  try {
    await run;
  } finally {
    g.__ccTextsBusy = undefined;
  }
}

async function follow(now: Date): Promise<void> {
  if (!featureOn("texts")) return;
  const started = now.getTime();
  try {
    const chats = await scanChats(started - RECENT_DAYS * DAY, (g.__ccTextsLookedAt ?? started - DAY) - 60_000);
    const people = new Directory();
    const mine = myKey();
    const found = mergeChats(chats, mine);
    const own = mine ? chats.filter((c) => !c.group && handleKey(c.handle) === mine) : [];
    g.__ccSelfChat = own.length ? { guids: own.map((c) => c.guid), lastRow: Math.max(...own.map((c) => c.lastRow)) } : undefined;
    const keep: { c: Seen; kind: ThreadKind; old: Thread | null }[] = [];
    for (const c of found) {
      let kind: ThreadKind;
      if (c.group) {
        if (!people.groupPicked(c.key, c.name)) continue;
        kind = "group";
      } else {
        const standing = people.person(c.key).standing;
        if (standing === "hidden" || (standing === "unknown" && started - c.lastAt > UNKNOWN_DAYS * DAY)) continue;
        kind = standing;
      }
      keep.push({ c, kind, old: getThread(c.key) });
    }
    // Only conversations that may be read, and only those where something is new. An unknown
    // number's words are read when Josh opens it, not here.
    const fresh = keep.filter(({ c, kind, old }) => kind !== "unknown" && (!old || old.kind !== kind || c.lastRow > old.seenRow || c.edited));
    const words = await readMessages(fresh.map(({ c }) => ({ key: c.key, guids: c.guids })), JUDGE_LAST, people.leftOutKeys());

    getDb().transaction(() => {
      const kept = new Set(keep.map(({ c }) => c.key));
      for (const t of listThreads()) if (!kept.has(t.key)) dropThread(t.key);
      for (const { c, kind, old } of keep) {
        // What he pressed while this look was running (No reply needed) counts.
        const cur = getThread(c.key) ?? old;
        const base: Thread = {
          key: c.key,
          kind,
          guids: c.guids,
          title: c.group ? c.name : "",
          people: c.people,
          service: c.service,
          lastAt: eastern(c.lastAt),
          lastMineAt: c.lastMineAt ? eastern(c.lastMineAt) : null,
          unread: c.unread,
          wait: cur?.wait ?? "none",
          waitSince: cur?.waitSince ?? null,
          waitRow: cur?.waitRow ?? null,
          reason: cur?.reason ?? "",
          seenRow: cur?.seenRow ?? 0,
          dismissedRow: cur?.dismissedRow ?? null,
        };
        if (kind === "unknown") Object.assign(base, { wait: "none", waitSince: null, waitRow: null, reason: "" });
        else if (words[c.key]) Object.assign(base, decide(words[c.key], base.dismissedRow, started), { seenRow: c.lastRow });
        if (base.wait === "you" && started - new Date(base.waitSince!).getTime() > WAIT_DAYS * DAY) Object.assign(base, OLD);
        if (base.wait === "them" && started - new Date(base.waitSince!).getTime() > WAIT_DAYS * DAY) Object.assign(base, OLD);
        if (cur?.wait === "you" && (base.wait !== "you" || base.waitRow !== cur.waitRow)) endWait(c.key, cur.waitRow);
        saveThread(base);
      }
    })();
    forgetHidden((key) => people.person(key).standing === "hidden");
    g.__ccTextsLookedAt = started;
    clearProblem("texts:read");
  } catch (e) {
    readingFailed("texts:read", "Messages", e);
  }
}

const OLD = { wait: "none" as const, waitSince: null, waitRow: null, reason: `Older than ${WAIT_DAYS} days` };

// The rules, after what he already waved off. Only a new message brings a dismissed thread back.
function decide(messages: Message[], dismissedRow: number | null, _now: number): Pick<Thread, "wait" | "waitSince" | "waitRow" | "reason"> {
  const live = dismissedRow === null ? messages : messages.filter((m) => m.row > dismissedRow);
  if (dismissedRow !== null && !live.some((m) => m.kind === "text")) {
    return { wait: "none", waitSince: null, waitRow: null, reason: "No reply needed" };
  }
  const w = judge(live);
  return { wait: w.wait, waitSince: w.since === null ? null : eastern(w.since), waitRow: w.row, reason: w.reason };
}

// ---- Urgent -------------------------------------------------------------------------------------------

export async function urgentTexts(now: Date = new Date()): Promise<number> {
  if (!featureOn("texts") || !featureOn("urgent_texts")) return 0;
  const people = new Directory();
  let raised = 0;
  for (const t of listThreads()) {
    if (t.kind !== "work" || t.wait !== "you" || t.waitRow === null || !isUrgent(new Date(t.waitSince!), now)) continue;
    const who = people.person(t.key);
    const job = who.jobs.find((j) => j.active);
    if (who.standing !== "work" || !job) continue;
    if (getDb().prepare("SELECT 1 FROM texts_alerts WHERE key = ? AND wait_row = ?").get(t.key, t.waitRow)) continue;
    let quote = "";
    try {
      const said = (await readMessages([{ key: t.key, guids: t.guids }], JUDGE_LAST, []))[t.key] ?? [];
      quote = said.find((m) => m.row === t.waitRow)?.text ?? "";
    } catch (e) {
      if (!(e instanceof ScriptError)) throw e; // the alert goes out without the words
    }
    const hours = urgentHours();
    const waited = `${hours} hour${hours === 1 ? "" : "s"}`;
    // The alert is claimed before anything goes out, so one wait can never alert twice.
    const claimed = getDb().transaction(() => {
      const first = getDb().prepare("INSERT INTO texts_alerts (key, wait_row, at) VALUES (?, ?, ?) ON CONFLICT DO NOTHING").run(t.key, t.waitRow, nowEastern(now)).changes === 1;
      if (first && switchOn("needs_you")) {
        addNeedsYou({
          source: URGENT_SOURCE,
          sourceLabel: "Urgent text",
          ref: waitRef(t.key, t.waitRow!),
          title: `${who.name} has waited ${waited} for a reply`,
          job: job.name,
          onlyJosh: true,
          messageText: quote.slice(0, 500) || null,
          actions: [
            { kind: "link", label: "Open the text", href: `/texts?t=${encodeURIComponent(t.key)}` },
            { kind: "run", label: "No reply needed", run: "texts-no-reply" },
          ],
          at: nowEastern(now),
        });
      }
      return first;
    })();
    if (!claimed) continue;
    raised++;
    await sendToSelf(`Command Center: ${who.name} has waited ${waited} for a reply to a text.`, now);
  }
  return raised;
}

// For the touch screen: clients whose alert went out and who still wait.
export function urgentNow(): { key: string; name: string }[] {
  if (!featureOn("texts") || !featureOn("urgent_texts")) return [];
  const alerted = new Set((getDb().prepare("SELECT key, wait_row FROM texts_alerts").all() as { key: string; wait_row: number }[]).map((a) => waitRef(a.key, a.wait_row)));
  const waiting = listThreads().filter((t) => t.wait === "you" && t.waitRow !== null && alerted.has(waitRef(t.key, t.waitRow)));
  if (waiting.length === 0) return [];
  const people = new Directory();
  return waiting
    .map((t) => people.person(t.key))
    .filter((p) => p.standing === "work")
    .map((p) => ({ key: p.key, name: p.name }));
}

// ---- Missed calls ---------------------------------------------------------------------------------------

export async function followCalls(now: Date = new Date()): Promise<void> {
  if (!featureOn("missed_calls")) return;
  try {
    const calls = await readCalls(now.getTime() - CALL_DAYS * DAY);
    const people = new Directory();
    const done = doneCalls();
    const mine = myKey();
    const texted = new Map(listThreads().map((t) => [t.key, t.lastMineAt ? new Date(t.lastMineAt).getTime() : 0]));
    const open = new Map<string, MissedCall>();
    for (const c of calls) {
      const key = handleKey(c.handle); // null = no caller ID, so nobody to call back
      if (!key || key === mine) continue;
      if (c.made || c.answered) {
        open.delete(key); // they have spoken, or he tried
        continue;
      }
      if (c.at <= (texted.get(key) ?? 0) || c.id <= (done.get(key) ?? 0)) continue;
      const standing = people.person(key).standing;
      if (standing === "hidden") continue;
      open.set(key, { key, kind: standing, callId: c.id, at: eastern(c.at), count: (open.get(key)?.count ?? 0) + 1 });
    }
    replaceMissedCalls([...open.values()]);
    clearProblem("calls:read");
  } catch (e) {
    readingFailed("calls:read", "the call history", e);
  }
}

// ---- Work numbers EZ Binder does not have ---------------------------------------------------------------

// One item for each number he marked as work that EZ Binder does not know. Adding is his to approve on
// the thread. Asked once: a skipped item does not come back.
export function offerToAdd(): void {
  if (!featureOn("texts")) return;
  const people = new Directory();
  for (const [key, mark] of getMarks()) {
    if (mark !== "work" || !getThread(key)) continue;
    const who = people.person(key);
    if (who.inEzBinder === true) settleNeedsYou(ADD_SOURCE, key);
    if (who.inEzBinder !== false || !switchOn("needs_you")) continue;
    if (getDb().prepare("SELECT 1 FROM needs_you WHERE source = ? AND source_ref = ?").get(ADD_SOURCE, key)) continue;
    addNeedsYou({
      source: ADD_SOURCE,
      sourceLabel: "Texts",
      ref: key,
      title: `${who.name} is work but not in EZ Binder`,
      detail: "Add them as a lead or client, or open EZ Binder to add a sub or vendor.",
      onlyJosh: true,
      actions: [{ kind: "link", label: "Add them", href: `/texts?t=${encodeURIComponent(key)}#add` }, linkTo({ to: "ezbinder" })],
    });
  }
}

// Everyone recent he may be working with. People he keeps private are never asked about.
let askAgainAt = 0;
export async function matchPeople(now: Date = new Date()): Promise<void> {
  if (!(featureOn("texts") || featureOn("missed_calls")) || !canAskEzBinder() || now.getTime() < askAgainAt) return;
  const since = now.getTime() - RECENT_DAYS * DAY;
  const keys = [
    ...listMissedCalls().map((c) => c.key),
    ...listThreads().filter((t) => t.kind !== "group" && new Date(t.lastAt).getTime() > since).map((t) => t.key),
  ];
  try {
    await refreshJobs(now);
    await askEzBinder([...new Set(keys)], now);
  } catch (e) {
    askAgainAt = now.getTime() + 30 * 60_000; // EZ Binder did not answer: leave it alone for half an hour
    throw e;
  }
  // Someone just found is work now, not unknown. Look again at once, or their thread would be off the
  // screen until the next round.
  const people = new Directory();
  const changed = (t: { key: string; kind: string }) => t.kind !== "group" && people.person(t.key).standing !== t.kind;
  if (listThreads().some(changed)) await followTexts(now);
  if (listMissedCalls().some(changed)) await followCalls(now);
  offerToAdd();
}
export function resetMatchForTest(): void {
  askAgainAt = 0;
  g.__ccTextsLookedAt = undefined;
  g.__ccSelfChat = undefined;
}

// ---- The timer --------------------------------------------------------------------------------------------

export async function textsTick(now: Date = new Date()): Promise<void> {
  await followTexts(now);
  await followCalls(now);
  await resolveSends(now);
  await urgentTexts(now);
  forgetMessageText(now);
  await matchPeople(now);
}
