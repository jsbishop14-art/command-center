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
import { listAccounts } from "@/lib/audit/store";
import { estimateDays } from "@/lib/money/followups";
import { getDay } from "@/lib/day/settings";
import { googleReady } from "@/lib/mail/api";
import { PERMIT_SHEET, sheetChoice } from "@/lib/permits/sheet";
import { permitsReadAt } from "@/lib/permits/store";
import { oldChecks } from "@/lib/personal/checks";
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
    money: { accounts: auditAccounts(), estimateDays: estimateDays() },
    day: { ...getDay(), sheet: sheetChoice(), permits: googleReady(PERMIT_SHEET), permitsReadAt: permitsReadAt() },
    oldChecks: oldChecks(),
    installed: isInstalled(),
  };
}

function auditAccounts() {
  const all = listAccounts();
  return all.filter((a) => a.parentId === null).map((a) => {
    const under = all.filter((c) => c.parentId === a.id);
    return { id: a.id, name: a.name, kind: a.kind, last4: a.last4, cards: under.map((c) => `${c.name} (${c.last4})`), mapped: [a, ...under].filter((c) => c.mapping).map((c) => ({ id: c.id, name: c.name })) };
  });
}

export type AssistantView = ReturnType<typeof assistantView>;
