"use server";

import { revalidatePath } from "next/cache";
import { currentUser } from "@/lib/auth";
import { featureOn } from "@/lib/assistant/features";
import { SettingError } from "@/lib/assistant/settings";
import { addStatement, compare, expenseIsFine, linkRow, markRow, noActivity, reconcile, removeFile, reopenAccount, setBalances, undoRow } from "@/lib/audit/store";
import { refreshJobs } from "@/lib/texts/people";
import type { CsvLook, Mapping } from "@/lib/audit/statement";

// The Statement audit screen's buttons (CC16 spec section 2). They decide things, so all are Josh's only.

export type AuditActionState = { ok?: string; error?: string; columns?: CsvLook };
const text = (f: FormData, name: string) => String(f.get(name) ?? "");

function mappingFrom(f: FormData): Mapping | undefined {
  if (!f.has("col-date")) return undefined;
  const col = (name: string) => (/^\d{1,3}$/.test(text(f, `col-${name}`)) ? Number(text(f, `col-${name}`)) : null);
  const m = { head: "", date: col("date"), text: col("text"), amount: col("amount"), out: col("out"), in: col("in"), card: col("card"), balance: col("balance"), outIs: text(f, "outIs") === "plus" ? ("plus" as const) : ("minus" as const) };
  if (m.date === null || m.text === null) throw new SettingError("Pick the date and description columns.");
  if (m.amount === null && (m.out === null || m.in === null)) throw new SettingError("Pick the amount column, or both the money out and money in columns.");
  return { ...m, date: m.date, text: m.text, ...(m.amount === null ? {} : { out: null, in: null }) };
}

async function run(what: string, f: FormData, by: string): Promise<AuditActionState> {
  const month = text(f, "month");
  const id = Number(f.get("id"));
  switch (what) {
    case "statement": {
      const file = f.get("file");
      if (!(file instanceof File) || !file.size) return { error: "Pick the statement file first." };
      const r = await addStatement({ month, accountId: id, name: file.name, data: Buffer.from(await file.arrayBuffer()), mapping: mappingFrom(f) }, by);
      return r.kind === "added" ? { ok: r.said } : { columns: r.look };
    }
    case "balances":
      return { ok: setBalances(id, text(f, "opening"), text(f, "closing"), by) };
    case "remove-file":
      return { ok: removeFile(id, by) };
    case "none":
      return { ok: noActivity(month, id, by) };
    case "compare":
      return { ok: await compare(month) };
    case "mark":
      if (text(f, "mark") === "job") await refreshJobs().catch(() => false); // yesterday's job list still works
      return { ok: markRow(id, text(f, "mark"), text(f, "note"), by) };
    case "same":
      return { ok: linkRow(id, text(f, "kind"), text(f, "ref"), by) };
    case "undo":
      return { ok: undoRow(id, by) };
    case "fine":
      return { ok: expenseIsFine(text(f, "expense"), text(f, "note"), by) };
    case "reconcile":
      return { ok: reconcile(month, id, by) };
    case "reopen":
      return { ok: reopenAccount(month, id, by) };
    default:
      return { error: "That button is not known." };
  }
}

export async function auditAction(_prev: AuditActionState, form: FormData): Promise<AuditActionState> {
  const user = currentUser();
  if (!user) return { error: "Sign in first." };
  if (user.role !== "josh") return { error: "Only Josh can do that." };
  if (!featureOn("statement_audit")) return { error: "The statement audit is switched off in Settings." };
  try {
    const r = await run(text(form, "do"), form, user.role);
    revalidatePath("/", "layout");
    return r;
  } catch (e) {
    revalidatePath("/", "layout");
    if (e instanceof SettingError) return { error: e.message };
    throw e;
  }
}
