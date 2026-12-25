"use server";

import { revalidatePath } from "next/cache";
import { currentUser } from "@/lib/auth";
import { SettingError } from "@/lib/assistant/settings";
import { fillIn } from "@/lib/money/payments";

// The Money screen's one form (CC16 spec section 3): what a message did not say about a payment. It writes
// nothing to EZ Binder. Josh's only; the code behind it says so again.

export type MoneyState = { ok?: string; error?: string };

export async function paymentAction(_prev: MoneyState, form: FormData): Promise<MoneyState> {
  const user = currentUser();
  if (!user) return { error: "Sign in first." };
  if (user.role !== "josh") return { error: "Only Josh can do that." };
  const field = (name: string) => String(form.get(name) ?? "");
  try {
    const ok = fillIn(Number(form.get("id")), { projectId: field("project"), amount: field("amount"), method: field("method"), paidOn: field("date") }, user.role);
    revalidatePath("/", "layout");
    return { ok };
  } catch (e) {
    if (e instanceof SettingError) return { error: e.message };
    throw e;
  }
}
