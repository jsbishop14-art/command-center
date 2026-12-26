import { getSetting, setSetting } from "@/lib/kanban/state";
import { nowEastern, todayEastern } from "@/lib/kanban/time";
import { addDays, daysFrom } from "@/lib/ezbinder/dates";
import { featureOn } from "@/lib/assistant/features";
import { clearProblem, raiseProblem } from "@/lib/assistant/problems";
import { weekdayOf } from "@/lib/assistant/settings";
import type { Board } from "@/lib/boards";
import { getWeather, getZip, saveWeather } from "@/lib/feeds/store";
import { fetchWeather } from "@/lib/feeds/weather";
import { listCards } from "@/lib/kanban/store";
import { outside, withoutLinks } from "@/lib/links";
import { GoogleError } from "@/lib/mail/api";
import { allowedAddress, MailRefused, maySendMail, sendMail } from "@/lib/mail/send";
import { listDue } from "@/lib/money/followups";
import { listNeedsYou, searchHistory, type NeedsItem } from "@/lib/needs/store";
import { DUE_DAYS, EXPIRY_DAYS, listPermits, onHold } from "@/lib/permits/store";
import { money } from "@/lib/receipts/words";
import type { Role } from "@/lib/users";
import { whenLabel } from "@/lib/when";
import { dayPlan, driveWords, timeOf } from "./plan";
import { dayLabel, getDay } from "./settings";
import { daySyncedAt, stopsBetween, syncDay, type Owner, type Stop } from "./stops";

// The morning brief, the weekly preview inside it and the daily recap (CC17 spec section 2). All words are
// put together here from what the app already holds, so a brief never waits for anything outside and never
// asks Claude. An empty section is left out, and one that cannot be made does not stop the others.
//
// Who may see what: Josh's messages reach only Josh (his Needs you items say so themselves), and money only
// a brief of his that he is looking at. The touch screen has no viewer, so it shows neither.

export type Line = { text: string; href?: string };
export type Section = { key: string; title: string; lines: Line[] };

const clip = (s: string, n = 140) => (s.length > n ? `${s.slice(0, n - 1)}…` : s);
const SHARED: Record<Owner, Board[]> = { josh: ["josh", "bishops"], christine: ["christine", "bishops"] };

const needsOfOwner = (owner: Owner, viewer: Role | null, now: Date): NeedsItem[] =>
  featureOn("needs_you") ? SHARED[owner].flatMap((b) => listNeedsYou(b, now, viewer)).filter((i) => i.source !== "prep_brief").sort((a, b) => a.arrivedAt.localeCompare(b.arrivedAt)) : [];
const ageOf = (i: NeedsItem, now: Date) => {
  const n = daysFrom(i.arrivedAt.slice(0, 10), todayEastern(now));
  return n <= 0 ? "today" : n === 1 ? "1 day" : `${n} days`;
};

const stopLine = (s: Stop): string => `${s.allDay ? "All day" : timeOf(s.start)} ${s.title}`;

function today(owner: Owner, now: Date): Line[] {
  const plan = dayPlan(owner, todayEastern(now));
  const drives = featureOn("day_plan");
  const lines: Line[] = [...plan.allDay.map((s) => ({ text: stopLine(s) }))];
  for (const s of plan.stops) {
    const drive = drives ? driveWords(s) : "";
    lines.push({ text: `${stopLine(s)}${s.place ? `, ${s.place}` : ""}${drive ? `: ${drive}` : ""}${s.gap ? `. ${s.note}` : ""}`, href: `/day/${s.ref}` });
  }
  if (drives && plan.better) lines.push({ text: `This order drives about ${plan.better.saves} min less: ${plan.better.order.join(", then ")}`, href: "/day" });
  const read = daySyncedAt();
  if (read && now.getTime() - new Date(read).getTime() > 2 * 3_600_000) lines.push({ text: `The calendars were last read ${whenLabel(read)}, so this may have changed` });
  return lines;
}

function tomorrowFirst(owner: Owner, now: Date): Line[] {
  const plan = dayPlan(owner, addDays(todayEastern(now), 1));
  const s = plan.stops[0];
  if (!s) return [];
  const drive = featureOn("day_plan") ? driveWords(s) : "";
  return [{ text: `${stopLine(s)}${s.place ? `, ${s.place}` : ""}${drive ? `: ${drive}` : ""}`, href: `/day/${s.ref}` }];
}

