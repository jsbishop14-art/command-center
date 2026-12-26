import { createHash } from "node:crypto";
import { getDb } from "@/lib/db";
import { getSetting, setSetting } from "@/lib/kanban/state";
import { nowEastern, todayEastern } from "@/lib/kanban/time";
import { featureOn } from "@/lib/assistant/features";
import { addDays } from "@/lib/ezbinder/dates";
import { day, field, text, type Loose } from "@/lib/ezconnector/answer";
import { ConnectorError, readTool } from "@/lib/ezconnector/client";
import { hasTokens, SignInError } from "@/lib/ezconnector/oauth";

// EZ Binder's schedule for the coming days, with the times (CC20 spec section 2). get_schedule's real answer
// has not been seen yet, so every value is looked for under the names it could have, an entry with no time is
// an all-day one, and an answer with no list in it changes nothing.

export const WEEK_AHEAD = 7;
export type EzRow = { id: string; kind: "crew" | "task" | "inspection" | "holiday"; job_id: string | null; job_name: string; title: string; place: string; who: string; from_date: string; to_date: string; start_time: string | null; end_time: string | null };

// "2026-12-07T13:00:00Z", "8:00 AM", "08:00:00" or a bare date. A midnight with no hours is a day, not a time.
export function moment(v: string): { date: string | null; time: string | null } {
  const stamp = /^(\d{4}-\d{2}-\d{2})[T ](\d{2}:\d{2})(?::\d{2}(?:\.\d+)?)?\s*(Z|[+-]\d{2}:?\d{2})?$/i.exec(v.trim());
  if (stamp) {
    if (stamp[2] === "00:00" && (!stamp[3] || /z/i.test(stamp[3]))) return { date: stamp[1], time: null };
    if (!stamp[3]) return { date: stamp[1], time: stamp[2] };
    const at = new Date(v.trim().replace(" ", "T").replace(/([+-]\d{2})(\d{2})$/, "$1:$2"));
    if (Number.isNaN(at.getTime())) return { date: stamp[1], time: stamp[2] };
    const east = nowEastern(at);
    return { date: east.slice(0, 10), time: east.slice(11, 16) };
  }
  const t = /^(\d{1,2}):(\d{2})(?::\d{2})?\s*([ap])?\.?m?\.?$/i.exec(v.trim());
  if (t && Number(t[1]) < 24 && Number(t[2]) < 60) {
    const h = t[3] ? (Number(t[1]) % 12) + (/p/i.test(t[3]) ? 12 : 0) : Number(t[1]);
    return { date: null, time: `${String(h).padStart(2, "0")}:${t[2]}` };
  }
  return { date: day({ v }, "v"), time: null };
}

const FROM = ["date", "day", "work_date", "scheduled_date", "start_date", "starts_on", "starts_at", "start_at", "start", "from"];
const TO = ["end_date", "ends_on", "ends_at", "end_at", "end", "to"];
const first = (r: Loose, names: string[], part: "date" | "time") => names.map((n) => moment(text(r, n))[part]).find(Boolean) ?? null;
const clip = (s: string) => s.replace(/\s+/g, " ").trim().slice(0, 200);

function people(r: Loose): string[] {
  const lists = ["members", "crew_members", "assignees", "people", "crew", "employees"].map((n) => field(r, n)).filter(Array.isArray) as unknown[][];
  const named = lists.flat().map((p) => (typeof p === "string" ? p : text(p, "name", "full_name", "display_name")));
  const one = text(r, "member_name", "member.name", "crew_name", "crew.name", "crew", "person_name", "person.name", "employee_name", "employee.name", "worker", "worker_name", "user_name", "user.name", "team_member.name", "assigned_to", "assigned_to.name");
  return [...new Set([...named, one].map((s) => clip(s)).filter(Boolean))].slice(0, 12);
}

