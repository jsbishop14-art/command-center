import { getSetting, setSetting } from "@/lib/kanban/state";
import { easternStamp } from "@/lib/kanban/time";

// Settings, Assistant section (CC13 spec section 2). Plain values in app_settings, read fresh every
// time they are used, so a change takes effect without a restart. Anything invalid is refused with a
// plain sentence; a stored value that no longer parses falls back to the default.

export class SettingError extends Error {}

const TIME = /^([01]\d|2[0-3]):[0-5]\d$/;

function readJson<T>(key: string, fallback: T, ok: (v: unknown) => v is T): T {
  const raw = getSetting(key);
  if (raw === null) return fallback;
  try {
    const v: unknown = JSON.parse(raw);
    return ok(v) ? v : fallback;
  } catch {
    return fallback;
  }
}

function isDays(v: unknown): v is number[] {
  return Array.isArray(v) && v.every((d) => Number.isInteger(d) && d >= 0 && d <= 6);
}

function checkDays(days: number[]): number[] {
  if (!isDays(days)) throw new SettingError("Pick days from the list.");
  return [...new Set(days)].sort((a, b) => a - b);
}

// ---- Sweep days and times (default weekdays 12:00 PM and 5:00 PM Eastern) ----------------------

export type SweepSchedule = { days: number[]; times: string[] }; // 0 = Sunday; HH:MM, 24-hour
export const DEFAULT_SWEEP: SweepSchedule = { days: [1, 2, 3, 4, 5], times: ["12:00", "17:00"] };
const SWEEP_KEY = "assistant_sweep";
const SWEEP_SINCE_KEY = "assistant_sweep_since";

export function getSweepSchedule(): SweepSchedule {
  return readJson(SWEEP_KEY, DEFAULT_SWEEP, (v): v is SweepSchedule => {
    const s = v as SweepSchedule;
    return !!s && isDays(s.days) && Array.isArray(s.times) && s.times.every((t) => TIME.test(t));
  });
}

export function setSweepSchedule(s: SweepSchedule, now: Date = new Date()): SweepSchedule {
  const days = checkDays(s.days);
  if (days.length === 0) throw new SettingError("Pick at least one day. To stop the sweep, turn its switch off.");
  const times = [...new Set(s.times.map((t) => t.trim()).filter(Boolean))].sort();
  if (times.length === 0) throw new SettingError("Enter at least one time.");
  if (times.length > 12) throw new SettingError("Use 12 times a day or fewer.");
  if (!times.every((t) => TIME.test(t))) throw new SettingError("Enter each time as hours and minutes.");
  const saved = { days, times };
  setSetting(SWEEP_KEY, JSON.stringify(saved));
  markSweepSince(now); // a time already past when it was entered is not a missed run
  return saved;
}

// Only times after this moment count. Set when the schedule changes or the sweep is switched on.
export function markSweepSince(now: Date = new Date()): void {
  setSetting(SWEEP_SINCE_KEY, easternStamp(now).slice(0, 16));
}
export function getSweepSince(): string | null {
  return getSetting(SWEEP_SINCE_KEY);
}

// ---- Alert hours and quiet days (default 7:00 AM to 8:00 PM, no quiet days) --------------------

export type AlertHours = { start: string; end: string; quietDays: number[] };
export const DEFAULT_ALERTS: AlertHours = { start: "07:00", end: "20:00", quietDays: [] };
const ALERTS_KEY = "assistant_alert_hours";

export function getAlertHours(): AlertHours {
  return readJson(ALERTS_KEY, DEFAULT_ALERTS, (v): v is AlertHours => {
    const a = v as AlertHours;
    return !!a && TIME.test(a.start) && TIME.test(a.end) && isDays(a.quietDays);
  });
}

export function setAlertHours(a: AlertHours): AlertHours {
  if (!TIME.test(a.start) || !TIME.test(a.end)) throw new SettingError("Enter both alert times.");
  if (a.start >= a.end) throw new SettingError("Alert hours must end later than they start.");
  const saved = { start: a.start, end: a.end, quietDays: checkDays(a.quietDays) };
  setSetting(ALERTS_KEY, JSON.stringify(saved));
  return saved;
}

// Whether an alert may go out now. Used by later builds (urgent texts, summaries).
export function alertsAllowed(now: Date = new Date()): boolean {
  const { start, end, quietDays } = getAlertHours();
  const wall = easternStamp(now);
  const time = wall.slice(11, 16);
  return !quietDays.includes(weekdayOf(wall.slice(0, 10))) && time >= start && time < end;
}

export function weekdayOf(date: string): number {
  return new Date(`${date}T12:00:00Z`).getUTCDay();
}

// ---- People and cards (used by later builds) ---------------------------------------------------

export const PEOPLE_LISTS = ["cardEndings", "workContacts", "groupChats", "leaveOut"] as const;
export type PeopleList = (typeof PEOPLE_LISTS)[number];
export type PeopleSettings = Record<PeopleList, string[]>;
const PEOPLE_KEY = "assistant_people";
const NO_PEOPLE: PeopleSettings = { cardEndings: [], workContacts: [], groupChats: [], leaveOut: [] };

export function getPeople(): PeopleSettings {
  return readJson(PEOPLE_KEY, NO_PEOPLE, (v): v is PeopleSettings =>
    !!v &&
    PEOPLE_LISTS.every((k) => {
      const list = (v as Record<string, unknown>)[k];
      return Array.isArray(list) && list.every((x) => typeof x === "string");
    }),
  );
}

export function setPeople(p: PeopleSettings): PeopleSettings {
  const clean = {} as PeopleSettings;
  for (const k of PEOPLE_LISTS) {
    clean[k] = [...new Set(p[k].map((x) => x.trim()).filter(Boolean))];
    if (clean[k].some((x) => x.length > 200)) throw new SettingError("Keep each line under 200 characters.");
  }
  if (!clean.cardEndings.every((x) => /^\d{4}$/.test(x))) {
    throw new SettingError("Enter only the last 4 digits of each card, one per line.");
  }
  setSetting(PEOPLE_KEY, JSON.stringify(clean));
  return clean;
}
