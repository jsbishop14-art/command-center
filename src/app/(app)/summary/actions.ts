"use server";

import { revalidatePath } from "next/cache";
import { currentUser } from "@/lib/auth";
import { SettingError } from "@/lib/assistant/settings";
import { settleNeedsYou } from "@/lib/needs/store";
import { findItems } from "@/lib/sweep/items";
import { SWEEP_SOURCE } from "@/lib/sweep/kinds";
import { revertChange } from "@/lib/sweep/land";
import { approveReview, dropReview } from "@/lib/sweep/run";
import { notSpam } from "@/lib/sweep/spam";
import { mayUseTexts } from "@/lib/texts/view";

// The buttons on the Summary screen (CC15). Every one is Josh's alone.

export type SummaryState = { ok?: string; error?: string };

export async function summaryAction(_prev: SummaryState, form: FormData): Promise<SummaryState> {
  const user = currentUser();
  if (!user || !mayUseTexts(user.role)) return { error: "Only Josh can use this screen." };
  const what = String(form.get("do") ?? "");
  const id = Number(form.get("id"));
  try {
    let ok = "";
    if (what === "approve-all") ok = await approveReview("all", user.role);
    else if (what === "drop-all") ok = dropReview("all", user.role);
    else if (what === "approve") ok = await approveReview([id], user.role);
    else if (what === "drop") ok = dropReview([id], user.role);
    else if (what === "revert") ok = await revertChange(id, user.role);
    else if (what === "not-spam") {
      const key = String(form.get("key") ?? "");
      notSpam(key, user.role, new Date());
      for (const i of findItems("kind = 'spam' AND thread = ?", key)) settleNeedsYou(SWEEP_SOURCE, String(i.id));
      ok = "Back on the Texts screen within a minute.";
    } else return { error: "That button is not known." };
    revalidatePath("/", "layout");
    return { ok };
  } catch (e) {
    if (e instanceof SettingError) return { error: e.message };
    throw e;
  }
}
