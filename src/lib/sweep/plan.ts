import { addDays, isWeekend } from "@/lib/ezbinder/dates";
import { easternWallToDate, todayEastern } from "@/lib/kanban/time";
import { featureOn } from "@/lib/assistant/features";
import type { Conversation, Line } from "./collect";
import type { Finding } from "./claude";
import type { ReplyKind } from "./kinds";
import type { Appointment } from "@/lib/ezconnector/appointments";
import type { Method } from "@/lib/money/payments";
import { money } from "@/lib/receipts/words";

// From Claude's description of a conversation to what is done about it (CC15 spec section 1, the table).
// Code decides, and checks what it can against the messages themselves: a time is "agreed" only when both
// sides wrote and the hour is in their words, a job only when it is theirs or named. Anything that does
// not hold up becomes a Not sure item instead.

export type ItemKind = "question" | "waiting" | "lead" | "unsure" | "cancel" | "extra" | "agreed" | "delivery" | "promise" | "spam" | "payment";

export type ItemData = {
  name: string;
  key: string;
  known: boolean;
  group: boolean;
  sure: boolean;
  payment: boolean;
  quote: string; // their words, shown on the item and deleted 30 days after it closes
  what?: string;
  date?: string;
  start?: string;
  end?: string;
  place?: string | null;
  projectId?: string | null;
  extra?: "change_order" | "sub_bid";
  cents?: number | null; // a payment they say they made
  method?: Method | null;
  neverAuto?: string | null; // why this reply may not send by itself
  voicemail?: number; // the voicemail it came from, by the Mac's own number for it
  appointment?: Appointment | null; // the one in EZ Binder this delivery is about, on one item at a time
  moved?: boolean; // this item asks him to move that appointment
  gone?: boolean; // a later item took it over, or he pressed Revert
  go?: string[]; // links for the summary's line, when a finished item still leaves him a step
};
export type Plan = { kind: ItemKind; title: string; detail: string; job: string | null; data: ItemData; draft: string | null; replyKind: ReplyKind | null };
export type JobRef = { id: string; name: string };

const words = (s: string) => new Set(s.toLowerCase().match(/[a-z0-9]{4,}/g) ?? []);
const COMMON = new Set(["house", "home", "job", "project", "remodel", "renovation", "addition", "kitchen", "bath", "bathroom", "street", "drive", "road", "avenue", "work"]);

// The job, when it is certain: the only one they have, or the one Claude named if it is theirs or its own
// distinct words are in the messages.
export function jobFor(c: Conversation, named: string | null, jobs: JobRef[]): JobRef | null {
  const theirs = jobs.filter((j) => c.jobs.some((n) => n.toLowerCase() === j.name.toLowerCase()));
  const pick = named ? jobs.filter((j) => j.name.toLowerCase() === named.trim().toLowerCase()) : [];
  if (pick.length === 1) {
    if (theirs.includes(pick[0])) return pick[0];
    const said = `${c.subject ?? ""} ${c.lines.map((l) => l.text).join(" ")}`.toLowerCase();
    if (said.includes(pick[0].name.toLowerCase())) return pick[0];
    const have = words(said);
    const own = [...words(pick[0].name)].filter((w) => !COMMON.has(w));
    const others = new Set(jobs.filter((j) => j !== pick[0]).flatMap((j) => [...words(j.name)]));
    return own.some((w) => have.has(w) && !others.has(w)) ? pick[0] : null;
  }
  return !named && theirs.length === 1 ? theirs[0] : null;
}

const bothWrote = (lines: Line[]) => lines.some((l) => l.mine) && lines.some((l) => !l.mine);

