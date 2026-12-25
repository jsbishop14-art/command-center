import { getDb } from "@/lib/db";
import { getSetting, setSetting } from "@/lib/kanban/state";
import { easternWallToDate, nowEastern, todayEastern } from "@/lib/kanban/time";
import { addDays } from "@/lib/ezbinder/dates";
import { featureOn } from "@/lib/assistant/features";
import { askDrive, whyWords } from "./maps";
import { getDay } from "./settings";
import { stopsBetween, type Owner, type Stop } from "./stops";

// When the maps are asked (CC17 spec section 2): once when an appointment is set, again that morning, and 90
// minutes before. An answer is kept, a failure is tried again a little later and then left, and when Maps
// asks to wait nothing at all is asked for a while.

export type Leg = { from: string; to: string; arrive: string; earliest: string | null }; // earliest: when the stop before it ends
type Row = { from_addr: string; to_addr: string; arrive: string; depart: string | null; minutes: number | null; why: string; phase: string; tries: number; next_try: string | null };

const same = (a: string, b: string) => a.toLowerCase().replace(/[^a-z0-9]/g, "") === b.toLowerCase().replace(/[^a-z0-9]/g, "");
const MIN = 60_000;

// The drives of one day, in order: from where the day starts, and from each stop with an address to the next.
export function legsOf(stops: Stop[], base: string): (Leg | null)[] {
  let at = base;
  let free: string | null = null;
  return stops.map((s) => {
    const leg = s.address && at && !same(at, s.address) ? { from: at, to: s.address, arrive: s.start, earliest: free } : null;
    if (s.address) at = s.address;
    if (!free || new Date(s.end) > new Date(free)) free = s.end;
    return leg;
  });
}

const rowOf = (l: Pick<Leg, "from" | "to" | "arrive">) => getDb().prepare("SELECT * FROM drive_times WHERE from_addr = ? AND to_addr = ? AND arrive = ?").get(l.from, l.to, l.arrive) as Row | undefined;

export type Drive = { minutes: number; depart: string } | { why: string } | null; // null = not asked yet
export function driveOf(l: Leg): Drive {
  const r = rowOf(l);
  if (!r) return null;
  if (r.minutes !== null && r.depart) return { minutes: r.minutes, depart: r.depart };
  return r.why ? { why: whyWords(r.why) } : null;
}

const RANK = { "": 0, set: 1, morning: 2, soon: 3 } as const;
type Phase = Exclude<keyof typeof RANK, "">;
// The morning look is done 45 minutes before the morning brief, so the brief has it.
function phaseOf(arrive: Date, now: Date): Phase {
  if (arrive.getTime() - now.getTime() <= 90 * MIN) return "soon";
  const morning = easternWallToDate(`${todayEastern(now)}T${getDay().morningAt}`).getTime() - 45 * MIN;
  return todayEastern(arrive) === todayEastern(now) && now.getTime() >= morning ? "morning" : "set";
}

export const pairKey = (date: string) => `pair:${date}`;
// Times between every two places of a day, for the order that drives less. Asked only when a stop can move.
export function pairsOf(stops: Stop[], base: string): [string, string][] {
  const places = [...new Set([base, ...stops.map((s) => s.address)].filter(Boolean))];
  return places.flatMap((a, i) => places.slice(i + 1).filter((b) => !same(a, b)).map((b): [string, string] => [a, b]));
}
export const pairMinutes = (date: string, a: string, b: string): number | null => {
  if (same(a, b)) return 0;
  const row = getDb().prepare("SELECT minutes FROM drive_times WHERE ((from_addr = @a AND to_addr = @b) OR (from_addr = @b AND to_addr = @a)) AND minutes IS NOT NULL AND (arrive = @pair OR substr(arrive, 1, 10) = @date) ORDER BY arrive = @pair DESC LIMIT 1").get({ a, b, pair: pairKey(date), date }) as { minutes: number } | undefined;
  return row?.minutes ?? null;
};
export const MOVABLE_MAX = 5;

