import { askForCapIfDue } from "@/lib/claude/usage";
import { dailyToolCheck } from "@/lib/ezconnector/client";
import { switchOn } from "./features";
import { heartbeatTick } from "./heartbeat";
import { sweepTick } from "./sweep";
import { textsTick } from "@/lib/texts/follow";
import { commandsTick } from "@/lib/sweep/commands";
import { sweepUpkeep } from "@/lib/sweep/run";
import { auditTick } from "@/lib/audit/store";
import { stalledTick } from "@/lib/builds/stalled";
import { dayTick, jobsTick } from "@/lib/day/tick";
import { followUpTick } from "@/lib/money/followups";
import { settleStuck } from "@/lib/money/payments";
import { checksTick } from "@/lib/personal/checks";
import { handsTick } from "@/lib/personal/hand";
import { packagesTick } from "@/lib/personal/packages";
import { remindersTick } from "@/lib/personal/reminders";
import { tripsTick } from "@/lib/personal/trips";
import { weekTick } from "@/lib/week/ez";

// The app's own timer for the Assistant, started once when the server starts (src/instrumentation.ts).
// Every part checks its own switch, so with every switch off a tick does nothing.

export const TICK_MS = 30_000;

export async function tick(now: Date = new Date()): Promise<void> {
  const parts: (() => unknown)[] = [
    () => heartbeatTick(now),
    () => sweepTick(now),
    () => dailyToolCheck(now),
    async () => {
      await textsTick(now);
      await commandsTick(now);
    },
    () => sweepUpkeep(now),
    () => auditTick(now),
    () => followUpTick(now),
    () => jobsTick(now),
    () => dayTick(now),
    () => weekTick(now),
    () => stalledTick(now),
    () => remindersTick(now),
    () => handsTick(now),
    () => packagesTick(now),
    () => tripsTick(now),
    () => checksTick(now),
    () => (switchOn("payments") ? settleStuck() : null),
    () => (switchOn("needs_you") ? askForCapIfDue(now) : false),
  ];
  // Side by side, so a slow part (EZ Binder not answering) never delays the outage-alert call.
  const done = await Promise.allSettled(parts.map(async (p) => p()));
  for (const d of done) {
    if (d.status === "rejected") console.error(`assistant timer: ${d.reason instanceof Error ? d.reason.name : "error"}`);
  }
}

const g = globalThis as unknown as { __ccTicker?: ReturnType<typeof setInterval> };

export function startTicker(): void {
  if (g.__ccTicker) return;
  g.__ccTicker = setInterval(() => void tick(), TICK_MS);
  g.__ccTicker.unref();
}
