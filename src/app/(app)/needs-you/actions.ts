"use server";

import { revalidatePath } from "next/cache";
import { currentUser } from "@/lib/auth";
import { SettingError } from "@/lib/assistant/settings";
import { easternWallToDate } from "@/lib/kanban/time";
import { runNeedsAction } from "@/lib/needs/actions";
import { HAND, settleHands } from "@/lib/personal/hand";
import { REMINDER, settleReminders } from "@/lib/personal/reminders";
import { itemOfNeeds, skipItem } from "@/lib/sweep/items";
import { SWEEP_SOURCE } from "@/lib/sweep/kinds";
import { getNeedsItem, maySee, finishNeedsYou, skipNeedsYou, snoozeNeedsYou } from "@/lib/needs/store";

// The buttons on a Needs you item. Both logins use the list (CLAUDE section 7). `do` is finish, skip,
// snooze (with `until`, an Eastern date and time) or run:<name> for the item's own button.

export type NeedsState = { ok?: string; error?: string };

export async function needsYouAction(_prev: NeedsState, form: FormData): Promise<NeedsState> {
  const user = currentUser();
  if (!user) return { error: "Sign in first." };
  const id = Number(form.get("id"));
  const what = String(form.get("do") ?? "");
  const item = Number.isInteger(id) ? getNeedsItem(id) : null;
  if (!item || !maySee(item, user.role)) return { error: "That item was not found." };
  try {
    let ok = "";
    if (what === "finish" || what === "skip") {
      if (item.locked) return { error: "This one is closed with its own buttons." };
      // Skipping one of the sweep's drafts also teaches it that the draft was not wanted.
      const swept = what === "skip" && item.source === SWEEP_SOURCE ? itemOfNeeds(id) : null;
      const closed = swept ? skipItem(swept, user.username) : (what === "finish" ? finishNeedsYou : skipNeedsYou)(id, user.username);
      if (!closed) return { error: "That item is already closed." };
      if (item.source === REMINDER) settleReminders(); // its next date, at once
      if (item.source === HAND) settleHands(new Date(), user.role); // the giver sees it, and a card moves to Done
    } else if (what === "snooze") {
      snoozeNeedsYou(id, easternWallToDate(String(form.get("until") ?? "").slice(0, 16)));
    } else if (what.startsWith("run:")) {
      ok = await runNeedsAction(id, what.slice(4), user.role, form.has("draft") ? String(form.get("draft")) : null);
    } else {
      return { error: "That button is not known." };
    }
    revalidatePath("/", "layout");
    return { ok };
  } catch (e) {
    if (e instanceof SettingError) {
      revalidatePath("/", "layout"); // the item may now say why
      return { error: e.message };
    }
    throw e;
  }
}
