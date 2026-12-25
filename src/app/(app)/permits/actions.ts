"use server";

import { revalidatePath } from "next/cache";
import { currentUser } from "@/lib/auth";
import { featureOn } from "@/lib/assistant/features";
import { SettingError } from "@/lib/assistant/settings";
import { GoogleError } from "@/lib/mail/api";
import { cityTick, tryCityAgain } from "@/lib/permits/city";
import { readPermits } from "@/lib/permits/store";

// The Permits screen's two buttons (CC17). Both only read.

export async function readPermitsAction(): Promise<void> {
  if (!currentUser() || !featureOn("permits")) return;
  try {
    await readPermits();
  } catch (e) {
    if (!(e instanceof GoogleError || e instanceof SettingError)) throw e; // the screen says why, from Problems
  }
  revalidatePath("/", "layout");
}

export async function cityAgainAction(form: FormData): Promise<void> {
  if (!currentUser() || !featureOn("permits")) return;
  tryCityAgain(String(form.get("host") ?? ""));
  await cityTick();
  revalidatePath("/permits");
}
