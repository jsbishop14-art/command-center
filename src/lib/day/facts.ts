import { getDb } from "@/lib/db";
import { nowEastern, todayEastern } from "@/lib/kanban/time";
import { addDays } from "@/lib/ezbinder/dates";
import { featureOn } from "@/lib/assistant/features";
import { ConnectorError, readTool } from "@/lib/ezconnector/client";
import { day, records, text } from "@/lib/ezconnector/answer";
import { SignInError } from "@/lib/ezconnector/oauth";
import { jobNamed } from "@/lib/jobs/named";
import { countPunch } from "@/lib/jobs/punch";
import { listDue } from "@/lib/money/followups";
import { addNeedsYou, openFrom, settleNeedsYou } from "@/lib/needs/store";
import { listPermits, type Permit } from "@/lib/permits/store";
import { maskNumbers } from "@/lib/receipts/mask";
import { money, rankJobs, type JobText } from "@/lib/receipts/words";
import { findItems, isOpen } from "@/lib/sweep/items";
import { handleKey } from "@/lib/texts/keys";
import { Directory } from "@/lib/texts/people";
import { readMessages, ScriptError } from "@/lib/texts/script";
import { getThread } from "@/lib/texts/store";
import { mayUseTexts } from "@/lib/texts/view";
import { listContacts } from "@/lib/deals/store";
import type { Role } from "@/lib/users";
import { dayLabel, getDay } from "./settings";
import { timeOf } from "./plan";
import { findStop, stopsBetween, type Owner, type Stop } from "./stops";

// The prep brief (CC17 spec section 2): one page for each meeting or site visit, ready an hour before. What
// EZ Binder says is read then and kept; messages, money and promises are read when Josh opens the page and
// are never kept or shown to anyone else.

export const PREP_SOURCE = "prep_brief";
type Facts = { punch: string[] | null; log: { date: string; words: string } | null; logRead: boolean };

export async function gather(s: Stop, now: Date): Promise<Facts> {
  const facts: Facts = { punch: null, log: null, logRead: false };
  if (s.jobId) {
    const quiet = (e: unknown) => {
      if (!(e instanceof ConnectorError || e instanceof SignInError)) throw e;
    };
    facts.punch = await countPunch(s.jobId, now).catch((e) => (quiet(e), null));
    const today = todayEastern(now);
    try {
      const logs = records(await readTool<unknown>("list_daily_logs", { project_id: s.jobId, from: addDays(today, -60), to: today }));
      const last = logs.flatMap((r) => {
        const date = day(r, "date", "log_date", "day", "work_date", "created_at");
        return date ? [{ date, words: maskNumbers([text(r, "summary", "notes", "work_performed", "description", "body")].join("")).slice(0, 600) }] : [];
      });
      facts.log = last.sort((a, b) => b.date.localeCompare(a.date))[0] ?? null;
      facts.logRead = true;
    } catch (e) {
      quiet(e);
    }
  }
  getDb().prepare("INSERT INTO day_briefs (ref, facts, at) VALUES (?, ?, ?) ON CONFLICT(ref) DO UPDATE SET facts = excluded.facts, at = excluded.at").run(s.ref, JSON.stringify(facts), nowEastern(now));
  return facts;
}
const savedFacts = (ref: string): { facts: Facts; at: string } | null => {
  const r = getDb().prepare("SELECT facts, at FROM day_briefs WHERE ref = ?").get(ref) as { facts: string; at: string } | undefined;
  return r ? { facts: JSON.parse(r.facts) as Facts, at: r.at } : null;
};

// A meeting or a site visit: somebody else is invited, or it is at an address, or it is about a job.
export const isMeeting = (s: Stop): boolean => !s.allDay && (s.guests > 0 || !!s.address || !!s.jobId);

export async function prepTick(now: Date = new Date()): Promise<void> {
  if (!featureOn(PREP_SOURCE) || !featureOn("needs_you")) return;
  const today = todayEastern(now);
  const lead = getDay().prepMinutes * 60_000;
  const live = new Set<string>();
  for (const owner of ["josh", "christine"] as Owner[]) {
    for (const s of stopsBetween(owner, today, addDays(today, 1))) {
      const start = new Date(s.start).getTime();
      if (!isMeeting(s) || start <= now.getTime() || start - now.getTime() > lead) continue;
      const ref = `${s.ref}:${s.start.slice(0, 16)}`; // moved to another time is ready again
      live.add(ref);
      if (getDb().prepare("SELECT 1 FROM needs_you WHERE source = ? AND source_ref = ?").get(PREP_SOURCE, ref)) continue;
      await gather(s, now);
      addNeedsYou({ source: PREP_SOURCE, sourceLabel: "Prep brief", ref, board: owner, title: `${timeOf(s.start)} ${s.title}: the prep brief is ready`, job: s.jobName || null, actions: [{ kind: "link", label: "Open the brief", href: `/day/${s.ref}` }], at: nowEastern(now) });
    }
  }
  // It started, moved or was taken off the calendar.
  for (const i of openFrom(PREP_SOURCE)) if (!live.has(i.sourceRef)) settleNeedsYou(PREP_SOURCE, i.sourceRef, nowEastern(now));
}

