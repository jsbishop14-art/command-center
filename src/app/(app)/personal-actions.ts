"use server";

import { revalidatePath } from "next/cache";
import { currentUser } from "@/lib/auth";
import { featureOn } from "@/lib/assistant/features";
import { SettingError } from "@/lib/assistant/settings";
import type { Board } from "@/lib/boards";
import type { Area } from "@/lib/kanban/types";
import { give, takeBack } from "@/lib/personal/hand";
import { seenHand, type HandKind } from "@/lib/personal/hand-log";
import { addList, removeList } from "@/lib/personal/lists";
import { hidePackage } from "@/lib/personal/packages";
import { closeReminder, removeReminder, saveReminder, type Who } from "@/lib/personal/reminders";
import type { Repeat, Unit } from "@/lib/personal/repeat";
import { addPacking, confirmTrip, refuseTrip, removePart } from "@/lib/personal/trips";
import type { Role, User } from "@/lib/users";

// Every button on the personal screens (CC18): reminders, lists, packages, trips and handing over. Both logins
// use them. Only Josh says whether a trip is his: the bookings come from his mailbox. `do` names the button,
// and nothing works while its switch is off.

export type PersonalState = { ok?: string; error?: string; id?: number };

const text = (f: FormData, name: string) => String(f.get(name) ?? "");
const id = (f: FormData) => Number(text(f, "id"));
const onlyJosh = (r: Role) => {
  if (r !== "josh") throw new SettingError("Only Josh can do that.");
};

function repeatOf(f: FormData): Repeat {
  const [n, unit] = [Number(text(f, "n")), text(f, "unit") as Unit];
  const kind = text(f, "kind");
  if (kind === "weekday") return { kind, day: Number(text(f, "weekday")) };
  if (kind === "last_day") return { kind };
  return { kind: kind === "after" ? "after" : "every", n, unit };
}
function centsOf(f: FormData): number | null {
  const s = text(f, "amount").replace(/[$,\s]/g, "");
  if (!s) return null;
  return /^\d+(\.\d{1,2})?$/.test(s) ? Math.round(Number(s) * 100) : NaN;
}

const DO: Record<string, [feature: string, run: (f: FormData, user: User) => string | PersonalState]> = {
  "reminder-save": ["reminders", (f, u) => {
    const old = text(f, "id") ? id(f) : null;
    const r = saveReminder(old, {
      title: text(f, "title"), area: text(f, "area") as Area, board: text(f, "board") as Board, who: text(f, "who") as Who, repeat: repeatOf(f), due: text(f, "due"),
      lead: Number(text(f, "lead") || "0"), notes: text(f, "notes"), link: text(f, "link"), cents: centsOf(f),
    }, u.username);
    return { ok: "Saved", id: r.id };
  }],
  "reminder-done": ["reminders", (f, u) => (closeReminder(id(f), "done", u.username), "Done")],
  "reminder-skip": ["reminders", (f, u) => (closeReminder(id(f), "skipped", u.username), "Skipped")],
  "reminder-remove": ["reminders", (f) => (removeReminder(id(f)), "Removed")],
  "list-add": ["shared_lists", (f, u) => ({ ok: "Added", id: addList(text(f, "name"), u.username) })],
  "list-remove": ["shared_lists", (f) => (removeList(id(f)), "Removed")],
  "package-hide": ["packages", (f) => (hidePackage(id(f)), "Taken off the list")],
  "trip-mine": ["trips", (f, u) => (onlyJosh(u.role), confirmTrip(id(f)))],
  "trip-not-mine": ["trips", (f, u) => (onlyJosh(u.role), refuseTrip(id(f)))],
  "trip-part-remove": ["trips", (f, u) => (onlyJosh(u.role), removePart(id(f)), "Taken off the trip")],
  "trip-packing": ["trips", (f, u) => ({ ok: "Added to Lists", id: addPacking(id(f), text(f, "list"), u.username) })],
  give: ["hand_over", (f, u) => (give(text(f, "kind") as HandKind, text(f, "ref"), u.role), "Given")],
  "take-back": ["hand_over", (f, u) => (takeBack(id(f), u.role), "Taken back")],
  "hand-seen": ["hand_over", (f, u) => (seenHand(id(f), u.role), "OK")],
};

export async function personalAction(_prev: PersonalState, form: FormData): Promise<PersonalState> {
  const user = currentUser();
  if (!user) return { error: "Sign in first." };
  const what = text(form, "do");
  if (!Object.hasOwn(DO, what)) return { error: "That button is not known." };
  const [feature, run] = DO[what];
  if (!featureOn(feature)) return { error: "That is switched off in Settings." };
  try {
    const said = run(form, user);
    revalidatePath("/", "layout");
    return typeof said === "string" ? { ok: said } : said;
  } catch (e) {
    if (e instanceof SettingError) return { error: e.message };
    throw e;
  }
}
