import { getDb } from "@/lib/db";
import { easternStamp, easternWallToDate, nowEastern } from "@/lib/kanban/time";
import type { StartedBy } from "@/lib/claude/usage";
import { receiptsStep } from "@/lib/receipts/find";
import { sweepStep } from "@/lib/sweep/run";
import { featureOn } from "./features";
import { clearProblem, raiseProblem } from "./problems";
import { getSweepSchedule, getSweepSince, SettingError, weekdayOf } from "./settings";

// The scheduled sweep (ASSISTANT-HANDOFF section 3). The days and times are read from Settings on
// every tick, so a change applies at once. A time that was missed (Mac asleep or off) runs once when
// the app is back, however many were missed. Each scheduled time is claimed in the database first,
// so it can never run twice.

// What a sweep does. Each step runs only while its switch is on.
export type SweepStep = { feature: string; label: string; run: (now: Date, startedBy: StartedBy) => Promise<string> };
export const SWEEP_STEPS: SweepStep[] = [
  { feature: "text_email_sweep", label: "Text and email sweep", run: sweepStep },
  { feature: "receipts", label: "Receipts", run: receiptsStep },
];

const LOOK_BACK_DAYS = 7;
const ON_TIME_MS = 5 * 60_000;

function daysBefore(date: string, n: number): string {
  return new Date(new Date(`${date}T12:00:00Z`).getTime() - n * 86_400_000).toISOString().slice(0, 10);
}

// The newest scheduled time at or before now that counts, or null. Older missed ones are passed over.
export function latestSlot(now: Date = new Date()): string | null {
  const { days, times } = getSweepSchedule();
  const wall = easternStamp(now).slice(0, 16);
  const since = getSweepSince() ?? "";
  for (let back = 0; back <= LOOK_BACK_DAYS; back++) {
    const date = daysBefore(wall.slice(0, 10), back);
    if (!days.includes(weekdayOf(date))) continue;
    for (const time of [...times].reverse()) {
      const slot = `${date}T${time}`;
      if (slot <= wall) return slot > since ? slot : null;
    }
  }
  return null;
}

// The next time it will run, for Settings.
export function nextSlot(now: Date = new Date()): string | null {
  const { days, times } = getSweepSchedule();
  const wall = easternStamp(now).slice(0, 16);
  for (let ahead = 0; ahead <= 7; ahead++) {
    const date = daysBefore(wall.slice(0, 10), -ahead);
    if (!days.includes(weekdayOf(date))) continue;
    const time = times.find((t) => `${date}T${t}` > wall);
    if (time) return `${date}T${time}`;
  }
  return null;
}

export type SweepRun = {
  id: number;
  slot: string | null;
  reason: "schedule" | "catch-up" | "button";
  by: string | null;
  startedAt: string;
  finishedAt: string | null;
  result: string;
};

export function lastSweep(): SweepRun | null {
  const r = getDb().prepare("SELECT * FROM assistant_runs ORDER BY id DESC LIMIT 1").get() as
    | { id: number; slot: string | null; reason: SweepRun["reason"]; by: string | null; started_at: string; finished_at: string | null; result: string }
    | undefined;
  return r
    ? { id: r.id, slot: r.slot, reason: r.reason, by: r.by, startedAt: r.started_at, finishedAt: r.finished_at, result: r.result }
    : null;
}

const g = globalThis as unknown as { __ccSweeping?: boolean };

async function run(slot: string | null, reason: SweepRun["reason"], by: string | null, now: Date, startedBy: StartedBy = "sweep"): Promise<string | null> {
  if (g.__ccSweeping) return null; // one at a time; a scheduled time is picked up on a later tick
  g.__ccSweeping = true;
  try {
    const claimed = getDb()
      .prepare("INSERT INTO assistant_runs (slot, reason, by, started_at) VALUES (?, ?, ?, ?) ON CONFLICT(slot) DO NOTHING")
      .run(slot, reason, by, nowEastern(now));
    if (claimed.changes === 0) return null;
    const results: string[] = [];
    for (const step of SWEEP_STEPS) {
      if (!featureOn(step.feature)) continue;
      const key = `sweep:${step.feature}`;
      try {
        results.push(await step.run(now, startedBy));
        clearProblem(key);
      } catch {
        // One step failing does not stop the others. The reason stays general: an error's own text
        // could quote a message.
        raiseProblem({ key, label: step.label, reason: "This part of the sweep failed. The rest ran. It is tried again at the next sweep." });
        results.push(`${step.label}: failed`);
      }
    }
    const result = results.length ? results.join(". ") : "Nothing to do. No feature that uses the sweep is on.";
    getDb().prepare("UPDATE assistant_runs SET finished_at = ?, result = ? WHERE id = ?").run(nowEastern(), result, claimed.lastInsertRowid);
    return result;
  } finally {
    g.__ccSweeping = false;
  }
}

// Called by the ticker. Returns the slot it ran, or null.
export async function sweepTick(now: Date = new Date()): Promise<string | null> {
  if (!featureOn("sweep_schedule")) return null;
  const slot = latestSlot(now);
  if (!slot || getDb().prepare("SELECT 1 FROM assistant_runs WHERE slot = ?").get(slot)) return null;
  const late = now.getTime() - easternWallToDate(slot).getTime() > ON_TIME_MS;
  return (await run(slot, late ? "catch-up" : "schedule", null, now)) === null ? null : slot;
}

// Run now in Settings.
export async function sweepNow(by: string, now: Date = new Date()): Promise<string> {
  if (!featureOn("sweep_schedule")) throw new SettingError("Turn on the Scheduled sweep switch first.");
  const result = await run(null, "button", by, now);
  if (result === null) throw new SettingError("A sweep is already running.");
  return result;
}

// With Sync, on demand (ASSISTANT-HANDOFF section 4). It does not need the schedule. null = no feature
// that uses the sweep is on, so Sync has nothing to say about it.
export async function sweepWithSync(by: string, now: Date = new Date()): Promise<string | null> {
  if (!SWEEP_STEPS.some((s) => featureOn(s.feature))) return null;
  return (await run(null, "button", by, now, "sync")) ?? "A sweep is already running";
}
