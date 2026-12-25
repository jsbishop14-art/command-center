import { easternWallToDate, nowEastern } from "@/lib/kanban/time";
import { driveOf, legsOf, MOVABLE_MAX, pairMinutes, type Drive } from "./drives";
import { clock, getDay } from "./settings";
import { stopsBetween, type Owner, type Stop } from "./stops";

// The day plan (CC17 spec section 2): the stops in order, the drive to each, when to leave, gaps that are
// tight or impossible, and an order that drives less when a time can move. It suggests. It moves nothing.

export type PlannedStop = Stop & { drive: Drive; needsDrive: boolean; leaveBy: string | null; gap: "tight" | "impossible" | null; note: string };
export type DayPlan = { date: string; allDay: Stop[]; stops: PlannedStop[]; better: { order: string[]; saves: number } | null };

const MIN = 60_000;
const ms = (iso: string) => new Date(iso).getTime();
export const timeOf = (iso: string) => clock(iso.slice(11, 16));

export function dayPlan(owner: Owner, date: string): DayPlan {
  const { base, cushion } = getDay();
  const all = stopsBetween(owner, date, date);
  const timed = all.filter((s) => !s.allDay);
  const legs = legsOf(timed, base);
  let last: Stop | null = null; // the stop before it that ends latest
  const stops = timed.map((s, i): PlannedStop => {
    const leg = legs[i];
    const drive = leg ? driveOf(leg) : null;
    const minutes = drive && "minutes" in drive ? drive.minutes : 0;
    const free = last ? Math.round((ms(s.start) - ms(last.end)) / MIN) : null;
    const out: PlannedStop = { ...s, drive, needsDrive: !!leg, leaveBy: drive && "minutes" in drive ? nowEastern(new Date(ms(s.start) - (minutes + cushion) * MIN)) : null, gap: null, note: "" };
    if (free !== null && free < 0) Object.assign(out, { gap: "impossible", note: `Overlaps ${last!.title}` });
    else if (free !== null && minutes > free) Object.assign(out, { gap: "impossible", note: `Only ${free} min after ${last!.title}, and the drive is about ${minutes} min` });
    else if (free !== null && minutes > 0 && minutes + cushion > free) Object.assign(out, { gap: "tight", note: `Tight: ${free} min after ${last!.title} for a drive of about ${minutes} min` });
    if (!last || ms(s.end) > ms(last.end)) last = s;
    return out;
  });
  return { date, allDay: all.filter((s) => s.allDay), stops, better: betterOrder(stops, base, date) };
}

// The drive in words. No answer from the maps means a link to them and no guess.
export function driveWords(s: PlannedStop): string {
  if (s.drive && "minutes" in s.drive) return `about ${s.drive.minutes} min at ${timeOf(s.drive.depart)}, leave by ${timeOf(s.leaveBy!)}`;
  if (s.drive) return `no drive time: ${s.drive.why}`;
  if (s.needsDrive) return "drive time not in yet";
  return s.online || s.address ? "" : s.place ? "no street address, so no drive time" : "no address";
}

const MIN_SAVED = 10;
// Every order that keeps the fixed stops at their times, with the ones that can move put where they fit.
function betterOrder(stops: Stop[], base: string, date: string): DayPlan["better"] {
  const placed = stops.filter((s) => s.address);
  if (!placed.some((s) => s.flexible) || placed.length < 2 || placed.length > MOVABLE_MAX) return null;
  const between = (a: string, b: string) => (a ? pairMinutes(date, a, b) : 0);
  const total = (order: Stop[]): number | null => {
    let sum = 0;
    let at = base;
    for (const s of order) {
      const m = between(at, s.address);
      if (m === null) return null;
      sum += m;
      at = s.address;
    }
    return sum;
  };
  const now = total(placed);
  if (now === null) return null;
  const dayStart = Math.min(easternWallToDate(`${date}T08:00`).getTime(), ms(placed[0].start));
  const dayEnd = Math.max(easternWallToDate(`${date}T18:00`).getTime(), ...stops.map((s) => ms(s.end)));
  const elsewhere = stops.filter((s) => !s.address); // calls and the like still take their time
  const fits = (order: Stop[]): boolean => {
    let [t, at] = [dayStart, base];
    for (const s of order) {
      const there = t + (between(at, s.address) ?? 0) * MIN;
      let start = ms(s.start);
      if (s.flexible) {
        start = order[0] === s && !base ? dayStart : there;
        for (const c of elsewhere) if (start < ms(c.end) && start + (ms(s.end) - ms(s.start)) > ms(c.start)) start = ms(c.end);
      } else if (order[0] !== s && there > start) return false;
      t = start + (ms(s.end) - ms(s.start));
      at = s.address;
    }
    return t <= dayEnd;
  };
  let best: { order: Stop[]; sum: number } | null = null;
  const walk = (done: Stop[], left: Stop[]): void => {
    if (!left.length) {
      const sum = total(done);
      if (sum !== null && (!best || sum < best.sum) && fits(done)) best = { order: done, sum };
      return;
    }
    const nextFixed = left.find((s) => !s.flexible);
    for (const s of left) if (s.flexible || s === nextFixed) walk([...done, s], left.filter((x) => x !== s));
  };
  walk([], placed);
  const found = best as { order: Stop[]; sum: number } | null;
  return found && now - found.sum >= MIN_SAVED ? { order: found.order.map((s) => s.title), saves: now - found.sum } : null;
}
