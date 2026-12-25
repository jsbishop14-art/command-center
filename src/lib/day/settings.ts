import { getSetting, setSetting } from "@/lib/kanban/state";
import { SettingError } from "@/lib/assistant/settings";

// The times and amounts behind the job checks and the briefs (CC17). One JSON value, read fresh each time.
// Anything missing or no longer valid falls back to its default.

export type DaySettings = {
  crewAt: string; // tomorrow's schedule: the item
  crewTextAt: string; // and the text to himself
  logsAt: string; // missing daily logs
  morningAt: string; // morning brief and weekly preview
  weeklyDay: number; // 0 = Sunday
  prepMinutes: number; // how long before a meeting its brief is ready
  cushion: number; // minutes added before Leave by
  base: string; // where his day starts
  stalledHours: number; // a build project that pushed nothing
};
export const DAY_DEFAULTS: DaySettings = { crewAt: "15:30", crewTextAt: "16:30", logsAt: "07:00", morningAt: "06:30", weeklyDay: 1, prepMinutes: 60, cushion: 10, base: "", stalledHours: 6 };
const KEY = "assistant_day";

const TIME = /^([01]\d|2[0-3]):[0-5]\d$/;
const between = (min: number, max: number) => (v: unknown) => Number.isInteger(v) && (v as number) >= min && (v as number) <= max;
const isTime = (v: unknown) => typeof v === "string" && TIME.test(v);
const RULES: { [K in keyof DaySettings]: [(v: unknown) => boolean, string] } = {
  crewAt: [isTime, "Enter the time for tomorrow's schedule."],
  crewTextAt: [isTime, "Enter the time for the text about tomorrow's schedule."],
  logsAt: [isTime, "Enter the time for missing daily logs."],
  morningAt: [isTime, "Enter the time for the morning brief."],
  weeklyDay: [between(0, 6), "Pick the day for the weekly preview."],
  prepMinutes: [between(10, 240), "A prep brief can be ready 10 to 240 minutes before."],
  cushion: [between(0, 120), "The cushion can be 0 to 120 minutes."],
  base: [(v) => typeof v === "string" && v.length <= 200, "Keep the address under 200 characters."],
  stalledHours: [between(1, 240), "Enter 1 to 240 hours."],
};
const KEYS = Object.keys(DAY_DEFAULTS) as (keyof DaySettings)[];

export function getDay(): DaySettings {
  let saved: Record<string, unknown> = {};
  try {
    saved = (JSON.parse(getSetting(KEY) ?? "{}") ?? {}) as Record<string, unknown>;
  } catch {
    // the defaults
  }
  return Object.fromEntries(KEYS.map((k) => [k, RULES[k][0](saved[k]) ? saved[k] : DAY_DEFAULTS[k]])) as DaySettings;
}

export function setDay(change: Partial<DaySettings>): DaySettings {
  const next = { ...getDay(), ...change, ...(change.base === undefined ? {} : { base: change.base.replace(/\s+/g, " ").trim() }) };
  for (const k of KEYS) if (!RULES[k][0](next[k])) throw new SettingError(RULES[k][1]);
  if (next.crewTextAt <= next.crewAt) throw new SettingError("The text about tomorrow's schedule must be later than the item.");
  setSetting(KEY, JSON.stringify(next));
  return next;
}

// The Day screen is in the menu while any of these is on.
export const USES_DAY_SCREEN = ["day_plan", "prep_brief", "morning_brief"];

// "15:30" -> "3:30 PM"
export const clock = (t: string): string => {
  const h = Number(t.slice(0, 2));
  return `${h % 12 || 12}:${t.slice(3, 5)} ${h < 12 ? "AM" : "PM"}`;
};
// "2026-12-07" -> "Mon Dec 7"
export const dayLabel = (d: string): string => new Date(`${d}T12:00:00Z`).toLocaleDateString("en-US", { weekday: "short", month: "short", day: "numeric", timeZone: "UTC" }).replace(",", "");
