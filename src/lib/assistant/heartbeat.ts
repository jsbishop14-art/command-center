import { isInstalled } from "@/lib/installed";
import { nowEastern } from "@/lib/kanban/time";
import { featureOn } from "./features";
import { getHeartbeatAddress, setHeartbeatLast } from "./heartbeat-settings";

// The outage alert (CC13 spec section 2). While this Mac and the app are up, one plain GET goes to
// the address from Settings every 5 minutes. When the calls stop, the outside monitor tells Josh.
// No body, no query added, no cookie, nothing that says what this is. Only the installed copy makes
// the call; anywhere else `send` must be passed in by a test.

export const HEARTBEAT_MS = 5 * 60 * 1000;
export type SendHeartbeat = (address: string) => Promise<{ ok: boolean; status: number }>;

const realSend: SendHeartbeat = async (address) => {
  const res = await fetch(address, { method: "GET", cache: "no-store", signal: AbortSignal.timeout(10_000) });
  await res.body?.cancel();
  return { ok: res.ok, status: res.status };
};

let lastSentMs = 0;

export async function heartbeatTick(now: Date = new Date(), send?: SendHeartbeat): Promise<"off" | "waiting" | "sent" | "failed"> {
  const address = getHeartbeatAddress();
  const use = send ?? (isInstalled() ? realSend : null);
  if (!featureOn("outage_alert") || !address || !use) return "off";
  // A 1-second allowance, so a timer that fires a hair early does not skip a whole tick.
  if (now.getTime() - lastSentMs < HEARTBEAT_MS - 1000) return "waiting";
  lastSentMs = now.getTime();
  const at = nowEastern(now);
  try {
    const r = await use(address);
    setHeartbeatLast({ at, ok: r.ok, detail: r.ok ? "answered" : `answered with an error (${r.status})` });
    return r.ok ? "sent" : "failed";
  } catch {
    setHeartbeatLast({ at, ok: false, detail: "no answer" });
    return "failed";
  }
}

export function resetHeartbeatForTest(): void {
  lastSentMs = 0;
}
