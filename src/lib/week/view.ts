import { getDb } from "@/lib/db";
import { nowEastern, todayEastern } from "@/lib/kanban/time";
import { daySyncedAt } from "@/lib/day/stops";
import { addDays, isWeekend } from "@/lib/ezbinder/dates";
import { getSyncState, listJobs, listTasks } from "@/lib/ezbinder/store";
import { connectorStatus } from "@/lib/ezconnector/state";
import { liveFeeds } from "@/lib/feeds/mode";
import { listFeeds } from "@/lib/feeds/store";
import { jobNamed } from "@/lib/jobs/named";
import { readableCalendars } from "@/lib/mail/calendar";
import { wordsOf, type JobText } from "@/lib/receipts/words";
import { findItems } from "@/lib/sweep/items";
import { eventId } from "@/lib/sweep/land";
import { whenLabel } from "@/lib/when";
import { ezReadAt, ezRows, WEEK_AHEAD } from "./ez";
import { joinWeek, sharedWork, signature, type Answer, type Ask, type Entry, type Item } from "./join";

// The one combined week (CC20): EZ Binder, Josh's two calendars and Christine's, 7 days from today, with the
// repeats joined by joinWeek. Home on the desktop and on the phone both draw this and nothing else. It is made
// from what was already read, so opening Home never waits for anything outside.

export type NoCrew = { jobId: string; jobName: string };
export type WeekDay = { date: string; items: Item[]; asks: Ask[]; noCrew: NoCrew[] };
export type Apart = { a: string; b: string; title: string; label: string }; // he said this is another thing
export type WeekView = { days: WeekDay[]; notices: string[]; apart: Record<string, Apart[]> };

const STALE = 2 * 3_600_000;
export const EZ_LABEL = "EZ Binder";

type EventRow = { calendar: string; id: string; label: string; title: string; place: string; start_at: string; end_at: string; all_day: number };

// ---- The jobs, for telling which one a calendar entry is about ------------------------------------------------

const usesConnector = (now: Date): boolean => {
  const [read, synced] = [ezReadAt(), getSyncState().lastSync];
  return !!read && (!synced || Date.parse(read) >= Date.parse(synced) || now.getTime() - Date.parse(read) < STALE);
};

function jobsKnown(connector: boolean): JobText[] {
  const texts = getDb().prepare("SELECT project_id AS id, name, number, client_name AS client, address FROM texts_jobs").all() as JobText[];
  const bare = (id: string, name: string): JobText => ({ id, name, number: "", client: "", address: "" });
  const seen = (getDb().prepare("SELECT DISTINCT job_id AS id, job_name AS name FROM week_ez WHERE job_id IS NOT NULL AND job_name != ''").all() as { id: string; name: string }[]).map((j) => bare(j.id, j.name));
  const stored = listJobs().map((j) => bare(j.jobId, j.name));
  const out = new Map<string, JobText>();
  // One row per name, under the id the schedule in use has for it.
  for (const j of connector ? [...texts, ...seen] : [...stored, ...texts]) {
    const name = j.name.trim().toLowerCase();
    const had = out.get(name);
    if (!had) out.set(name, j);
    else out.set(name, { ...had, number: had.number || j.number, client: had.client || j.client, address: had.address || j.address });
  }
  return [...out.values()];
}

const COMMON = new Set("house home kitchen bath bathroom remodel renovation addition pool build residence master guest garage porch deck roof condo office repair street road avenue drive lane court north south east west beach county city town permit client call visit meeting site delivery inspection framing electrical plumbing tile paint cabinets windows doors work team".split(" "));
// "Site visit, Riverwood" names one job by a word no other job has. Only on his work calendar.
function byOneWord(title: string, jobs: JobText[]): JobText | null {
  const said = new Set(wordsOf(title).filter((w) => w.length >= 4 && !COMMON.has(w)));
  const own = (j: JobText) => wordsOf(`${j.name} ${j.client}`).some((w) => said.has(w));
  const found = said.size ? jobs.filter(own) : [];
  return found.length === 1 ? found[0] : null;
}
const wordsFor = (j: JobText | null | undefined) => (j ? `${j.name} ${j.client} ${j.address}` : "");

// ---- The entries --------------------------------------------------------------------------------------------------

function between(from: string, to: string): string[] {
  const out: string[] = [];
  for (let d = from; d <= to; d = addDays(d, 1)) out.push(d);
  return out;
}

