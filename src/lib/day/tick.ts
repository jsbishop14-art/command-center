import { nowEastern } from "@/lib/kanban/time";
import { featureOn } from "@/lib/assistant/features";
import { ConnectorError } from "@/lib/ezconnector/client";
import { SignInError } from "@/lib/ezconnector/oauth";
import { crewTick } from "@/lib/jobs/crew";
import { logsTick } from "@/lib/jobs/logs";
import { punchTick } from "@/lib/jobs/punch";
import { cityTick } from "@/lib/permits/city";
import { permitsTick } from "@/lib/permits/store";
import { refreshJobs } from "@/lib/texts/people";
import { morningTick } from "./briefs";
import { drivesTick } from "./drives";
import { prepTick } from "./facts";
import { daySyncedAt, syncDay } from "./stops";
import { pruneAnswers } from "@/lib/week/view";

// The timed parts of CC17, each behind its own switch. Nothing here asks Claude.

const USES_JOBS = ["punch_items", "permits", "day_plan", "prep_brief"];
export const USES_CALENDAR = ["day_plan", "prep_brief", "morning_brief", "daily_recap", "weekly_preview"];
const EVERY = 10 * 60_000;
const last = { sync: 0, jobs: 0 };
export const resetDayForTest = (): void => void Object.assign(last, { sync: 0, jobs: 0 });

export async function jobsTick(now: Date = new Date()): Promise<void> {
  if (USES_JOBS.some(featureOn) && now.getTime() - last.jobs >= 30 * 60_000) {
    last.jobs = now.getTime();
    await refreshJobs(now).catch((e) => {
      if (!(e instanceof ConnectorError || e instanceof SignInError)) throw e; // yesterday's job list still works
    });
  }
  await each([crewTick, logsTick, punchTick, permitsTick, cityTick], now);
}

export async function dayTick(now: Date = new Date()): Promise<void> {
  if (!USES_CALENDAR.some(featureOn)) return;
  // The calendars every ten minutes, and at once the first time.
  if (now.getTime() - last.sync >= EVERY || !daySyncedAt()) {
    last.sync = now.getTime();
    if (await syncDay(now)) pruneAnswers(now); // answers about the week, over once an entry has moved
  }
  await each([drivesTick, prepTick, morningTick], now);
}

// One part failing does not stop the next.
async function each(parts: ((now: Date) => Promise<unknown>)[], now: Date): Promise<void> {
  for (const p of parts) {
    try {
      await p(now);
    } catch (e) {
      console.error(`${p.name} at ${nowEastern(now).slice(11, 16)}: ${e instanceof Error ? e.name : "error"}`);
    }
  }
}
