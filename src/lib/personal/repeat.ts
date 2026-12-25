import { addDays } from "@/lib/ezbinder/dates";

// When a repeating reminder comes round again (CC18). Calendar dates only, with no clock time in them, so a
// daylight saving change cannot move one. Safe to use in the browser.

export const UNITS = ["day", "week", "month", "year"] as const;
export type Unit = (typeof UNITS)[number];
export type Repeat =
  | { kind: "every"; n: number; unit: Unit }
  | { kind: "weekday"; day: number } // 0 = Sunday
  | { kind: "last_day" } // of every month
  | { kind: "after"; n: number; unit: Unit }; // counted from the day it was last done
export const WEEKDAYS = ["Sunday", "Monday", "Tuesday", "Wednesday", "Thursday", "Friday", "Saturday"];

export const isDate = (d: unknown): d is string => typeof d === "string" && /^\d{4}-\d{2}-\d{2}$/.test(d) && !Number.isNaN(Date.parse(`${d}T12:00:00Z`)) && new Date(`${d}T12:00:00Z`).toISOString().slice(0, 10) === d;

const lastDay = (y: number, m: number) => new Date(Date.UTC(y, m + 1, 0, 12)).getUTCDate(); // m from 0
// The same day so many months on. The 31st in a month without one is that month's last day.
function addMonths(date: string, months: number, end = false): string {
  const [y, m, d] = date.split("-").map(Number);
  const at = y * 12 + (m - 1) + months;
  const [year, month] = [Math.floor(at / 12), at % 12];
  const day = end ? lastDay(year, month) : Math.min(d, lastDay(year, month));
  return `${year}-${String(month + 1).padStart(2, "0")}-${String(day).padStart(2, "0")}`;
}
const add = (date: string, n: number, unit: Unit): string => (unit === "day" ? addDays(date, n) : unit === "week" ? addDays(date, n * 7) : addMonths(date, unit === "month" ? n : n * 12));

// Always counted from the anchor, never from the date before: a bill on the 31st goes back to the 31st
// after February, and February 29 comes back in a leap year.
function occurrence(r: Repeat, anchor: string, k: number): string {
  switch (r.kind) {
    case "every":
      return add(anchor, r.n * k, r.unit);
    case "weekday":
      return addDays(anchor, ((r.day - new Date(`${anchor}T12:00:00Z`).getUTCDay() + 7) % 7) + 7 * k);
    case "last_day":
      return addMonths(anchor, k, true);
    case "after":
      return add(anchor, r.n * k, r.unit);
  }
}

export const firstDue = (r: Repeat, start: string): string => (r.kind === "after" ? start : occurrence(r, start, 0));

// The date after `due`, once it was done or skipped on `day`. Dates that went by meanwhile are passed over,
// but one that falls on `day` itself still counts.
export function nextDue(r: Repeat, anchor: string, due: string, day: string): string {
  if (r.kind === "after") return add(day, r.n, r.unit);
  const from = day > due ? day : addDays(due, 1);
  let k = 0;
  while (occurrence(r, anchor, k) < from) k++;
  return occurrence(r, anchor, k);
}

// The shortest time between two of them, in days: it may not show earlier than that.
export const shortest = (r: Repeat): number => (r.kind === "weekday" ? 7 : r.kind === "last_day" ? 28 : r.n * { day: 1, week: 7, month: 28, year: 365 }[r.unit]);

export function repeatLabel(r: Repeat): string {
  if (r.kind === "weekday") return `Every ${WEEKDAYS[r.day]}`;
  if (r.kind === "last_day") return "Last day of every month";
  const span = r.n === 1 ? r.unit : `${r.n} ${r.unit}s`;
  return r.kind === "every" ? `Every ${span}` : `${r.n === 1 ? "1 " : ""}${span} after it was last done`;
}

export function isRepeat(v: unknown): v is Repeat {
  const r = v as Repeat;
  if (!r || typeof r !== "object") return false;
  if (r.kind === "last_day") return true;
  if (r.kind === "weekday") return Number.isInteger(r.day) && r.day >= 0 && r.day <= 6;
  return (r.kind === "every" || r.kind === "after") && Number.isInteger(r.n) && r.n >= 1 && r.n <= 999 && UNITS.includes(r.unit);
}