// The days an event is on. A day or longer: every day it touches. Midnight at the end is not another day.
export function daysOf(e: { start_at: string; end_at: string; all_day: number }): { date: string; start: string | null; end: string | null }[] {
  const [from, startTime] = [e.start_at.slice(0, 10), e.start_at.slice(11, 16)];
  const [endDay, endTime] = [e.end_at.slice(0, 10), e.end_at.slice(11, 16)];
  const until = endTime === "00:00" && endDay > from ? addDays(endDay, -1) : endDay;
  if (e.all_day) return between(from, until < from ? from : until).map((date) => ({ date, start: null, end: null }));
  if (Date.parse(e.end_at) - Date.parse(e.start_at) < 86_400_000 || until <= from) return [{ date: from, start: startTime, end: endTime }];
  return between(from, until).map((date) => (date === from ? { date, start: startTime, end: null } : { date, start: null, end: null }));
}

function calendarEntries(dates: string[], jobs: JobText[], made: Map<string, string>): Entry[] {
  const rows = getDb().prepare("SELECT calendar, id, label, title, place, start_at, end_at, all_day FROM day_events").all() as EventRow[];
  return rows.flatMap((r) => {
    const job = jobNamed(`${r.title} ${r.place}`, jobs) ?? jobNamed(r.title, jobs) ?? (r.place ? jobNamed(r.place, jobs) : null) ?? (r.calendar === "josh_work" ? byOneWord(r.title, jobs) : null);
    return daysOf(r)
      .filter((d) => dates.includes(d.date))
      .map((d): Entry => ({ id: `${r.calendar}:${r.id}@${d.date}`, source: r.calendar, label: r.label, ...d, title: r.title, place: r.place, jobId: job?.id ?? null, jobName: job?.name ?? "", jobWords: wordsFor(job), who: [], made: made.get(`event:${r.id}`) ?? null, kind: "" }));
  });
}

type Task = { id: string; kind: string; jobId: string | null; jobName: string; title: string; place: string; who: string[]; from: string; to: string; start: string | null; end: string | null };
function ezEntries(dates: string[], jobs: JobText[], made: Map<string, string>, connector: boolean): { entries: Entry[]; noCrew: Map<string, NoCrew[]> } {
  const names = new Map(jobs.map((j) => [j.id, j]));
  const stored = new Map(listJobs().map((j) => [j.jobId, j.name]));
  const tasks: Task[] = connector
    ? ezRows(dates[0], dates[dates.length - 1]).map((r) => ({ id: r.id, kind: r.kind, jobId: r.job_id, jobName: r.job_name || (r.job_id && names.get(r.job_id)?.name) || "", title: r.title, place: r.place, who: r.who ? r.who.split("\n") : [], from: r.from_date, to: r.to_date, start: r.start_time, end: r.end_time }))
    : listTasks().map((t) => ({ id: t.taskId, kind: t.kind === "inspection" ? "inspection" : "task", jobId: t.jobId, jobName: stored.get(t.jobId) ?? "", title: t.name, place: "", who: [], from: t.startsOn, to: t.endsOn, start: null, end: null }));
  // A schedule of several days is worked Monday to Friday, unless a weekend is all there is of it.
  const on = (t: Task) => {
    const all = between(t.from, t.to);
    const worked = all.filter((d) => !isWeekend(d));
    return (all.length > 1 && worked.length ? worked : all).filter((d) => dates.includes(d));
  };
  const toEntry = (t: Task, date: string): Entry => ({
    id: `ez:${t.id}@${date}`, source: "ez", label: EZ_LABEL, date, start: t.start, end: t.end, title: t.title || (t.kind === "crew" ? "Crew" : "Scheduled work"), place: t.place,
    jobId: t.jobId, jobName: t.jobName, jobWords: wordsFor(t.jobId ? names.get(t.jobId) : null) || t.jobName, who: [...t.who], made: made.get(`appointment:${t.id}`) ?? null, kind: t.kind,
  });
  const entries = tasks.filter((t) => t.kind !== "crew").flatMap((t) => on(t).map((d) => toEntry(t, d)));
  const crewed = new Set<string>();
  const crew = tasks.filter((t) => t.kind === "crew");
  for (const t of crew) {
    for (const date of on(t)) {
      crewed.add(`${t.jobId}@${date}`);
      const row = toEntry(t, date);
      // The people go on the task they are there for. A crew row about something else is an entry of its own.
      const near = entries.filter((e) => e.date === date && e.jobId === t.jobId && e.kind !== "holiday");
      const same = near.filter((e) => (e.kind === "crew" ? e.title === row.title && e.start === row.start : !t.title || (sharedWork(e, row) && (!e.start || !row.start || e.start === row.start))));
      if (!same.length) entries.push(row);
      for (const e of same) {
        e.who = [...new Set([...e.who, ...t.who])];
        if (!e.start && row.start && e.kind === "crew") Object.assign(e, { start: row.start, end: row.end });
      }
    }
  }
  // Said only when EZ Binder's crew schedule is in use at all, and never for a visit, a delivery or a day off.
  const noCrew = new Map<string, NoCrew[]>();
  const off = new Set(entries.filter((e) => e.kind === "holiday").map((e) => e.date));
  if (connector && crew.length) {
    for (const e of entries) {
      if (e.kind !== "task" || !e.jobId || e.start || e.who.length || off.has(e.date) || isWeekend(e.date) || crewed.has(`${e.jobId}@${e.date}`)) continue;
      if (/deliver|inspect|appointment|meeting|visit|walk|call/i.test(e.title)) continue;
      const list = noCrew.get(e.date) ?? [];
      if (!list.some((n) => n.jobId === e.jobId)) noCrew.set(e.date, [...list, { jobId: e.jobId, jobName: e.jobName }]);
    }
  }
  return { entries, noCrew };
}

