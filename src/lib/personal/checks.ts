import { getDb } from "@/lib/db";
import { switchOn } from "@/lib/assistant/features";
import { SettingError, weekdayOf } from "@/lib/assistant/settings";
import { dayLabel, getDay } from "@/lib/day/settings";
import { addDays } from "@/lib/ezbinder/dates";
import { getSetting, setSetting } from "@/lib/kanban/state";
import { nowEastern, todayEastern } from "@/lib/kanban/time";

// Settings, Old scheduled checks (CC18 spec section 2 step 8). Josh still has scheduled checks in Claude that
// this app replaces. Each evening the app notes whether the replacement did its job that day. After 5 working
// days in a row the screen says the old one can be stopped. The app cannot stop it, and it cannot know
// whether what it said was right, so Josh has a button for that.

export const NEED = 5;
const JUDGED_AT = "21:00";

type Old = { key: string; old: string; by: string; features: string[]; days?: number[]; ran?: (day: string) => string | null; problems: string[]; keep?: string };
const WORKDAYS = [1, 2, 3, 4, 5];

// Null when it did its part on that day, otherwise why not.
const swept = (day: string): string | null => {
  const runs = getDb().prepare("SELECT 1 FROM assistant_runs WHERE substr(started_at, 1, 10) = ? AND finished_at IS NOT NULL").all(day);
  return runs.length ? null : "No sweep ran"; // one that failed is an open problem, below
};
const sent = (day: string) => (getSetting("morning_sent") === day ? null : "No morning brief was made");
const crew = (day: string) => {
  const next = addDays(day, 1);
  const said = getDb().prepare("SELECT 1 FROM needs_you WHERE source = 'crew_check' AND source_ref = ?").get(next);
  return getSetting("crew_done") === next || said ? null : "Tomorrow's crew schedule was not checked";
};
const builds = (day: string) => (getSetting("builds_read_at")?.slice(0, 10) === day ? null : "GitHub was not read");

export const OLD_CHECKS: Old[] = [
  { key: "receipts", old: "Receipts to accounting", by: "Receipts", features: ["receipts"], ran: swept, problems: ["sweep:receipts", "receipts:read"] },
  { key: "calendar", old: "Calendar sync from email", by: "Text and email sweep, Appointments and deliveries", features: ["text_email_sweep", "appointments"], ran: swept, problems: ["sweep:text_email_sweep", "sweep:read"] },
  { key: "waiting", old: "Nobody left waiting", by: "Texts screen, Text and email sweep", features: ["texts", "text_email_sweep"], ran: swept, problems: ["sweep:text_email_sweep", "sweep:read"] },
  { key: "morning", old: "Morning brief", by: "Morning brief", features: ["morning_brief"], ran: sent, problems: ["day:mail"] },
  { key: "weekly", old: "Monday weekly preview", by: "Weekly preview", features: ["morning_brief", "weekly_preview"], ran: sent, problems: ["day:mail"] },
  { key: "crew", old: "Next day schedule check, and its email", by: "Crew schedule check", features: ["crew_check"], days: [0, 1, 2, 3, 4], ran: crew, problems: ["ezbinder:sign-in", "texts:self:crew"] },
  { key: "builds", old: "Build watch", by: "Build status", features: ["build_status"], ran: builds, problems: ["builds:github"] },
  { key: "permits", old: "Permit check", by: "Permits", features: ["permits"], problems: [], keep: "Keep it. Stop it only if the city test in the go-live guide shows every city can be read." },
];

const daysOf = (c: Old): number[] => (c.key === "weekly" ? [...new Set([...WORKDAYS, getDay().weeklyDay])] : (c.days ?? WORKDAYS));
type Day = { day: string; clean: number; why: string };
const daysNoted = (key: string): Day[] => getDb().prepare("SELECT day, clean, why FROM old_check_days WHERE key = ? ORDER BY day DESC").all(key) as Day[];
const note = (key: string, day: string, why: string | null) => getDb().prepare("INSERT INTO old_check_days (key, day, clean, why) VALUES (?, ?, ?, ?) ON CONFLICT DO NOTHING").run(key, day, why ? 0 : 1, why ?? "");

