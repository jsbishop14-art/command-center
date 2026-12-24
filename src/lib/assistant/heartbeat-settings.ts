import { getSetting, setSetting } from "@/lib/kanban/state";
import { SettingError } from "./settings";

// The outage-alert address (CC13 spec section 2). Empty means off. It belongs to a free outside
// monitor Josh picks; the call to it carries no data, so nothing about the household is in it.

const ADDRESS_KEY = "assistant_heartbeat_address";
const LAST_KEY = "assistant_heartbeat_last";

export function getHeartbeatAddress(): string {
  return getSetting(ADDRESS_KEY) ?? "";
}

export function setHeartbeatAddress(raw: string): string {
  const value = raw.trim();
  if (value !== "") {
    let url: URL;
    try {
      url = new URL(value);
    } catch {
      throw new SettingError("That is not a web address. Copy the whole address from the monitor, starting with https://");
    }
    if (url.protocol !== "https:") throw new SettingError("The address must start with https://");
    if (url.username || url.password) throw new SettingError("The address must not contain a user name or password.");
  }
  setSetting(ADDRESS_KEY, value);
  return value;
}

export type HeartbeatLast = { at: string; ok: boolean; detail: string };

export function getHeartbeatLast(): HeartbeatLast | null {
  const raw = getSetting(LAST_KEY);
  if (!raw) return null;
  try {
    return JSON.parse(raw) as HeartbeatLast;
  } catch {
    return null;
  }
}

export function setHeartbeatLast(last: HeartbeatLast): void {
  setSetting(LAST_KEY, JSON.stringify(last));
}