export function permitsOf(job: JobText): Permit[] {
  return listPermits().filter((p) => (rankJobs([p.client, p.address].filter(Boolean).join(" "), [job])[0]?.score ?? 0) >= 0.6);
}

export type Prep = {
  stop: Stop;
  who: string[];
  job: JobText | null;
  readAt: string | null;
  punch: string[] | null;
  log: Facts["log"];
  logRead: boolean;
  permits: Permit[];
  // Josh's alone: null for anybody else, so the page leaves the whole part out.
  messages: { name: string; key: string; lines: { mine: boolean; text: string; at: string }[]; problem: string }[] | null;
  owed: string[] | null;
  promises: { title: string; needsId: number | null }[] | null;
};

export async function prepBrief(ref: string, viewer: Role, now: Date = new Date()): Promise<Prep | null> {
  const stop = findStop(ref);
  if (!stop) return null;
  const job = stop.jobId ? ((getDb().prepare("SELECT project_id AS id, name, number, client_name AS client, address FROM texts_jobs WHERE project_id = ?").get(stop.jobId) as JobText | undefined) ?? null) : null;
  const people = listContacts().filter((c) => c.name.length > 3 && stop.title.toLowerCase().includes(c.name.toLowerCase()));
  const saved = savedFacts(ref);
  const facts = saved?.facts ?? (await gather(stop, now));
  const mine = mayUseTexts(viewer) && stop.owner === "josh";
  const near = (words: string) => !!job && jobNamed(words, [job]) !== null;
  return {
    stop, job,
    who: [...new Set([job?.client ?? "", ...people.map((p) => p.name)].filter(Boolean))],
    readAt: saved?.at ?? nowEastern(now),
    punch: featureOn("punch_items") || facts.punch?.length ? facts.punch : null,
    log: facts.log, logRead: facts.logRead,
    permits: job && featureOn("permits") ? permitsOf(job) : [],
    messages: mine && featureOn("texts") ? await lastMessages(stop.jobId, people.flatMap((p) => [handleKey(p.phone), ...p.emails.map(handleKey)])) : null,
    owed: mine ? listDue("overdue_invoices").filter((d) => job && (d.project.toLowerCase() === job.name.toLowerCase() || (!!d.client && d.client.toLowerCase() === job.client.toLowerCase()))).map((d) => `${d.what}: ${d.cents === null ? "amount not read" : money(d.cents)}, due ${dayLabel(d.date)}`) : null,
    promises: mine ? findItems("kind = 'promise' AND state = 'landed'").filter((i) => isOpen(i) && ((!!job && i.job?.toLowerCase() === job.name.toLowerCase()) || near(i.title) || people.some((p) => p.name === i.data.name))).map((i) => ({ title: i.title, needsId: i.needsId })) : null,
  };
}

const LAST = 5;
async function lastMessages(jobId: string | null, more: (string | null)[]): Promise<NonNullable<Prep["messages"]>> {
  const r = jobId ? (getDb().prepare("SELECT client_keys FROM texts_jobs WHERE project_id = ?").get(jobId) as { client_keys: string } | undefined) : undefined;
  const directory = new Directory();
  // The same rule as the Texts screen: someone left out, personal or spam is never read.
  const keys = [...new Set([...(JSON.parse(r?.client_keys ?? "[]") as string[]), ...more])].filter((k): k is string => !!k && directory.person(k).standing === "work" && !!getThread(k));
  if (!keys.length) return [];
  let words: Awaited<ReturnType<typeof readMessages>> = {};
  let problem = "";
  try {
    words = await readMessages(keys.map((key) => ({ key, guids: getThread(key)!.guids })), LAST, directory.leftOutKeys());
  } catch (e) {
    if (!(e instanceof ScriptError)) throw e;
    problem = "Messages cannot be read right now.";
  }
  return keys.map((key) => ({
    key, problem, name: directory.person(key).name,
    lines: (words[key] ?? []).filter((m) => m.kind === "text").map((m) => ({ mine: m.mine, text: m.text || "Attachment", at: nowEastern(new Date(m.at)) })),
  }));
}
