import { isInstalled } from "@/lib/installed";
import { modelFor } from "@/lib/claude/models";
import { getWeeklyCap, readMeters } from "@/lib/claude/usage";
import { connectorStatus, toolCheck } from "@/lib/ezconnector/state";
import { listFeatures } from "./features";
import { getHeartbeatAddress, getHeartbeatLast } from "./heartbeat-settings";
import { getAlertHours, getPeople, getSweepSchedule } from "./settings";
import { showKey } from "@/lib/texts/keys";
import { Directory } from "@/lib/texts/people";
import { lastCheck, myKey, urgentHours } from "@/lib/texts/settings";
import { sweepSettings } from "@/lib/sweep/view";
import { lastSweep, nextSlot } from "./sweep";

// Everything the Assistant section of Settings shows.
export function assistantView(now: Date = new Date()) {
  const features = listFeatures();
  const on = (key: string) => features.find((f) => f.key === key)!.on;
  return {
    features,
    meters: readMeters(now),
    cap: getWeeklyCap(),
    models: { sorting: modelFor("sorting"), drafting: modelFor("drafting") },
    sweep: { ...getSweepSchedule(), on: on("sweep_schedule"), next: on("sweep_schedule") ? nextSlot(now) : null, last: lastSweep() },
    alerts: getAlertHours(),
    people: getPeople(),
    heartbeat: { address: getHeartbeatAddress(), last: getHeartbeatLast() },
    connector: { ...connectorStatus(), on: on("ez_connector"), tools: toolCheck() },
    texts: { number: myKey() ? showKey(myKey()!) : "", hours: urgentHours(), check: lastCheck(), unmatched: new Directory().unmatched() },
    sweeping: sweepSettings(now),
    installed: isInstalled(),
  };
}

export type AssistantView = ReturnType<typeof assistantView>;