function due(owner: Owner, now: Date): Line[] {
  const today = todayEastern(now);
  return listCards()
    .filter((c) => c.stage !== "done" && c.stage !== "discarded" && c.boards.some((b) => SHARED[owner].includes(b)) && !!c.due && c.due.slice(0, 10) <= today)
    .sort((a, b) => a.due!.localeCompare(b.due!))
    .slice(0, 10)
    .map((c) => ({ text: `${c.title}${c.due!.slice(0, 10) < today ? `, was due ${dayLabel(c.due!.slice(0, 10))}` : ""}`, href: `/kanban?card=${c.id}` }));
}

const NEEDS = 8;
function needs(owner: Owner, viewer: Role | null, now: Date): Line[] {
  const all = needsOfOwner(owner, viewer, now);
  const lines = all.slice(0, NEEDS).map((i): Line => ({ text: `${clip(i.title)} (${ageOf(i, now)})`, href: "/needs-you" }));
  return all.length > NEEDS ? [...lines, { text: `and ${all.length - NEEDS} more`, href: "/needs-you" }] : lines;
}

function overdue(): Line[] {
  const list = listDue("overdue_invoices");
  if (!list.length) return [];
  const total = list.reduce((t, d) => t + (d.cents ?? 0), 0);
  return [
    { text: `${money(total)} past due on ${list.length} invoice${list.length === 1 ? "" : "s"}`, href: "/money#overdue_invoices" },
    ...list.slice(0, 5).map((d) => ({ text: `${d.client}, ${d.what}: ${d.cents === null ? "amount not read" : money(d.cents)}, ${d.days} days`, href: "/money#overdue_invoices" })),
  ];
}

function permits(now: Date): Line[] {
  if (!featureOn("permits")) return [];
  const today = todayEastern(now);
  return listPermits().flatMap((p) => {
    const said = [
      p.due && p.due <= addDays(today, DUE_DAYS) ? `${p.nextAction || "next action"} due ${dayLabel(p.due)}` : "",
      onHold(p) ? `hold: ${onHold(p)}` : "",
      p.expires && p.expires <= addDays(today, EXPIRY_DAYS) ? `${p.expires < today ? "expired" : "expires"} ${dayLabel(p.expires)}` : "",
    ].filter(Boolean);
    return said.length ? [{ text: clip(`${[p.client || p.address, p.number].filter(Boolean).join(", ")}: ${said.join("; ")}`, 200), href: "/permits" }] : [];
  });
}

function weather(now: Date): Line[] {
  const w = getWeather(getZip());
  if (!w || w.fetchedAt.slice(0, 10) !== todayEastern(now)) return [];
  return [{ text: `${w.conditions}, high ${w.hiF}°, low ${w.loF}°, rain ${w.rainPct}%` }];
}

function week(owner: Owner, now: Date): Line[] {
  const from = todayEastern(now);
  const all = stopsBetween(owner, from, addDays(from, 6));
  const lines: Line[] = [];
  for (let d = from; d <= addDays(from, 6); d = addDays(d, 1)) {
    const on = all.filter((s) => s.date === d);
    if (on.length) lines.push({ text: `${dayLabel(d)}: ${on.map(stopLine).join("; ")}`, href: `/day?d=${d}` });
  }
  const timed = all.filter((s) => !s.allDay);
  timed.forEach((a, i) => {
    for (const b of timed.slice(i + 1)) if (new Date(b.start) < new Date(a.end)) lines.push({ text: `Overlap on ${dayLabel(a.date)}: ${stopLine(a)} and ${stopLine(b)}`, href: `/day?d=${a.date}` });
  });
  return lines;
}
const oldest = (owner: Owner, viewer: Role | null, now: Date): Line[] => needsOfOwner(owner, viewer, now).filter((i) => daysFrom(i.arrivedAt.slice(0, 10), todayEastern(now)) >= 7).slice(0, 5).map((i) => ({ text: `${clip(i.title)} (${ageOf(i, now)})`, href: "/needs-you" }));

export const briefReady = (now: Date = new Date()): boolean => featureOn("morning_brief") && nowEastern(now).slice(11, 16) >= getDay().morningAt;

