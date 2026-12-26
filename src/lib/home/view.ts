import { easternStamp, todayEastern } from "@/lib/kanban/time";
import { daysFrom } from "@/lib/ezbinder/dates";
import type { Board } from "@/lib/boards";
import type { NeedsAction, NeedsItem } from "@/lib/needs/store";
import { dayLabel } from "@/lib/day/settings";
import { DUE_DAYS, EXPIRY_DAYS, listPermits, onHold } from "@/lib/permits/store";
import type { WeekDay } from "@/lib/week/view";

// What the new Home shows and in what order (CC20 spec section 1). Pure words and sorting: it reads nothing
// outside and changes nothing.

export function greeting(name: string, now: Date): string {
  const h = Number(easternStamp(now).slice(11, 13));
  return `Good ${h < 12 ? "morning" : h < 17 ? "afternoon" : "evening"}, ${name}`;
}
const WORDS = ["Nothing needs", "One thing needs", "Two", "Three", "Four", "Five", "Six", "Seven", "Eight", "Nine", "Ten"];
export const needWords = (n: number): string => (n < 2 ? `${WORDS[n]} you.` : `${WORDS[n] ?? n} things need you.`);

// The day an item is about, where it says so itself. A reminder and the crew check are made on their day.
function dueOf(i: NeedsItem): string | null {
  const said = /:(?:due|expires):(\d{4}-\d{2}-\d{2})/.exec(i.sourceRef)?.[1];
  if (said) return said;
  return ["reminder", "crew_check"].includes(i.source) ? i.arrivedAt.slice(0, 10) : null;
}
// Pinned and urgent first, then what is due today or past due, then the oldest.
export function homeOrder(items: NeedsItem[], now: Date): NeedsItem[] {
  const today = todayEastern(now);
  const rank = (i: NeedsItem) => {
    if (i.pinned || i.source === "urgent-text") return 0;
    const due = dueOf(i);
    return due && due <= today ? 1 : 2;
  };
  return [...items].sort((a, b) => rank(a) - rank(b) || Date.parse(a.arrivedAt) - Date.parse(b.arrivedAt) || a.id - b.id);
}
// On any board but Josh's, nothing made from his messages is on Home, not even for him.
export const forHome = (items: NeedsItem[], board: Board): NeedsItem[] => (board === "josh" ? items : items.filter((i) => !i.onlyJosh));

const TAG: Record<string, [string, string]> = {
  permits: ["Permits", "permits"],
  ...Object.fromEntries(["receipt", "audit", "overdue_invoices", "estimate_followups"].map((s) => [s, ["Money", "money"]])),
  ...Object.fromEntries(["crew_check", "missing_logs", "punch_items", "prep_brief"].map((s) => [s, ["Jobs", "jobs"]])),
  ...Object.fromEntries(["reminder", "hand", "package", "trip"].map((s) => [s, ["Home", "home-tag"]])),
};
export const tagOf = (i: Pick<NeedsItem, "source" | "sourceLabel">): [string, string] => TAG[i.source] ?? [i.sourceLabel, ""];

// The one button on a tile. An item with words to read first is opened, never sent from here.
export function tileButton(i: NeedsItem): NeedsAction | { kind: "finish"; label: string } {
  const open: NeedsAction = { kind: "link", label: "Open", href: "/needs-you" };
  if (i.draft !== null) return open;
  return i.actions[0] ?? (i.locked ? open : { kind: "finish", label: "Mark done" });
}

export function ago(at: string, now: Date): string {
  const m = Math.max(0, Math.round((now.getTime() - Date.parse(at)) / 60_000));
  const n = m < 60 ? [m, "minute"] as const : m < 1440 ? [Math.floor(m / 60), "hour"] as const : [Math.floor(m / 1440), "day"] as const;
  return m < 1 ? "just now" : `${n[0]} ${n[1]}${n[0] === 1 ? "" : "s"} ago`;
}

// ---- Permits, on the phone ----------------------------------------------------------------------------------

export type PermitLine = { key: string; name: string; text: string; tag: string; soon: boolean };
export function permitLines(now: Date, today: WeekDay): PermitLine[] {
  const day = todayEastern(now);
  const left = (d: string) => daysFrom(day, d);
  const inDays = (n: number) => (n < 0 ? "Past due" : n === 0 ? "Today" : n === 1 ? "1 day" : `${n} days`);
  const rows = listPermits().flatMap((p) => {
    const name = [p.client || p.address, p.number].filter(Boolean).join(", ");
    const hold = onHold(p);
    return [
      ...(p.due && left(p.due) <= DUE_DAYS ? [{ n: left(p.due), line: { key: `${p.key}:due`, name, text: `${p.nextAction || "Next action"} due ${dayLabel(p.due)}`, tag: inDays(left(p.due)), soon: true } }] : []),
      ...(p.expires && left(p.expires) <= EXPIRY_DAYS ? [{ n: left(p.expires), line: { key: `${p.key}:expires`, name, text: `${p.expires < day ? "Expired" : "Expires"} ${dayLabel(p.expires)}`, tag: p.expires < day ? "Expired" : inDays(left(p.expires)), soon: left(p.expires) <= 14 } }] : []),
      ...(hold ? [{ n: 0, line: { key: `${p.key}:hold`, name, text: hold, tag: "Hold", soon: true } }] : []),
    ];
  });
  const visits = today.items
    .filter((i) => i.entries.some((e) => e.kind === "inspection") || /\binspection\b/i.test(i.title))
    .map((i) => ({ n: 0, line: { key: i.key, name: i.jobName || i.title, text: i.jobName ? i.title : "Inspection", tag: "Today", soon: false } }));
  return [...rows, ...visits].sort((a, b) => a.n - b.n).map((r) => r.line);
}