// Once each evening. A day the Mac was off all evening is not counted either way.
export function checksTick(now: Date = new Date()): void {
  const [day, time] = [todayEastern(now), nowEastern(now).slice(11, 16)];
  if (time < JUDGED_AT || getSetting("old_checks_day") === day) return;
  const watched = OLD_CHECKS.filter((c) => !c.keep && daysOf(c).includes(weekdayOf(day)));
  const live = watched.filter((c) => c.features.every(switchOn) || daysNoted(c.key).length);
  if (!live.length) return; // with everything off, nothing is written at all
  setSetting("old_checks_day", day);
  const open = new Set((getDb().prepare("SELECT key FROM assistant_problems").all() as { key: string }[]).map((p) => p.key));
  for (const c of live) {
    const why = !c.features.every(switchOn) ? "Its switch was off" : c.problems.some((p) => open.has(p)) ? "It had a problem, shown on the Problems screen" : c.ran!(day);
    note(c.key, day, why);
  }
}

export type OldCheck = { key: string; old: string; by: string; state: "keep" | "off" | "counting" | "ready" | "stopped"; days: number; says: string; wrong: string };

export function oldChecks(): OldCheck[] {
  return OLD_CHECKS.map((c) => {
    const base = { key: c.key, old: c.old, by: c.by, wrong: "" };
    if (c.keep) return { ...base, state: "keep", days: 0, says: c.keep };
    const list = daysNoted(c.key);
    const at = list.findIndex((d) => !d.clean);
    const run = at < 0 ? list : list.slice(0, at);
    const wrong = at < 0 ? "" : `Not counted: ${dayLabel(list[at].day)}. ${list[at].why}.`;
    const days = run.length;
    const stopped = getSetting(`old_check_stopped_${c.key}`);
    if (stopped) return { ...base, wrong, state: "stopped", days, says: `You stopped it ${dayLabel(stopped)}.` };
    if (!c.features.every(switchOn)) return { ...base, wrong, state: "off", days, says: "Its replacement is not switched on yet. Keep the old one." };
    const seen = c.key !== "weekly" || run.some((d) => weekdayOf(d.day) === getDay().weeklyDay);
    if (days >= NEED && seen) return { ...base, wrong, state: "ready", days, says: "Ready. Stop the old one in Claude, then press I stopped it." };
    return { ...base, wrong, state: "counting", days, says: days >= NEED ? "Keep the old one until the next weekly preview has come and was right." : `Keep the old one. ${NEED - days} more working day${NEED - days === 1 ? "" : "s"} to go.` };
  });
}

const known = (key: string): Old => {
  const c = OLD_CHECKS.find((x) => x.key === key && !x.keep);
  if (!c) throw new SettingError("That check is not on the list.");
  return c;
};
// It said something wrong or missed something, which only he can see: the count starts again.
export function saidWrong(key: string, now: Date = new Date()): string {
  known(key);
  getDb().prepare("INSERT INTO old_check_days (key, day, clean, why) VALUES (?, ?, 0, 'You said it was wrong') ON CONFLICT(key, day) DO UPDATE SET clean = 0, why = excluded.why").run(key, todayEastern(now));
  return "The count starts again.";
}
export function setStopped(key: string, on: boolean, now: Date = new Date()): string {
  known(key);
  if (on && oldChecks().find((c) => c.key === key)!.state !== "ready") throw new SettingError(`Keep the old one until its replacement has been right for ${NEED} working days.`);
  setSetting(`old_check_stopped_${key}`, on ? todayEastern(now) : "");
  return on ? "Noted. Its replacement is now the only one." : "Noted. The old one counts as running again.";
}
