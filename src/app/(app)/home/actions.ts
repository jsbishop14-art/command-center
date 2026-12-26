"use server";

import { revalidatePath } from "next/cache";
import { currentUser } from "@/lib/auth";
import { answerWeek, forgetAnswer, WeekError } from "@/lib/week/view";

// The buttons on the combined week (CC20): Same, Different, "Not the same, show both", and taking an answer
// back. Both logins see the same week and may answer. It changes only what is shown: no calendar and nothing
// in EZ Binder is touched.

export type WeekState = { error?: string };

export async function weekAction(_prev: WeekState, form: FormData): Promise<WeekState> {
  const user = currentUser();
  if (!user) return { error: "Sign in first." };
  const what = String(form.get("do") ?? "");
  const keys = form.getAll("key").map(String);
  try {
    if (what === "same" || what === "different") answerWeek(keys, what, user.username);
    else if (what === "forget" && keys.length === 2) forgetAnswer(keys[0], keys[1]);
    else return { error: "That button is not known." };
  } catch (e) {
    if (!(e instanceof WeekError)) throw e;
    revalidatePath("/home");
    return { error: e.message };
  }
  revalidatePath("/home");
  return {};
}