// What the app itself put in both places for one agreed time (src/lib/sweep/land.ts).
function madeByApp(): Map<string, string> {
  const out = new Map<string, string>();
  for (const i of findItems("COALESCE(json_extract(data, '$.appointment.id'), '') != ''")) {
    const id = i.data.appointment!.id;
    out.set(`appointment:${id}`, id);
    out.set(`event:${eventId(i)}`, id);
  }
  return out;
}

export const weekDates = (now: Date): string[] => between(todayEastern(now), addDays(todayEastern(now), WEEK_AHEAD - 1));

function gather(now: Date): { entries: Entry[]; noCrew: Map<string, NoCrew[]> } {
  const dates = weekDates(now);
  const connector = usesConnector(now);
  const jobs = jobsKnown(connector);
  const made = madeByApp();
  const ez = ezEntries(dates, jobs, made, connector);
  return { entries: [...ez.entries, ...calendarEntries(dates, jobs, made)], noCrew: ez.noCrew };
}

// ---- What he said ----------------------------------------------------------------------------------------------------

const answers = (): Answer[] => getDb().prepare("SELECT a, b, sig_a AS sigA, sig_b AS sigB, answer FROM week_answers").all() as Answer[];

export class WeekError extends Error {}
const CHANGED = "That entry changed a moment ago. Look at the week again.";

// `keys` are the two things asked about, or the one joined entry he says is not one thing.
export function answerWeek(keys: string[], answer: "same" | "different", by: string, now: Date = new Date()): void {
  const joined = joinWeek(gather(now).entries, answers());
  const shown = [...joined.items, ...joined.asks.flatMap((q) => [q.a, q.b])];
  const found = keys.map((k) => shown.find((i) => i.key === k));
  if (found.some((i) => !i)) throw new WeekError(CHANGED);
  const sets = found.length === 1 ? found[0]!.entries.map((e) => [e]) : found.map((i) => i!.entries);
  if (sets.length < 2 || (found.length === 1 && answer === "same")) throw new WeekError(CHANGED);
  const put = getDb().prepare("INSERT INTO week_answers (a, b, sig_a, sig_b, answer, by, at) VALUES (?, ?, ?, ?, ?, ?, ?) ON CONFLICT(a, b) DO UPDATE SET sig_a = excluded.sig_a, sig_b = excluded.sig_b, answer = excluded.answer, by = excluded.by, at = excluded.at");
  getDb().transaction(() => {
    sets.forEach((set, n) => {
      for (const x of set) for (const y of sets.slice(n + 1).flat()) {
        const [a, b] = x.id < y.id ? [x, y] : [y, x];
        put.run(a.id, b.id, signature(a), signature(b), answer, by, nowEastern(now));
      }
    });
  })();
}
// He said they are different and changed his mind.
export const forgetAnswer = (a: string, b: string): boolean => {
  const [x, y] = a < b ? [a, b] : [b, a];
  return getDb().prepare("DELETE FROM week_answers WHERE a = ? AND b = ?").run(x, y).changes > 0;
};

