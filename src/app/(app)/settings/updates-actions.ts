"use server";

import { revalidatePath } from "next/cache";
import { currentUser } from "@/lib/auth";
import { getUpdatesStatus, runCheckNow } from "@/lib/builds/updates";

// Settings → Updates: "Check for updates now" (CC12 spec §1, check 2). Runs one updater pass and
// returns its result, or on the Mac mini starts one (its result shows here when it ends). Available to both logins (Josh and Christine both use the app). No AI.

export type UpdatesCheckState = { ok?: boolean; started?: boolean; error?: string; at?: string; detail?: string };

export async function checkForUpdatesAction(
  _prev: UpdatesCheckState,
  _formData: FormData,
): Promise<UpdatesCheckState> {
  const user = currentUser();
  if (!user) return { error: "Sign in first." };
  let started: boolean;
  try {
    started = runCheckNow().started;
  } catch {
    return { error: "The updater did not start. Run the installer again (docs/install-mac.md)." };
  }
  revalidatePath("/settings");
  if (started) return { started, at: new Date().toISOString() };
  const status = getUpdatesStatus();
  return { ok: true, at: status.lastCheck?.at, detail: status.lastCheck?.detail };
}