type Ask = { leg: Leg; phase: Phase; depart: Date };
function wanted(now: Date): Ask[] {
  const { base, cushion } = getDay();
  const today = todayEastern(now);
  const out: Ask[] = [];
  for (const owner of ["josh", "christine"] as Owner[]) {
    const all = stopsBetween(owner, today, addDays(today, 7)).filter((s) => !s.allDay);
    for (const date of new Set(all.map((s) => s.date))) {
      const stops = all.filter((s) => s.date === date);
      for (const leg of legsOf(stops, base)) {
        if (!leg || new Date(leg.arrive) <= now) continue;
        const phase = phaseOf(new Date(leg.arrive), now);
        const row = rowOf(leg);
        if (RANK[phase] <= RANK[(row?.phase ?? "") as Phase | ""] || (row?.next_try && new Date(row.next_try) > now)) continue;
        // When he would leave: before it by the drive as known so far and the cushion, but not before the
        // stop in front of it ends, and not in the past.
        const leave = new Date(leg.arrive).getTime() - ((row?.minutes ?? 30) + cushion) * MIN;
        out.push({ leg, phase, depart: new Date(Math.max(leave, leg.earliest ? new Date(leg.earliest).getTime() : 0, now.getTime())) });
      }
      const placed = stops.filter((s) => s.address);
      if (date !== today || !placed.some((s) => s.flexible) || placed.length < 2 || placed.length > MOVABLE_MAX) continue;
      for (const [from, to] of pairsOf(placed, base)) {
        const leg: Leg = { from, to, arrive: pairKey(date), earliest: null };
        const row = rowOf(leg);
        if (pairMinutes(date, from, to) !== null || row?.phase === "morning" || (row?.next_try && new Date(row.next_try) > now)) continue;
        out.push({ leg, phase: "morning", depart: new Date(Math.max(easternWallToDate(`${date}T10:00`).getTime(), now.getTime())) });
      }
    }
  }
  // The soonest first; the pairs last.
  return out.sort((a, b) => a.leg.arrive.localeCompare(b.leg.arrive));
}

const AT_ONCE = 3;
const TRIES = 3;
const PAUSE = "drive_pause";
const g = globalThis as unknown as { __ccDriving?: boolean };

export async function drivesTick(now: Date = new Date()): Promise<number> {
  if (!featureOn("day_plan") || g.__ccDriving) return 0;
  const [until, times] = (getSetting(PAUSE) ?? "").split("|");
  if (until && new Date(until) > now) return 0;
  g.__ccDriving = true;
  let asked = 0;
  try {
    getDb().prepare("DELETE FROM drive_times WHERE substr(replace(arrive, 'pair:', ''), 1, 10) < ?").run(addDays(todayEastern(now), -2));
    for (const { leg, phase, depart } of wanted(now).slice(0, AT_ONCE)) {
      asked++;
      const a = await askDrive(leg.from, leg.to, depart);
      if (!a.ok && a.why === "limited") {
        const n = Number(times || 0) + 1;
        setSetting(PAUSE, `${nowEastern(new Date(now.getTime() + Math.min(120, 15 * 2 ** (n - 1)) * MIN))}|${n}`);
        break;
      }
      if (a.ok && times) setSetting(PAUSE, "");
      const before = rowOf(leg);
      const tries = (before?.tries ?? 0) + 1;
      // An address Maps does not know will not be known in five minutes. Anything else may be.
      const over = a.ok || a.why === "bad_address" || a.why === "no_route" || tries >= TRIES;
      const kept = !a.ok && (a.why === "slow" || a.why === "failed") ? before : undefined; // the earlier answer still stands
      getDb()
        .prepare(
          `INSERT INTO drive_times (from_addr, to_addr, arrive, depart, minutes, why, phase, tries, next_try, asked_at) VALUES (@from, @to, @arrive, @depart, @minutes, @why, @phase, @tries, @next, @at)
           ON CONFLICT(from_addr, to_addr, arrive) DO UPDATE SET depart = excluded.depart, minutes = excluded.minutes, why = excluded.why, phase = excluded.phase, tries = excluded.tries, next_try = excluded.next_try, asked_at = excluded.asked_at`,
        )
        .run({
          from: leg.from, to: leg.to, arrive: leg.arrive, at: nowEastern(now),
          depart: a.ok ? nowEastern(depart) : (kept?.depart ?? null), minutes: a.ok ? a.minutes : (kept?.minutes ?? null), why: a.ok ? "" : a.why,
          phase: over ? phase : (before?.phase ?? ""), tries: over ? 0 : tries, next: over ? null : nowEastern(new Date(now.getTime() + 5 * tries * MIN)),
        });
    }
  } finally {
    g.__ccDriving = false;
  }
  return asked;
}
