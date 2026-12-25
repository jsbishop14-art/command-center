import { getDb } from "@/lib/db";
import { getSetting, setSetting } from "@/lib/kanban/state";
import { nowEastern, todayEastern } from "@/lib/kanban/time";
import { addDays } from "@/lib/ezbinder/dates";
import { featureOn } from "@/lib/assistant/features";
import { alertsAllowed, weekdayOf } from "@/lib/assistant/settings";
import { clock, dayLabel, getDay } from "@/lib/day/settings";
import { ConnectorError, readTool } from "@/lib/ezconnector/client";
import { day, field, text, type Loose } from "@/lib/ezconnector/answer";
import { SignInError } from "@/lib/ezconnector/oauth";
import { linkTo, outside } from "@/lib/links";
import { addNeedsYou, openFrom, settleNeedsYou } from "@/lib/needs/store";
import { sendToSelf } from "@/lib/texts/send";

// Tomorrow's crew schedule (CC17 spec section 1). Sunday to Thursday: nobody on tomorrow's schedule in EZ
// Binder and no company holiday makes an item, and an hour later one text to himself. Dated tasks alone do
// not count. The item goes when the schedule is set, or when the day has come.

export const CREW_SOURCE = "crew_check";

// Whether this row is about that day. One with no date at all is, because only that day was asked for.
function covers(r: Loose, date: string): boolean {
  const from = day(r, "date", "day", "work_date", "scheduled_date", "start_date", "starts_on", "from", "start");
  const to = day(r, "end_date", "ends_on", "to", "end") ?? from;
  return !from || (from <= date && date <= (to ?? from));
}

export function crewIn(answer: unknown, date: string): "set" | "none" | "holiday" {
  const list = (v: unknown): Loose[] | null => (Array.isArray(v) ? (v as Loose[]) : null);
  const entries = list(field(answer, "entries", "schedule.entries"));
  // An answer without the list is not "nobody": saying so would be a false alarm.
  if (!entries) throw new ConnectorError("EZ Binder's schedule could not be read.");
  if (entries.some((e) => covers(e, date) && !/cancel|void|delet/i.test(text(e, "status", "state")))) return "set";
  const holidays = list(field(answer, "company_holidays", "holidays")) ?? [];
  return holidays.some((h) => (typeof h === "string" ? String(h).slice(0, 10) === date : covers(h, date))) ? "holiday" : "none";
}

const EVERY = 5 * 60_000;
let asked = 0;
export const resetCrewForTest = (): void => void (asked = 0);

export async function crewTick(now: Date = new Date()): Promise<void> {
  if (!featureOn(CREW_SOURCE) || !featureOn("needs_you")) return;
  const today = todayEastern(now);
  const time = nowEastern(now).slice(11, 16);
  const s = getDay();
  for (const i of openFrom(CREW_SOURCE)) if (i.sourceRef.slice(-10) <= today) settleNeedsYou(CREW_SOURCE, i.sourceRef, nowEastern(now));
  const tomorrow = addDays(today, 1);
  if (weekdayOf(today) > 4 || time < s.crewAt || getSetting("crew_done") === tomorrow || now.getTime() - asked < EVERY) return;
  asked = now.getTime();
  const down = `down:${tomorrow}`;
  let found: ReturnType<typeof crewIn>;
  try {
    found = crewIn(await readTool<unknown>("get_schedule", { from: tomorrow, to: tomorrow }), tomorrow);
  } catch (e) {
    if (!(e instanceof ConnectorError || e instanceof SignInError)) throw e;
    if (!seen(down)) {
      addNeedsYou({ source: CREW_SOURCE, sourceLabel: "Crew schedule", ref: down, title: `Tomorrow's crew schedule could not be checked`, detail: `${e.message} It is tried again every 5 minutes, and this goes away when EZ Binder answers.`, actions: [linkTo({ to: "ezbinder" })], at: nowEastern(now) });
    }
    return;
  }
  settleNeedsYou(CREW_SOURCE, down, nowEastern(now));
  if (found !== "none") {
    settleNeedsYou(CREW_SOURCE, tomorrow, nowEastern(now));
    setSetting("crew_done", tomorrow);
    return;
  }
  if (!seen(tomorrow)) {
    addNeedsYou({ source: CREW_SOURCE, sourceLabel: "Crew schedule", ref: tomorrow, title: `Nobody is on the crew schedule for tomorrow, ${dayLabel(tomorrow)}`, detail: "Dated tasks do not count. This goes away once the schedule is set in EZ Binder.", actions: [linkTo({ to: "ezbinder" })], at: nowEastern(now) });
  }
  const open = openFrom(CREW_SOURCE).some((i) => i.sourceRef === tomorrow);
  if (!open || time < s.crewTextAt || !alertsAllowed(now) || getSetting("crew_texted") === tomorrow) return;
  setSetting("crew_texted", tomorrow); // before it goes, so a crash can lose it but never repeat it
  await sendToSelf([`Command Center: nobody is on the crew schedule for tomorrow, ${dayLabel(tomorrow)}. Checked at ${clock(time)}.`, outside("/go/ezbinder/open")].filter(Boolean).join("\n"), now, "crew");
}

const seen = (ref: string): boolean => !!getDb().prepare("SELECT 1 FROM needs_you WHERE source = ? AND source_ref = ?").get(CREW_SOURCE, ref);