// `needsFor` is who the Needs you lines are for: nobody, on a board other than Josh's, so nothing from his
// messages is read there.
export function morningBrief(owner: Owner, viewer: Role | null, now: Date = new Date(), needsFor: Role | null = viewer): Section[] {
  const his = owner === "josh";
  const preview = featureOn("weekly_preview") && weekdayOf(todayEastern(now)) === getDay().weeklyDay;
  const parts: [string, string, () => Line[]][] = [
    ["today", "Today", () => today(owner, now)],
    ["tomorrow", "Tomorrow's first stop", () => tomorrowFirst(owner, now)],
    ["due", "Due", () => due(owner, now)],
    ["needs", "Needs you, oldest first", () => needs(owner, needsFor, now)],
    ["money", "Overdue money", () => (his && viewer === "josh" ? overdue() : [])],
    ["permits", "Permits", () => (his ? permits(now) : [])],
    ["weather", "Weather", () => weather(now)],
    ["week", "This week", () => (preview ? week(owner, now) : [])],
    ["oldest", "Open for a week or more", () => (preview ? oldest(owner, needsFor, now) : [])],
  ];
  return parts.flatMap(([key, title, make]) => {
    try {
      const lines = make();
      return lines.length ? [{ key, title, lines }] : [];
    } catch (e) {
      console.error(`brief: ${key} left out (${e instanceof Error ? e.name : "error"})`);
      return [];
    }
  });
}

// ---- By email, once each morning ------------------------------------------------------------------------------

export function briefWords(sections: Section[]): string {
  return sections
    .map((s) => [s.title, ...s.lines.map((l) => `- ${withoutLinks(l.text)}`)].join("\n"))
    .concat(outside("/go/calendar/" + todayEastern()) ?? [])
    .join("\n\n");
}

const LATEST = "12:00"; // the Mac was off: a brief for the morning is no use after it
export async function morningTick(now: Date = new Date()): Promise<void> {
  const today = todayEastern(now);
  if (!briefReady(now) || getSetting("morning_sent") === today) return;
  setSetting("morning_sent", today); // before it goes, so a crash can lose one but never repeat it
  await syncDay(now);
  try {
    if (getWeather(getZip())?.fetchedAt.slice(0, 10) !== today) saveWeather(await fetchWeather(getZip(), nowEastern(now)));
  } catch {
    // the brief goes out without the weather
  }
  const to = allowedAddress("summary");
  if (!to || nowEastern(now).slice(11, 16) >= LATEST) return;
  const problem = (reason: string) => raiseProblem({ key: "day:mail", label: "Morning brief", reason: `The morning brief was not emailed. ${reason} It is on Home.`, linkHref: "/settings#accounts", linkLabel: "Open Settings", at: nowEastern(now) });
  if (!maySendMail()) return problem("Gmail has not given Command Center permission to send. Disconnect and connect Gmail again in Settings.");
  const sections = morningBrief("josh", "josh", now);
  if (!sections.length) return;
  try {
    await sendMail({ kind: "summary", to, subject: `Morning brief, ${dayLabel(today)}`, body: briefWords(sections) });
    clearProblem("day:mail");
  } catch (e) {
    if (!(e instanceof GoogleError || e instanceof MailRefused)) throw e;
    problem(e.message);
  }
}

// ---- The daily recap, in the last summary of the day ------------------------------------------------------------

export function recapLines(now: Date): string[] {
  const today = todayEastern(now);
  const handled = SHARED.josh.flatMap((b) => searchHistory(b, "", "josh", 500)).filter((i) => i.status === "finished" && i.closedAt?.slice(0, 10) === today && i.source !== "prep_brief");
  const open = needsOfOwner("josh", "josh", now);
  const tomorrow = stopsBetween("josh", addDays(today, 1), addDays(today, 1));
  const list = (items: string[], n: number) => [...items.slice(0, n).map((t) => `- ${clip(withoutLinks(t), 100)}`), ...(items.length > n ? [`- and ${items.length - n} more`] : [])];
  return [
    ...(handled.length ? [`Handled today: ${handled.length}`, ...list(handled.map((i) => i.title), 4)] : []),
    ...(open.length ? [`Still open: ${open.length}`, ...list(open.map((i) => `${i.title} (${ageOf(i, now)})`), 4)] : []),
    ...(tomorrow.length ? ["Tomorrow", ...list(tomorrow.map(stopLine), 3)] : []),
  ];
}