function toRow(r: Loose, kind: EzRow["kind"]): EzRow | null {
  if (/cancel|void|delet/i.test(text(r, "status", "state"))) return null;
  const from = first(r, FROM, "date");
  if (!from) return null;
  const allDay = field(r, "all_day", "is_all_day") === true;
  const start = allDay ? null : first(r, ["start_time", "time", "starts_at", "start_at", "start", "from"], "time");
  const title = clip(text(r, "title", "name", "task_name", "task.name", "task.title", "task", "activity", "work", "description"));
  const row = {
    kind: kind === "task" && /inspection/i.test(`${title} ${text(r, "kind", "type")}`) ? ("inspection" as const) : kind,
    job_id: text(r, "project_id", "project.id", "job_id", "job.id") || null,
    job_name: clip(text(r, "project_name", "project.name", "job_name", "job.name", "project")),
    title,
    place: clip(text(r, "location", "address", "place")),
    who: people(r).join("\n"),
    from_date: from,
    to_date: first(r, TO, "date") ?? from,
    start_time: start,
    end_time: start ? first(r, ["end_time", "ends_at", "end_at", "end", "to"], "time") : null,
  };
  if (row.to_date < row.from_date) row.to_date = row.from_date;
  const id = text(r, "id", "entry_id", "task_id", "appointment_id") || createHash("sha256").update(JSON.stringify([kind, row.job_id, row.title, row.who, row.from_date])).digest("hex").slice(0, 16);
  return { id: kind === "crew" ? `crew-${id}` : id, ...row };
}

export function scheduleRows(answer: unknown): EzRow[] {
  const list = (...names: string[]) => field(answer, ...names.flatMap((n) => [n, `schedule.${n}`]));
  const lists: [EzRow["kind"], unknown][] = [["crew", list("entries")], ["task", list("tasks", "dated_tasks")], ["task", list("appointments")]];
  if (!lists.some(([, l]) => Array.isArray(l))) throw new ConnectorError("EZ Binder's schedule could not be read.");
  const rows = lists.flatMap(([kind, l]) => (Array.isArray(l) ? (l as Loose[]).map((r) => toRow(r, kind)) : []));
  const holidays = list("company_holidays", "holidays");
  for (const h of Array.isArray(holidays) ? (holidays as unknown[]) : []) {
    const r = toRow(typeof h === "string" ? { date: h } : (h as Loose), "holiday");
    if (r) rows.push({ ...r, id: `holiday-${r.from_date}`, job_id: null, title: r.title || "Company holiday" });
  }
  return rows.filter((r): r is EzRow => !!r);
}

export const ezReadAt = (): string | null => getSetting("week_ez_at");
export const ezRows = (from: string, to: string): EzRow[] => getDb().prepare("SELECT * FROM week_ez WHERE from_date <= ? AND to_date >= ? ORDER BY from_date, id").all(to, from) as EzRow[];
export const mayReadEz = (): boolean => featureOn("ez_connector") && hasTokens();

// Read when Josh presses Refresh and every half hour while the EZ Binder connection is on. When EZ Binder does
// not answer, what was read before stays and the week says how old it is.
export async function readEzWeek(now: Date = new Date()): Promise<boolean> {
  if (!mayReadEz()) return false;
  const today = todayEastern(now);
  let rows: EzRow[];
  try {
    rows = scheduleRows(await readTool<unknown>("get_schedule", { from: today, to: addDays(today, WEEK_AHEAD) }));
  } catch (e) {
    if (!(e instanceof ConnectorError || e instanceof SignInError)) throw e;
    return false;
  }
  const db = getDb();
  db.transaction(() => {
    db.prepare("DELETE FROM week_ez").run();
    const add = db.prepare("INSERT OR REPLACE INTO week_ez (id, kind, job_id, job_name, title, place, who, from_date, to_date, start_time, end_time) VALUES (@id, @kind, @job_id, @job_name, @title, @place, @who, @from_date, @to_date, @start_time, @end_time)");
    for (const r of rows) add.run(r);
  })();
  setSetting("week_ez_at", nowEastern(now));
  return true;
}

const EVERY = 30 * 60_000;
let last = 0;
export const resetWeekForTest = (): void => void (last = 0);
export async function weekTick(now: Date = new Date()): Promise<void> {
  if (!mayReadEz() || now.getTime() - last < EVERY) return;
  last = now.getTime();
  await readEzWeek(now);
}
