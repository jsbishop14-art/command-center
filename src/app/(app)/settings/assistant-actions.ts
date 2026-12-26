"use server";

import { spawn } from "node:child_process";
import path from "node:path";
import { revalidatePath } from "next/cache";
import { currentUser } from "@/lib/auth";
import { isInstalled } from "@/lib/installed";
import { setSwitch } from "@/lib/assistant/features";
import { setHeartbeatAddress } from "@/lib/assistant/heartbeat-settings";
import { getPeople, PEOPLE_LISTS, setAlertHours, setPeople, setSweepSchedule, SettingError, type PeopleSettings } from "@/lib/assistant/settings";
import { runCheck } from "@/lib/texts/check";
import { myKey, setMyNumber, setUrgentHours } from "@/lib/texts/settings";
import { handleKey } from "@/lib/texts/keys";
import { addAccount, forgetColumns, removeAccount } from "@/lib/audit/store";
import { setDay, type DaySettings } from "@/lib/day/settings";
import { saidWrong, setStopped } from "@/lib/personal/checks";
import { setSheet } from "@/lib/permits/sheet";
import { forgetPermits } from "@/lib/permits/store";
import { setEstimateDays } from "@/lib/money/followups";
import { recheckCards } from "@/lib/receipts/find";
import { setAllowedAddress } from "@/lib/mail/send";
import { setDeliveryPerson } from "@/lib/sweep/land";
import { allAutoOff, setAuto } from "@/lib/sweep/learn";
import { setAutoSpam } from "@/lib/sweep/spam";
import { sweepNow } from "@/lib/assistant/sweep";
import { setModel } from "@/lib/claude/models";
import { overrideCap, setWeeklyCap } from "@/lib/claude/usage";
import { checkTools, ConnectorError, testConnection } from "@/lib/ezconnector/client";
import { disconnect, SignInError } from "@/lib/ezconnector/oauth";

// The Settings cards (CC13 spec section 2, by category since CC20). Both logins may use it (CLAUDE section 7). `do`
// names what to save; anything refused comes back as one plain sentence.

export type AssistantState = { ok?: string; error?: string };

