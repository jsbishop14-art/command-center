"use server";

import { revalidatePath } from "next/cache";
import { currentUser } from "@/lib/auth";
import { featureOn } from "@/lib/assistant/features";
import { SettingError } from "@/lib/assistant/settings";
import { enterJob, fileAnyway, fileOverhead, filePersonal, lookAgain, overheadWasSent, pickJob, putBack, reopen, saveFixes, type Outcome } from "@/lib/receipts/enter";
import { dropReceipt, receiptsStep } from "@/lib/receipts/find";

// The Receipts screen's buttons (CC16 spec section 1). Every one that files something is Josh's only, and
// the code behind each says so again. Both logins may look for new ones and drop a file.

export type ReceiptState = { ok?: string; error?: string; again?: { do: string; why: string } };

const text = (f: FormData, name: string) => String(f.get(name) ?? "");

async function run(what: string, id: number, f: FormData, by: string): Promise<string | Outcome> {
  const again = what.endsWith("-again");
  switch (what) {
    case "enter":
    case "enter-again":
      saveFixes(id, { supplier: text(f, "supplier"), date: text(f, "date"), total: text(f, "total") }, by);
      return enterJob(id, { projectId: text(f, "project"), lineId: text(f, "line") || null, again }, by);
    case "overhead":
    case "overhead-again":
      saveFixes(id, { supplier: text(f, "supplier"), date: text(f, "date"), total: text(f, "total") }, by);
      return fileOverhead(id, { again }, by);
    case "personal":
      return filePersonal(id, by);
    case "back":
      return putBack(id, by);
    case "pick":
      saveFixes(id, { supplier: text(f, "supplier"), date: text(f, "date"), total: text(f, "total") }, by);
      return pickJob(id, text(f, "job"), by);
    case "anyway":
      return fileAnyway(id, by);
    case "look":
      return lookAgain(id, by);
    case "was-sent":
      return overheadWasSent(id, true, by);
    case "not-sent":
      return overheadWasSent(id, false, by);
    case "reopen":
      return reopen(id, by);
    default:
      throw new SettingError("That button is not known.");
  }
}

export async function receiptAction(_prev: ReceiptState, form: FormData): Promise<ReceiptState> {
  const user = currentUser();
  if (!user) return { error: "Sign in first." };
  if (user.role !== "josh") return { error: "Only Josh can file a receipt." };
  const what = text(form, "do");
  try {
    const r = await run(what, Number(form.get("id")), form, user.role);
    revalidatePath("/", "layout");
    if (typeof r === "string") return { ok: r };
    return r.kind === "done" ? { ok: r.said } : { again: { do: `${what}-again`, why: r.why } };
  } catch (e) {
    revalidatePath("/", "layout");
    if (e instanceof SettingError) return { error: e.message };
    throw e;
  }
}

export async function lookForReceipts(): Promise<ReceiptState> {
  if (!currentUser()) return { error: "Sign in first." };
  if (!featureOn("receipts")) return { error: "Receipts are switched off in Settings." };
  const said = await receiptsStep(new Date(), "button");
  revalidatePath("/", "layout");
  return { ok: said };
}

export async function dropReceipts(_prev: ReceiptState, form: FormData): Promise<ReceiptState> {
  if (!currentUser()) return { error: "Sign in first." };
  const files = form.getAll("file").filter((f): f is File => f instanceof File && f.size > 0).slice(0, 10);
  if (!files.length) return { error: "Pick a photo or a PDF first." };
  const said: string[] = [];
  const wrong: string[] = [];
  for (const f of files) {
    const name = files.length > 1 ? `File ${files.indexOf(f) + 1}: ` : "";
    try {
      said.push(name + (await dropReceipt(f.name, Buffer.from(await f.arrayBuffer()))));
    } catch (e) {
      if (!(e instanceof SettingError)) throw e;
      wrong.push(name + e.message);
    }
  }
  revalidatePath("/", "layout");
  return { ...(said.length ? { ok: said.join(" ") } : {}), ...(wrong.length ? { error: wrong.join(" ") } : {}) };
}
