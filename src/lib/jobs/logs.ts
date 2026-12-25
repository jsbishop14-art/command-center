import { getDb } from "@/lib/db";
import { getSetting, setSetting } from "@/lib/kanban/state";
import { nowEastern, todayEastern } from "@/lib/kanban/time";
import { addDays } from "@/lib/ezbinder/dates";
import { featureOn } from "@/lib/assistant/features";
import { dayLabel, getDay } from "@/lib/day/settings";
import { ConnectorError, readTool } from "@/lib/ezconnector/client";
import { day, records, text } from "@/lib/ezconnector/answer";
import { SignInError } from "@/lib/ezconnector/oauth";
import { jobPlace, linkTo } from "@/lib/links";
import { addNeedsYou, openFrom, settleNeedsYou, updateNeedsYou } from "@/lib/needs/store";

// Missing daily logs (CC17 spec section 1): each morning, the days in the last 14 that have clocked time and
// no log, one item for each job. The item follows EZ Binder and goes when the last log is filed.

export const LOGS_SOURCE = "missing_logs";
export type Missing = { projectId: string; job: string; days: string[] };

export function missingIn(answer: unknown, from: string, to: string): Missing[] {
  const by = new Map<string, Missing>();
  const add = (projectId: string, job: string, d: string | null) => {
    if (!d || d < from || d > to) return;
    const key = projectId || job || "job";
    const m = by.get(key) ?? { projectId, job: job || "Job not named", days: [] };
    if (!m.days.includes(d)) m.days.push(d);
    by.set(key, m);
  };
  for (const r of records(answer)) {
    const [id, job] = [text(r, "project_id", "project.id"), text(r, "project_name", "project.name", "job_name", "project", "job")];
    const inside = [r.dates, r.days, r.missing_dates].find(Array.isArray) as unknown[] | undefined;
    if (inside) for (const d of inside) add(id, job, typeof d === "string" ? day({ d }, "d") : day(d, "date", "day"));
    else add(id, job, day(r, "date", "day", "log_date", "work_date"));
  }
  return [...by.values()].map((m) => ({ ...m, days: m.days.sort() })).sort((a, b) => a.days[0].localeCompare(b.days[0]));
}

const HOUR = 3_600_000;
let tried = 0;
export const resetLogsForTest = (): void => void (tried = 0);

// Every morning, and once an hour while something is missing, so a log filed later clears its item.
export async function logsTick(now: Date = new Date()): Promise<void> {
  if (!featureOn(LOGS_SOURCE) || !featureOn("needs_you")) return;
  const today = todayEastern(now);
  if (nowEastern(now).slice(11, 16) < getDay().logsAt) return;
  const morning = getSetting("logs_checked") !== today;
  if (now.getTime() - tried < (morning ? HOUR / 2 : HOUR) || (!morning && openFrom(LOGS_SOURCE).length === 0)) return;
  tried = now.getTime();
  const [from, to] = [addDays(today, -14), addDays(today, -1)];
  let list: Missing[];
  try {
    list = missingIn(await readTool<unknown>("find_missing_daily_logs", { from, to }), from, to);
  } catch (e) {
    if (!(e instanceof ConnectorError || e instanceof SignInError)) throw e;
    return; // what is open stays as it was, and it is asked again in half an hour
  }
  setSetting("logs_checked", today);
  const open = openFrom(LOGS_SOURCE);
  const jobOf = (ref: string) => ref.slice(0, -11);
  for (const i of open) if (!list.some((m) => keyOf(m) === jobOf(i.sourceRef))) settleNeedsYou(LOGS_SOURCE, i.sourceRef, nowEastern(now));
  for (const m of list) {
    const title = `${m.job}: ${m.days.length} daily log${m.days.length === 1 ? "" : "s"} missing`;
    const detail = `Time was clocked and no log was filed: ${m.days.map(dayLabel).join(", ")}`;
    const has = open.find((i) => jobOf(i.sourceRef) === keyOf(m));
    if (has) {
      updateNeedsYou(has.id, { title, detail });
      continue;
    }
    // One he closed comes back only when a newer day is missing.
    const ref = `${keyOf(m)}:${m.days[m.days.length - 1]}`;
    if (getDb().prepare("SELECT 1 FROM needs_you WHERE source = ? AND source_ref = ?").get(LOGS_SOURCE, ref)) continue;
    addNeedsYou({ source: LOGS_SOURCE, sourceLabel: "Daily logs", ref, title, detail, job: m.job, actions: [linkTo(jobPlace(m.projectId))], at: nowEastern(now) });
  }
}
const keyOf = (m: Missing) => m.projectId || m.job;