// Run after every read: an answer is over once either entry moved, changed its title or has passed.
export function pruneAnswers(now: Date = new Date()): void {
  const byId = new Map(gather(now).entries.map((e) => [e.id, e]));
  const today = todayEastern(now);
  const bare = new Set([...byId.keys()].map((id) => id.slice(0, -11)));
  const gone = getDb().prepare("DELETE FROM week_answers WHERE a = ? AND b = ?");
  for (const n of answers()) {
    const over = [[n.a, n.sigA], [n.b, n.sigB]].some(([id, sig]) => {
      const e = byId.get(id);
      return e ? signature(e) !== sig : id.slice(-10) < today || bare.has(id.slice(0, -11)); // on another day now
    });
    if (over) gone.run(n.a, n.b);
  }
}

// ---- The week -----------------------------------------------------------------------------------------------------------

function notices(now: Date): string[] {
  const old = (at: string | null) => !at || now.getTime() - Date.parse(at) > STALE;
  const ezAt = usesConnector(now) ? ezReadAt() : getSyncState().lastSync;
  const refused = ["refused", "reconnect"].includes(connectorStatus().state);
  const out: string[] = [];
  if (!ezAt) out.push(refused ? "EZ Binder turned down the sign-in, so its jobs are not here" : "EZ Binder is not connected");
  else if (old(ezAt)) out.push(`EZ Binder was last read ${whenLabel(ezAt)}`);
  const ready = new Set(readableCalendars().map((f) => f.slug));
  const synced = daySyncedAt();
  for (const f of listFeeds()) {
    if (!(ready.has(f.slug) || (!liveFeeds() && f.connectedAt))) out.push(`${f.label} is not connected`);
    else if (old(synced)) out.push(synced ? `${f.label} was last read ${whenLabel(synced)}` : `${f.label} has not been read yet`);
  }
  return out;
}

export function weekView(now: Date = new Date(), opts: { rule?: boolean } = {}): WeekView {
  const { entries, noCrew } = gather(now);
  const said = answers();
  const { items, asks } = joinWeek(entries, said, opts);
  const byId = new Map(entries.map((e) => [e.id, e]));
  const apart: WeekView["apart"] = {};
  for (const n of said) {
    const [a, b] = [byId.get(n.a), byId.get(n.b)];
    if (n.answer !== "different" || !a || !b || signature(a) !== n.sigA || signature(b) !== n.sigB) continue;
    (apart[a.id] ??= []).push({ a: a.id, b: b.id, title: b.title, label: b.label });
    (apart[b.id] ??= []).push({ a: a.id, b: b.id, title: a.title, label: a.label });
  }
  return { days: weekDates(now).map((date) => ({ date, items: items.filter((i) => i.date === date), asks: asks.filter((q) => q.a.date === date), noCrew: noCrew.get(date) ?? [] })), notices: notices(now), apart };
}

// ---- As rows, for the desktop ----------------------------------------------------------------------------------------------

export type WeekRow = { key: string; title: string; note: string; cells: { date: string; items: Item[]; asks: Ask[]; noCrew: boolean }[] };
const REST: [string, string, string][] = [["ez", "EZ Binder", "No job on it"], ["josh_work", "Work", "Everything else"], ["josh_personal", "Personal", "Josh"], ["christine", "Christine", ""]];

// A job's row holds what EZ Binder has and what was joined to it. The rest goes by calendar.
export function weekRows(view: WeekView, notes: Record<string, string> = {}): WeekRow[] {
  const rowOf = (i: Item) => (i.entries[0].source === "ez" && i.jobId ? `job:${i.jobId}` : (i.entries.find((e) => e.source !== "ez") ?? i.entries[0]).source);
  const jobs = new Map<string, string>();
  const askRow = (q: Ask) => (q.a.jobId ? `job:${q.a.jobId}` : rowOf(q.b));
  for (const d of view.days) {
    for (const i of [...d.items, ...d.asks.map((q) => q.a)]) if (rowOf(i).startsWith("job:")) jobs.set(rowOf(i), i.jobName || "Job");
  }
  const make = (key: string, title: string, note: string): WeekRow => ({
    key, title, note,
    cells: view.days.map((d) => ({ date: d.date, items: d.items.filter((i) => rowOf(i) === key), asks: d.asks.filter((q) => askRow(q) === key), noCrew: d.noCrew.some((n) => `job:${n.jobId}` === key) })),
  });
  const known = [...jobs].sort((a, b) => a[1].localeCompare(b[1])).map(([key, title]) => make(key, title, notes[title.toLowerCase()] ?? ""));
  const rest = REST.map(([key, title, note]) => make(key, title, note)).filter((r) => r.key !== "ez" || r.cells.some((c) => c.items.length || c.asks.length));
  return [...known, ...rest];
}
