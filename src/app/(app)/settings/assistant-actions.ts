"use server";

import { spawn } from "node:child_process";
import path from "node:path";
import { revalidatePath } from "next/cache";
import { currentUser } from "@/lib/auth";
import { isInstalled } from "@/lib/installed";
import { setSwitch } from "@/lib/assistant/features";
import { setHeartbeatAddress } from "@/lib/assistant/heartbeat-settings";
import { PEOPLE_LISTS, setAlertHours, setPeople, setSweepSchedule, SettingError, type PeopleSettings } from "@/lib/assistant/settings";
import { runCheck } from "@/lib/texts/check";
import { setMyNumber, setUrgentHours } from "@/lib/texts/settings";
import { sweepNow } from "@/lib/assistant/sweep";
import { setModel } from "@/lib/claude/models";
import { overrideCap, setWeeklyCap } from "@/lib/claude/usage";
import { checkTools, ConnectorError, testConnection } from "@/lib/ezconnector/client";
import { disconnect, SignInError } from "@/lib/ezconnector/oauth";

// Settings, Assistant section (CC13 spec section 2). Both logins may use it (CLAUDE section 7). `do`
// names what to save; anything refused comes back as one plain sentence.

export type AssistantState = { ok?: string; error?: string };

const DO: Record<string, (f: FormData, by: string) => string | Promise<string>> = {
  switch: (f) => {
    const on = f.get("on") === "1";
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
    setPeople(Object.fromEntries(PEOPLE_LISTS.map((k) => [k, text(f, k).split("\n")])) as PeopleSettings);
    return "Saved";
  },
  heartbeat: (f) => (setHeartbeatAddress(text(f, "address")) ? "Saved" : "Saved. The outage alert is off."),
  texts: (f) => {
    setUrgentHours(text(f, "hours"));
    return setMyNumber(text(f, "number")) ? "Saved" : "Saved. With no number, the urgent alert sends no text.";
  },
  "texts-check": () => runCheck(),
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
