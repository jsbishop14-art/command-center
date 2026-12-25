import { createHash } from "node:crypto";
import { getDb } from "@/lib/db";
import { getSetting, setSetting } from "@/lib/kanban/state";
import { nowEastern, todayEastern } from "@/lib/kanban/time";
import { addDays } from "@/lib/ezbinder/dates";
import { GoogleError } from "@/lib/mail/api";
import { eventsBetween, readableCalendars } from "@/lib/mail/calendar";
import { clearJob, rankJobs, type JobText } from "@/lib/receipts/words";

// The coming week's appointments from the connected calendars, and where each one is (CC17 spec section 2).
// Read only: no appointment is ever moved or changed from here.

export type Owner = "josh" | "christine";
export type Stop = {
  ref: string; // the app's own id for it
  owner: Owner;
  label: string; // the calendar
  title: string;
  date: string;
  start: string; // Eastern timestamps
  end: string;
  allDay: boolean;
  guests: number;
  place: string; // as written on the calendar
  address: string; // a street address or a named place in a town, or ''
  online: boolean; // a call or a video meeting: nowhere to drive
  jobId: string | null;
  jobName: string;
  flexible: boolean;
};

const AHEAD = 7;
const refOf = (calendar: string, id: string) => createHash("sha256").update(`${calendar}|${id}`).digest("hex").slice(0, 16);

export async function syncDay(now: Date = new Date()): Promise<boolean> {
  if (!readableCalendars().length) {
    getDb().prepare("DELETE FROM day_events").run();
    return false;
  }
  const today = todayEastern(now);
  let events;
  try {
    events = await eventsBetween(today, addDays(today, AHEAD));
  } catch (e) {
    if (!(e instanceof GoogleError)) throw e;
    return false; // what was read before stays, and the screens say when that was
  }
  const db = getDb();
  db.transaction(() => {
    db.prepare("DELETE FROM day_events").run();
    const add = db.prepare("INSERT OR REPLACE INTO day_events (calendar, id, owner, label, title, place, start_at, end_at, all_day, guests) VALUES (@slug, @id, @owner, @calendar, @title, @place, @start, @end, @allDay, @guests)");
    for (const e of events) add.run({ ...e, title: e.title.slice(0, 200), place: e.place.slice(0, 200), start: nowEastern(new Date(e.start)), end: nowEastern(new Date(e.end)), allDay: e.allDay ? 1 : 0 });
    db.prepare("DELETE FROM day_flexible WHERE at < ?").run(nowEastern(new Date(now.getTime() - 60 * 86_400_000)));
  })();
  setSetting("day_synced", nowEastern(now));
  return true;
}
export const daySyncedAt = (): string | null => getSetting("day_synced");

const ONLINE = /https?:|\b(zoom|teams|google meet|meet\.google|webex|facetime|phone call|conference call|call|video|online|virtual)\b/i;
// "120 Oak St, Sample Town" or "City Hall, Sample Town". A room or a job's nickname is not an address.
export const isAddress = (s: string): boolean => /[a-z]{2}/i.test(s) && !ONLINE.test(s) && (/(^|\s)\d+[a-z]?\s+[a-z0-9]/i.test(s) || /[a-z]{3}[^,]*,\s*[a-z]{3}/i.test(s)) && !/^(suite|room|unit|apt|floor)\b/i.test(s);

type Row = { calendar: string; id: string; owner: Owner; label: string; title: string; place: string; start_at: string; end_at: string; all_day: number; guests: number };
function toStop(r: Row, jobs: JobText[], flexible: Set<string>): Stop {
  const ref = refOf(r.calendar, r.id);
  const online = !isAddress(r.place) && ONLINE.test(r.place || r.title);
  const job = clearJob(rankJobs(`${r.title} ${r.place}`, jobs)) ?? clearJob(rankJobs(r.title, jobs)) ?? (r.place ? clearJob(rankJobs(r.place, jobs)) : null);
  const site = jobs.find((j) => j.id === job?.id);
  return {
    ref, owner: r.owner, label: r.label, title: r.title, date: r.start_at.slice(0, 10), start: r.start_at, end: r.end_at, allDay: r.all_day === 1, guests: r.guests, place: r.place, online,
    address: online ? "" : isAddress(r.place) ? r.place : !r.place || site ? (site && isAddress(site.address) ? site.address : "") : "",
    jobId: job?.id ?? null, jobName: job?.name ?? "", flexible: flexible.has(ref),
  };
}

const jobTexts = (): JobText[] => getDb().prepare("SELECT project_id AS id, name, number, client_name AS client, address FROM texts_jobs").all() as JobText[];
const flexibleRefs = () => new Set((getDb().prepare("SELECT ref FROM day_flexible").all() as { ref: string }[]).map((r) => r.ref));

// One person's appointments from one day to another, in order. The same one on two of their calendars is one.
export function stopsBetween(owner: Owner, from: string, to: string): Stop[] {
  const rows = getDb().prepare("SELECT * FROM day_events WHERE owner = ? AND substr(start_at, 1, 10) BETWEEN ? AND ? ORDER BY start_at, end_at, calendar, id").all(owner, from, to) as Row[];
  const [jobs, flexible] = [jobTexts(), flexibleRefs()];
  const seen = new Set<string>();
  return rows.map((r) => toStop(r, jobs, flexible)).filter((s) => {
    const key = `${s.title.toLowerCase()}|${s.start}|${s.end}`;
    return !seen.has(key) && !!seen.add(key);
  });
}

export function findStop(ref: string): Stop | null {
  const r = (getDb().prepare("SELECT * FROM day_events").all() as Row[]).find((x) => refOf(x.calendar, x.id) === ref);
  return r ? toStop(r, jobTexts(), flexibleRefs()) : null;
}
export const addressOfStop = (ref: string): string => findStop(ref)?.address ?? "";

export function setFlexible(ref: string, on: boolean, now: Date = new Date()): boolean {
  if (!findStop(ref)) return false;
  if (on) getDb().prepare("INSERT INTO day_flexible (ref, at) VALUES (?, ?) ON CONFLICT(ref) DO NOTHING").run(ref, nowEastern(now));
  else getDb().prepare("DELETE FROM day_flexible WHERE ref = ?").run(ref);
  return true;
}
