"use server";

import { revalidatePath } from "next/cache";
import { currentUser } from "@/lib/auth";
import { setFlexible } from "@/lib/day/stops";

// "Time can move" on the Day screen (CC17). It only marks the stop in this app: the calendar is not touched.
export async function flexibleAction(form: FormData): Promise<void> {
  if (!currentUser()) return;
  setFlexible(String(form.get("ref") ?? ""), form.get("on") === "1");
  revalidatePath("/day");
}