// The hour Claude read must be somewhere in the messages: 14:00 needs a 2, a 14 or "two".
const HOUR_WORDS = ["twelve", "one", "two", "three", "four", "five", "six", "seven", "eight", "nine", "ten", "eleven"];
export function hourWasSaid(lines: Line[], start: string): boolean {
  const h = Number(start.slice(0, 2));
  const said = lines.map((l) => l.text.toLowerCase()).join("\n");
  const h12 = h % 12 || 12;
  if (h === 12 && /\b(noon|midday)\b/.test(said)) return true;
  return new RegExp(`(^|[^\\d$.,])0?(${h12}|${h})(?=$|[^\\d]|\\d{2}\\b(?!\\d))`).test(said) || new RegExp(`\\b${HOUR_WORDS[h % 12]}\\b`).test(said);
}

export function businessDaysAfter(date: string, n: number): string {
  let d = date;
  for (let left = n; left > 0; ) {
    d = addDays(d, 1);
    if (!isWeekend(d)) left--;
  }
  return d;
}

// The amount Claude read must be in their own words: 5000 as "5,000", "$5000.00" or "5k".
export function amountWasSaid(lines: Line[], cents: number): boolean {
  const said = lines.filter((l) => !l.mine).flatMap((l) => [...l.text.replace(/(\d),(?=\d{3})/g, "$1").matchAll(/(?<![\d.])(\d+(?:\.\d{1,2})?)\s*(k\b)?/gi)]);
  return said.some((m) => Math.round(Number(m[1]) * (m[2] ? 1000 : 1) * 100) === cents);
}

const dayName = (d: string) => new Date(`${d}T12:00:00Z`).toLocaleDateString("en-US", { weekday: "short", month: "short", day: "numeric", timeZone: "UTC" });
export const clock = (t: string) => `${Number(t.slice(0, 2)) % 12 || 12}:${t.slice(3, 5)} ${Number(t.slice(0, 2)) < 12 ? "AM" : "PM"}`;
export const timeLabel = (date: string, start?: string | null) => (start ? `${dayName(date)}, ${clock(start)}` : dayName(date));