const DO: Record<string, (f: FormData, by: string) => string | Promise<string>> = {
  switch: (f, by) => {
    const on = f.get("on") === "1";
    if (text(f, "key").startsWith("report_")) onlyJosh(by); // it presses buttons in his Messages
    setSwitch(text(f, "key"), on);
    return on ? "On" : "Off";
  },
  sweep: (f) => {
    setSweepSchedule({ days: days(f, "day"), times: f.getAll("time").map(String) });
    return "Saved";
  },
  "sweep-now": (_f, by) => sweepNow(by),
  cap: (f) => (setWeeklyCap(text(f, "cap")) === null ? "Saved. No cap." : "Saved"),
  "cap-override": () => {
    overrideCap();
    return "Claude runs again until Monday at 2:00 AM.";
  },
  models: (f) => {
    setModel("sorting", text(f, "sorting"));
    setModel("drafting", text(f, "drafting"));
    return "Saved";
  },
  alerts: (f) => {
    setAlertHours({ start: text(f, "start"), end: text(f, "end"), quietDays: days(f, "quiet") });
    return "Saved";
  },
  people: (f) => {
    // Only the lists of the card he saved: each feature's card has its own.
    setPeople({ ...getPeople(), ...Object.fromEntries(PEOPLE_LISTS.filter((k) => f.has(k)).map((k) => [k, text(f, k).split("\n")])) } as PeopleSettings);
    if (f.has("cardEndings")) recheckCards(); // receipts set aside for a card that is now on the list
    return "Saved";
  },
  heartbeat: (f) => (setHeartbeatAddress(text(f, "address")) ? "Saved" : "Saved. The outage alert is off."),
  texts: (f, by) => {
    if (f.has("hours")) setUrgentHours(text(f, "hours"));
    if (!f.has("number")) return "Saved";
    // Approvals by text are read from this number's own conversation, so only Josh sets it.
    if (by !== "josh" && handleKey(text(f, "number")) !== myKey()) throw new SettingError("Only Josh can change his number.");
    return setMyNumber(text(f, "number")) ? "Saved" : "Saved. With no number, the urgent alert sends no text.";
  },
  "texts-check": () => runCheck(),
  "sweep-mail": (f, by) => {
    onlyJosh(by);
    if (f.has("work")) setAllowedAddress("summary", text(f, "work"));
    if (f.has("receipt")) setAllowedAddress("receipt", text(f, "receipt"));
    return "Saved";
  },
  "delivery-person": (f) => (setDeliveryPerson(text(f, "person")) ? "Saved" : "Saved. Deliveries then wait on Needs you."),
  "auto-send": (f, by) => {
    setAuto(text(f, "kind"), f.get("on") === "1", by);
    return f.get("on") === "1" ? "On" : "Off";
  },
  "auto-send-off": (_f, by) => {
    allAutoOff(by);
    return "All off";
  },
  "auto-spam": (f, by) => {
    setAutoSpam(f.get("on") === "1", by);
    return f.get("on") === "1" ? "On" : "Off";
  },
  "account-add": (f, by) => {
    onlyJosh(by);
    return addAccount({ name: text(f, "name"), kind: text(f, "kind"), last4: text(f, "last4"), cards: text(f, "cards") });
  },
  "account-remove": (f, by) => {
    onlyJosh(by);
    return removeAccount(Number(f.get("id")));
  },
  "account-columns": (f, by) => {
    onlyJosh(by);
    return forgetColumns(Number(f.get("id")));
  },
  "old-wrong": (f, by) => {
    onlyJosh(by); // they are his own scheduled checks
    return saidWrong(text(f, "key"));
  },
  "old-stopped": (f, by) => {
    onlyJosh(by);
    return setStopped(text(f, "key"), f.get("on") === "1");
  },
  "estimate-days": (f) => {
    setEstimateDays(text(f, "days"));
    return "Saved";
  },
  day: (f) => {
    // Each card saves its own part; the rest stays as it was.
    const n = (name: string) => (text(f, name).trim() === "" ? NaN : Number(text(f, name)));
    const words = ["crewAt", "crewTextAt", "logsAt", "morningAt", "base"].filter((k) => f.has(k)).map((k) => [k, text(f, k)]);
    const numbers = ["weeklyDay", "prepMinutes", "cushion", "stalledHours"].filter((k) => f.has(k)).map((k) => [k, n(k)]);
    setDay(Object.fromEntries([...words, ...numbers]) as Partial<DaySettings>);
    return "Saved";
  },
  // The one sheet of his Google account the app may read.
  "permit-sheet": (f, by) => {
    onlyJosh(by);
    const chosen = setSheet(text(f, "link"), text(f, "tab"));
    forgetPermits(); // what the sheet before it said
    return chosen ? "Saved" : "Saved. No sheet is read.";
  },
  "ez-test": async () => {
    const said = await testConnection();
    await checkTools();
    return said;
  },
  "ez-disconnect": () => {
    disconnect();
    return "Disconnected";
  },
  pause: () => {
    if (!isInstalled()) return "This is not the installed copy, so nothing was paused.";
    // Its own process group, because the app is one of the things it stops.
    spawn("/bin/sh", [path.join(process.cwd(), "scripts", "service.sh"), "pause"], { detached: true, stdio: "ignore" }).unref();
    return "Pausing. If an update is being installed it keeps running, so try again later.";
  },
};

function onlyJosh(by: string): void {
  if (by !== "josh") throw new SettingError("Only Josh can change this.");
}
function text(f: FormData, name: string): string {
  return String(f.get(name) ?? "");
}
function days(f: FormData, name: string): number[] {
  return f.getAll(name).map(Number);
}

export async function assistantAction(_prev: AssistantState, form: FormData): Promise<AssistantState> {
  const user = currentUser();
  if (!user) return { error: "Sign in first." };
  const what = text(form, "do");
  if (!Object.hasOwn(DO, what)) return { error: "That button is not known." };
  try {
    const ok = await DO[what](form, user.username);
    revalidatePath("/", "layout");
    return { ok };
  } catch (e) {
    revalidatePath("/", "layout");
    if (e instanceof SettingError || e instanceof ConnectorError || e instanceof SignInError) return { error: e.message };
    throw e;
  }
}
