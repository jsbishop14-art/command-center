import { CALENDAR_WRITE, hasScope, WORK_CALENDAR, type Target } from "@/lib/feeds/google";
import { listFeeds } from "@/lib/feeds/store";
import { easternWallToDate, nowEastern } from "@/lib/kanban/time";
import { addDays, isWeekend } from "@/lib/ezbinder/dates";
import { googleCall, GoogleError, googleReady } from "./api";

// The three calendars, as the sweep uses them (CC15 spec section 1). All are read to find conflicts and
// open times. Only Josh's work calendar is ever written: a new event with no guests and no invites, and
// Revert, which removes only an event Command Center made. No existing event is ever changed.

const API = "https://www.googleapis.com/calendar/v3/calendars/primary/events";
const target = (slug: string): Target => ({ kind: "calendar", slug });

export type CalEvent = { id: string; calendar: string; title: string; start: number; end: number; allDay: boolean; guests: number; slug: string; owner: "josh" | "christine"; place: string };
type Raw = {
  id: string;
  status?: string;
  summary?: string;
  transparency?: string;
  location?: string;
  start?: { dateTime?: string; date?: string };
  end?: { dateTime?: string; date?: string };
  attendees?: { self?: boolean }[];
};

const dayStart = (ymd: string) => easternWallToDate(`${ymd}T00:00`).getTime();
const at = (t: Raw["start"], fallback: number) => (t?.dateTime ? new Date(t.dateTime).getTime() : t?.date ? dayStart(t.date) : fallback);

export const readableCalendars = () => listFeeds().filter((f) => googleReady(target(f.slug)));
export const mayWriteCalendar = () => googleReady(target(WORK_CALENDAR)) && hasScope(target(WORK_CALENDAR), CALENDAR_WRITE);

// Everything on the connected calendars that touches these Eastern dates (both included).
export async function eventsBetween(from: string, to: string): Promise<CalEvent[]> {
  const q = new URLSearchParams({
    timeMin: new Date(dayStart(from)).toISOString(),
    timeMax: new Date(dayStart(addDays(to, 1))).toISOString(),
    singleEvents: "true",
    orderBy: "startTime",
    maxResults: "2500",
  });
  const lists = await Promise.all(
    readableCalendars().map(async (f) => {
      const items: Raw[] = [];
      let page = "";
      do {
        const r = await googleCall<{ items?: Raw[]; nextPageToken?: string }>(target(f.slug), `${API}?${q}${page ? `&pageToken=${encodeURIComponent(page)}` : ""}`);
        items.push(...(r.items ?? []));
        page = r.nextPageToken ?? "";
      } while (page);
      return items
        .filter((e) => e.status !== "cancelled")
        .map((e) => {
          const start = at(e.start, 0);
          return { id: e.id, calendar: f.label, title: e.summary || "Busy", start, end: at(e.end, start), allDay: !e.start?.dateTime, guests: (e.attendees ?? []).filter((a) => !a.self).length, slug: f.slug, owner: f.owner, place: (e.location ?? "").replace(/\s+/g, " ").trim() };
        });
    }),
  );
  return lists.flat();
}

// All-day entries (a birthday, a holiday) are not a conflict.
export const clashes = (events: CalEvent[], start: number, end: number) => events.filter((e) => !e.allDay && e.start < end && e.end > start);

export type NewEvent = { id: string; title: string; start: string; end: string; place: string | null };

// `id` is made from the message the agreement is in, so asking twice makes one event.
export async function addEvent(e: NewEvent): Promise<void> {
  if (!mayWriteCalendar()) throw new GoogleError("Connect the Josh work calendar again in Settings so Command Center can add to it.");
  const stamp = (wall: string) => ({ dateTime: nowEastern(easternWallToDate(wall)), timeZone: "America/New_York" });
  try {
    await googleCall(target(WORK_CALENDAR), `${API}?sendUpdates=none`, {
      method: "POST",
      body: { id: e.id, summary: e.title, start: stamp(e.start), end: stamp(e.end), ...(e.place ? { location: e.place } : {}), description: "Added by Command Center" },
    });
  } catch (err) {
    if (!(err instanceof GoogleError && err.status === 409)) throw err; // 409: it is already there
  }
}

export async function removeEvent(id: string): Promise<void> {
  const ours = await googleCall<Raw>(target(WORK_CALENDAR), `${API}/${encodeURIComponent(id)}`);
  if (ours.status === "cancelled") return;
  if ((ours.attendees ?? []).some((a) => !a.self)) throw new GoogleError("Someone added guests to that event, so it was left alone. Change it in Google Calendar.");
  await googleCall(target(WORK_CALENDAR), `${API}/${encodeURIComponent(id)}?sendUpdates=none`, { method: "DELETE" });
}

const VISIT_TIMES = ["09:00", "11:00", "14:00", "16:00"];

// Three one-hour openings on different working days, starting tomorrow. A day with an all-day entry is
// passed over, in case it is time off. None when his work calendar cannot be read, rather than offer a
// time he may not have.
export async function openTimes(today: string, count = 3): Promise<string[]> {
  if (!googleReady(target(WORK_CALENDAR))) return [];
  const from = addDays(today, 1);
  const events = await eventsBetween(from, addDays(today, 14));
  const out: string[] = [];
  for (let d = from; out.length < count && d <= addDays(today, 14); d = addDays(d, 1)) {
    if (isWeekend(d)) continue;
    const times = [...VISIT_TIMES.slice(out.length), ...VISIT_TIMES.slice(0, out.length)]; // not all at 9:00
    const free = times.find((t) => {
      const s = easternWallToDate(`${d}T${t}`).getTime();
      return !events.some((e) => e.start < s + 3_600_000 && e.end > s);
    });
    if (free) out.push(`${d}T${free}`);
  }
  return out;
}