export function plan(c: Conversation, f: Finding, jobs: JobRef[], now: Date): Plan[] {
  const today = todayEastern(now);
  const theirs = c.lines.filter((l) => !l.mine);
  const last = c.lines[c.lines.length - 1];
  const newTheirs = theirs.filter((l) => l.fresh);
  const quote = (newTheirs.length ? newTheirs : theirs.slice(-1)).map((l) => l.text).join("\n").slice(-600);
  const job = jobFor(c, f.job, jobs);
  const jobName = job?.name ?? null;
  const base: ItemData = { name: c.name, key: c.key, known: c.known, group: c.group, sure: f.sure, payment: f.payment, quote, ...(c.voicemail ? { voicemail: c.voicemail } : {}) };
  const about = [c.channel === "email" && c.subject ? `Email: ${c.subject}` : c.voicemail ? "From a voicemail" : "", f.payment ? "Mentions money" : ""].filter(Boolean).join(". ");
  const make = (kind: ItemKind, title: string, over: Partial<Plan> = {}, data: Partial<ItemData> = {}): Plan => ({
    kind, title: title.slice(0, 200), detail: about, job: jobName, draft: null, replyKind: null, ...over, data: { ...base, ...data },
  });
  const waitsForHim = !!last && !last.mine;

  // Spam is only ever a new number he never wrote to. Junk email has Gmail's own folder.
  if (f.spam && !c.known && !c.group && !c.lines.some((l) => l.mine)) {
    if (c.channel === "email" || !featureOn("spam")) return [];
    return [make("spam", `Likely spam${c.voicemail ? " voicemail" : ""}: ${c.name}`)];
  }

  const draft = c.channel === "text" && waitsForHim && f.draft.trim() ? f.draft.trim() : null;
  if (!f.sure) {
    return [make("unsure", `Not sure what ${c.name} means: ${f.asks}`, { draft, replyKind: draft ? "other" : null, detail: ["Read it yourself before answering", about].filter(Boolean).join(". ") })];
  }

  const out: Plan[] = [];
  const unsure = (title: string, why: string) => out.push(make("unsure", title, { detail: [why, about].filter(Boolean).join(". ") }));
  let offered: Finding["times"][number] | null = null;

  if (featureOn("appointments")) {
    for (const t of f.times) {
      const when = timeLabel(t.date, t.start);
      const past = t.start ? easternWallToDate(`${t.date}T${t.start}`).getTime() < now.getTime() : t.date < today;
      if (past) continue;
      const data = { what: t.what, date: t.date, start: t.start ?? undefined, end: t.end ?? undefined, place: t.place, projectId: job?.id ?? null };
      if (t.kind === "cancellation") {
        out.push(make("cancel", `${c.name} cancelled ${t.what}, ${when}`, { detail: ["Your calendar was not changed", about].filter(Boolean).join(". ") }, data));
      } else if (t.agreed === "them") {
        offered ??= t;
      } else if (t.agreed === "both") {
        if (!t.start) unsure(`${t.what} with ${c.name}, ${when}: no time was given`, "It is not on your calendar");
        else if (!bothWrote(c.lines) || !hourWasSaid(c.lines, t.start) || t.date > addDays(today, 400)) unsure(`${t.what} with ${c.name}, ${when}: check whether this was agreed`, "It is not on your calendar");
        else {
          const end = t.end && t.end > t.start ? t.end : plusHour(t.start);
          out.push(make(t.kind === "delivery" ? "delivery" : "agreed", `${t.what} with ${c.name}, ${when}`, {}, { ...data, end }));
        }
      }
    }
  }

  if (featureOn("promises")) {
    for (const p of f.promises) {
      if (!c.lines.some((l) => l.mine && l.fresh)) continue; // nothing new from Josh, so nothing newly promised
      const said = todayEastern(new Date(c.lines.filter((l) => l.mine && l.fresh).pop()!.at));
      const date = p.date ?? businessDaysAfter(said, 2);
      out.push(make("promise", `You told ${c.name}: ${p.what}`, {}, { what: p.what, date }));
    }
  }

  if (featureOn("payments")) {
    for (const p of f.payments) {
      if (!newTheirs.length) continue; // only what they said themselves
      const cents = p.amount !== null && p.amount > 0 ? Math.round(p.amount * 100) : null;
      const sure = cents !== null && amountWasSaid(c.lines, cents) ? cents : null;
      const method = p.method === "unknown" ? null : p.method;
      const date = p.date && p.date <= today && p.date > addDays(today, -60) ? p.date : undefined;
      out.push(make("payment", `${c.name} says they paid${sure === null ? "" : ` ${money(sure)}`}`, {}, { cents: sure, method, date, projectId: job?.id ?? null }));
    }
  }

  if (f.extra_work !== "none" && featureOn("prepare_it")) {
    const what = f.extra_work === "sub_bid" ? "sent a bid" : "asked for extra work";
    out.push(make("extra", `${c.name} ${what}: ${f.asks}`, {}, { extra: f.extra_work, projectId: job?.id ?? null }));
  }

  if (f.lead && !c.known && featureOn("leads")) {
    out.push(make("lead", `New lead, ${c.name}: ${f.asks}`, { draft, replyKind: draft ? "offer_visit" : null }));
  } else if (offered) {
    out.push(
      make("waiting", `${c.name} offers ${timeLabel(offered.date, offered.start)} for ${offered.what}`, { draft, replyKind: draft ? f.reply_kind : null }, { what: offered.what, date: offered.date, start: offered.start ?? undefined }),
    );
  } else if (f.needs_reply && waitsForHim) {
    out.push(make("question", `${c.name}: ${f.asks}`, { draft, replyKind: draft ? f.reply_kind : null }));
  }
  return out;
}

const plusHour = (t: string) => (t >= "23:00" ? "23:59" : `${String(Number(t.slice(0, 2)) + 1).padStart(2, "0")}${t.slice(2)}`);
