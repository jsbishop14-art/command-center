import { getSetting, setSetting } from "@/lib/kanban/state";
import { nowEastern } from "@/lib/kanban/time";
import { getAlertHours, SettingError, weekdayOf, alertsAllowed } from "@/lib/assistant/settings";
import { easternStamp } from "@/lib/kanban/time";
import { handleKey } from "./keys";
import type { CheckAnswer } from "./script";

// Settings of the texts features: Josh's own number, how long is too long, and the last permission check.

const NUMBER_KEY = "texts_my_number";
const HOURS_KEY = "texts_urgent_hours";
const CHECK_KEY = "texts_permissions";
export const DEFAULT_URGENT_HOURS = 2;

// Josh's own mobile number as a key, or null. Alerts to himself go here and nowhere else.
export function myKey(): string | null {
  return getSetting(NUMBER_KEY) || null;
}

export function setMyNumber(raw: string): string | null {
  const key = raw.trim() ? handleKey(raw) : "";
  if (key === null || key.startsWith("e:")) throw new SettingError("Enter your own mobile number with its area code.");
  setSetting(NUMBER_KEY, key);
  return key || null;
}

export function urgentHours(): number {
  const n = Number(getSetting(HOURS_KEY));
  return Number.isFinite(n) && n > 0 ? n : DEFAULT_URGENT_HOURS;
}

export function setUrgentHours(raw: string): number {
  const n = Number(raw);
  if (!raw.trim() || !Number.isFinite(n) || n < 0.5 || n > 24) throw new SettingError("Enter the waiting time as 0.5 to 24 hours.");
  setSetting(HOURS_KEY, String(n));
  return n;
}

// Minutes of the wait that fell inside alert hours, so a text at 9:00 PM is not urgent at 7:00 AM.
// Quiet days count as outside. Counted a minute at a time; stops once `enough` is reached.
export function minutesInsideHours(from: Date, to: Date, enough: number): number {
  const start = Math.max(from.getTime(), to.getTime() - 14 * 86_400_000);
  const { start: open, end: close, quietDays } = getAlertHours();
  let n = 0;
  for (let t = start; t + 60_000 <= to.getTime() && n < enough; t += 60_000) {
    const wall = easternStamp(new Date(t));
    const time = wall.slice(11, 16);
    if (time >= open && time < close && !quietDays.includes(weekdayOf(wall.slice(0, 10)))) n++;
  }
  return n;
}

export function isUrgent(since: Date, now: Date): boolean {
  if (!alertsAllowed(now)) return false;
  const enough = urgentHours() * 60;
  if (now.getTime() - since.getTime() < enough * 60_000) return false;
  return minutesInsideHours(since, now, enough) >= enough;
}

// ---- The permission check in Settings ----------------------------------------------------------------

export type Permission = { key: string; label: string; ready: boolean; detail: string };
type Saved = { at: string; list: Permission[] };

export function lastCheck(): Saved | null {
  try {
    return JSON.parse(getSetting(CHECK_KEY) ?? "null") as Saved | null;
  } catch {
    return null;
  }
}

export function saveCheck(list: Permission[]): void {
  setSetting(CHECK_KEY, JSON.stringify({ at: nowEastern(), list }));
}

// Turns the script's answer into Ready or the exact step that fixes it. `program` is the file macOS
// has to allow: the Node that runs Command Center.
export function describeCheck(a: CheckAnswer, program: string): Permission[] {
  const list: Permission[] = [];
  const add = (key: string, label: string, ready: boolean, fix: string) => list.push({ key, label, ready, detail: ready ? "Ready" : fix });
  const fullDisk = `On the Mac mini open System Settings, Privacy & Security, Full Disk Access. Press +, then Cmd-Shift-G, enter ${program} and switch it on. Then restart Command Center.`;
  const why = (state: string, what: string) =>
    state === "no_access"
      ? fullDisk
      : state === "missing"
        ? `${what} was not found on this Mac. Sign in to it once with your Apple Account, then check again.`
        : state === "changed"
          ? "macOS changed how this is stored, so reading is stopped. Nothing is lost. It needs a Command Center update."
          : "It could not be read just now. Try again in a minute.";
  if (a.messages) add("disk", "Full Disk Access (Messages)", a.messages === "ok", why(a.messages, "Messages"));
  if (a.calls) add("calls", "Full Disk Access (call history)", a.calls === "ok", why(a.calls, "FaceTime's call history"));
  if (a.voicemail) add("voicemail", "Full Disk Access (voicemail)", a.voicemail === "ok", why(a.voicemail, "Voicemail in the Phone app"));
  if (a.window) {
    add(
      "window",
      "Pressing Report Spam on screen",
      a.window === "ok",
      `On the Mac mini open System Settings, Privacy & Security, Accessibility. Press +, then Cmd-Shift-G, enter ${program} and switch it on. If macOS asks whether node may control System Events, allow it. Then check again.`,
    );
  }
  if (a.automation) {
    const allowed = a.automation === "ok";
    add(
      "automation",
      "Automation for Messages",
      allowed,
      a.automation === "not_allowed"
        ? "On the Mac mini open System Settings, Privacy & Security, Automation. Find node and switch on Messages under it."
        : "Messages did not answer. Open Messages on the Mac mini, answer any question macOS shows, then check again.",
    );
    add(
      "signed-in",
      "Messages signed in",
      allowed && (a.accounts ?? []).includes("iMessage"),
      allowed ? "On the Mac mini open Messages, Settings, iMessage, and sign in with the same Apple Account as your iPhone." : "Fix Automation first, then check again.",
    );
  }
  if (a.messages) {
    add(
      "sms",
      "Text forwarding from your iPhone",
      a.sms_seen === true || (a.accounts ?? []).includes("SMS"),
      "On your iPhone open Settings, Apps, Messages, Text Message Forwarding, and switch on the Mac mini. It shows Ready once a regular text has arrived.",
    );
  }
  return list;
}
