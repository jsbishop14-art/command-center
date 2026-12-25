import { getDb } from "@/lib/db";
import { nowEastern, todayEastern } from "@/lib/kanban/time";
import { addDays } from "@/lib/ezbinder/dates";
import { featureOn } from "@/lib/assistant/features";
import { SettingError } from "@/lib/assistant/settings";
import { ConnectorError, readTool, writeTool } from "@/lib/ezconnector/client";
import { expensesIn, linesIn, text, type Expense, type Line } from "@/lib/ezconnector/answer";
import { SignInError } from "@/lib/ezconnector/oauth";
import { toolCheck } from "@/lib/ezconnector/state";
import { GoogleError } from "@/lib/mail/api";
import { allowedAddress, MailRefused, maySendMail, sendMail } from "@/lib/mail/send";
import { receiptFile } from "./file";
import { openJobs, receiptName, showItem, suggest } from "./item";
import { lineByClaude } from "./claude";
import { rankLines } from "./lines";
import { maskNumbers } from "./mask";
import { findReceipts, getReceipt, updateReceipt, type Receipt } from "./store";
import { money, supplierClose, supplierKey, toCents } from "./words";
import { ClaudeError } from "@/lib/claude/run";

// Filing a receipt Josh confirmed (CC16 spec section 1). A job receipt becomes one EZ Binder expense and
// never an email. An overhead receipt becomes one email to accounting and never an expense. The receipt is
// claimed for one of them before anything leaves, and the database refuses a row that has both.

export type Fixes = { supplier?: string; date?: string; total?: string; po?: string };
export type Outcome = { kind: "done"; said: string } | { kind: "again"; why: string };

const onlyJosh = (by: string) => {
  if (by !== "josh") throw new SettingError("Only Josh can file a receipt.");
};
const plain = (e: unknown): string => {
  if (e instanceof ConnectorError) return [e.message, e.reason && maskNumbers(e.reason)].filter(Boolean).join(" ");
  if (e instanceof SignInError || e instanceof GoogleError || e instanceof MailRefused || e instanceof SettingError) return e.message;
  throw e;
};

function openOne(id: number, states: Receipt["state"][] = ["open"]): Receipt {
  const r = getReceipt(id);
  if (!r || !states.includes(r.state)) throw new SettingError("That receipt is already handled.");
  return r;
}

// What he typed over the reading. Anything not a real value is refused with a plain sentence.
export function saveFixes(id: number, f: Fixes, by: string): Receipt {
  onlyJosh(by);
  const r = openOne(id, ["open", "aside"]);
  const c: Partial<Receipt> = {};
  if (f.supplier !== undefined) {
    c.supplier = maskNumbers(f.supplier).trim().slice(0, 80);
    c.supplierKey = supplierKey(c.supplier);
  }
  if (f.po !== undefined) c.po = maskNumbers(f.po).trim().slice(0, 60);
  if (f.date !== undefined && f.date !== "") {
    if (!/^20\d{2}-\d{2}-\d{2}$/.test(f.date) || Number.isNaN(Date.parse(f.date)) || new Date(f.date).toISOString().slice(0, 10) !== f.date) throw new SettingError("Pick a real date.");
    c.date = f.date;
  }
  if (f.total !== undefined && f.total.trim()) {
    const cents = toCents(f.total);
    if (!cents) throw new SettingError("Enter the total as dollars and cents.");
    c.cents = cents;
    c.kind = cents < 0 ? "refund" : "receipt";
  }
  updateReceipt(id, c);
  return getReceipt(id)!;
}

function complete(r: Receipt, today: string): { supplier: string; date: string; cents: number } {
  if (!r.supplier.trim()) throw new SettingError("Enter the supplier first.");
  if (!r.date) throw new SettingError("Enter the date first.");
  if (r.date > addDays(today, 1)) throw new SettingError("That date has not come yet.");
  if (!r.cents) throw new SettingError("Enter the total first.");
  return { supplier: r.supplier, date: r.date, cents: r.cents };
}

// ---- Looks already entered ----------------------------------------------------------------------------------

const NEAR_DAYS = 3;
const near = (a: string, b: string) => Math.abs(Date.parse(a) - Date.parse(b)) <= NEAR_DAYS * 86_400_000;
const said = (d: string) => new Date(`${d}T12:00:00Z`).toLocaleDateString("en-US", { month: "short", day: "numeric", timeZone: "UTC" });

// The same supplier and total around the same date: in EZ Binder, or filed or waiting here. null = none.
export function sameAs(r: Receipt, expenses: Expense[]): string | null {
  if (!r.date || !r.cents || !r.supplier) return null;
  const e = expenses.find((x) => x.cents === r.cents && near(x.date, r.date!) && supplierClose(x.supplier, r.supplier));
  if (e) return `Looks already entered: EZ Binder has ${e.supplier}, ${money(e.cents)}, ${said(e.date)}${e.project ? ` on ${e.project}` : ""}`;
  const other = findReceipts("id != ? AND cents = ? AND date IS NOT NULL AND state NOT IN ('back', 'aside')", r.id, r.cents).find((x) => near(x.date!, r.date!) && supplierClose(x.supplier, r.supplier));
  if (!other) return null;
  const where = other.state === "sent" ? "was forwarded to accounting" : other.state === "personal" ? "was marked personal" : other.state === "open" ? "is also waiting here" : "was entered from here";
  return `Looks already entered: ${receiptName(other)} ${where}`;
}
export const expensesAround = async (from: string, to: string): Promise<Expense[]> => expensesIn(await readTool<unknown>("list_expenses", { from: addDays(from, -NEAR_DAYS), to: addDays(to, NEAR_DAYS) }));

// ---- Choosing the job --------------------------------------------------------------------------------------

// He picked a job. The lines are ranked for it by code; Claude is asked once if code has no clear choice.
export async function pickJob(id: number, projectId: string, by: string, now: Date = new Date()): Promise<string> {
  onlyJosh(by);
  openOne(id);
  if (!openJobs().some((j) => j.id === projectId)) throw new SettingError("That job is not open in EZ Binder.");
  updateReceipt(id, { projectId });
  await askLines([id], "button");
  showItem(id, now);
  const r = getReceipt(id)!;
  return r.lines[0] ? `${r.projectName}. First suggestion: ${r.lines[0].name}. Confirm the line to enter it.` : `${r.projectName}. Open it to enter it.`;
}

// Suggests job and lines for these receipts, with one question to Claude for all that code cannot settle.
export async function askLines(ids: number[], startedBy: "sweep" | "sync" | "button"): Promise<void> {
  const jobs = openJobs();
  const unsure = ids.flatMap((id) => {
    const lines = suggest(id, jobs);
    return lines ? [{ id, lines }] : [];
  });
  if (!unsure.length) return;
  try {
    const answers = await lineByClaude(unsure.map((u) => ({ ...getReceipt(u.id)!, job: getReceipt(u.id)!.projectName, lines: u.lines })), startedBy);
    unsure.forEach((u, i) => {
      const pick = u.lines.find((l) => l.id === answers[i].id);
      const r = getReceipt(u.id)!;
      const lines = pick ? [{ id: pick.id, name: pick.name, why: `Claude's suggestion${answers[i].why ? `: ${answers[i].why}` : ""}` }, ...r.lines.filter((l) => l.id !== pick.id)].slice(0, 3) : r.lines;
      updateReceipt(u.id, { askedLine: true, lines });
    });
  } catch (e) {
    if (!(e instanceof ClaudeError)) throw e;
    // Off, or at the weekly cap: code's own order stays. An answer that could not be used was still a try.
    if (e.kind === "invalid") for (const u of unsure) updateReceipt(u.id, { askedLine: true });
  }
}

// ---- Filing ----------------------------------------------------------------------------------------------------

// Takes the receipt for one way of filing. Only one press can win, and it is written before anything is sent.
function claim(id: number, c: { filedAs: "job" | "overhead"; projectId?: string; projectName?: string; lineId?: string | null; lineName?: string; firstLine?: string | null }, by: string, now: Date): void {
  const won = getDb().prepare("UPDATE receipts SET state = 'entering', filed_as = ?, filed_at = ?, filed_by = ? WHERE id = ? AND state = 'open' AND expense_id IS NULL AND mailed_at IS NULL").run(c.filedAs, nowEastern(now), by, id).changes === 1;
  if (!won) throw new SettingError("That receipt is already being filed.");
  const { filedAs: _f, ...rest } = c;
  updateReceipt(id, { ...rest, note: "" });
  showItem(id, now); // if the app stops half way, the item says so
}
function release(id: number, note: string, now: Date): never {
  updateReceipt(id, { state: "open", filedAs: null, filedAt: null, filedBy: null, note });
  showItem(id, now);
  throw new SettingError(note);
}

export async function enterJob(id: number, c: { projectId: string; lineId: string | null; again?: boolean }, by: string, now: Date = new Date()): Promise<Outcome> {
  onlyJosh(by);
  if (!featureOn("receipts")) throw new SettingError("Receipts are switched off in Settings.");
  const r = openOne(id);
  const v = complete(r, todayEastern(now));
  const job = openJobs().find((j) => j.id === c.projectId);
  if (!job) throw new SettingError("Pick a job first.");
  let lines: Line[];
  let file: Awaited<ReturnType<typeof receiptFile>>;
  try {
    // Read again now: a line may have been added or removed since this morning.
    lines = linesIn(await readTool<unknown>("get_project", { project_id: job.id }));
    if (!c.again) {
      const same = sameAs(r, await expensesAround(v.date, v.date));
      if (same) return { kind: "again", why: same };
    }
    file = await receiptFile(r);
  } catch (e) {
    throw new SettingError(plain(e));
  }
  const line = lines.find((l) => l.id === c.lineId) ?? null;
  if (lines.length && !line) throw new SettingError("Pick the line item first.");
  const suggested = r.projectId === job.id && r.lines.length ? r.lines : rankLines({ ...r, projectId: job.id }, lines).lines;
  claim(id, { filedAs: "job", projectId: job.id, projectName: job.name, lineId: line?.id ?? null, lineName: line?.name ?? "", firstLine: lines.length > 1 ? (suggested[0]?.id ?? null) : null }, by, now);
  updateReceipt(id, { lineCount: lines.length });

  const lineField = toolCheck().lineItem;
  const about = maskNumbers(r.items.length ? r.items.join(", ") : r.note).slice(0, 400);
  const args = {
    project_id: job.id,
    supplier: v.supplier,
    amount: v.cents / 100,
    expense_date: v.date,
    description: [!lineField && line ? `Line: ${line.name}` : "", v.cents < 0 ? "Refund" : "", about].filter(Boolean).join(". "),
    ...(lineField && line ? { line_item_id: line.id } : {}),
    ...(file ? { receipt_file_name: file.name, receipt_mime_type: file.type, receipt_file_base64: file.data.toString("base64") } : {}),
  };
  let made = "";
  try {
    const answer = await writeTool<unknown>("create_expense", args, { kind: "item", itemId: r.needsId!, by: "josh" });
    made = text(answer, "expense.id", "expense_id", "id");
  } catch (e) {
    const why = plain(e);
    if (e instanceof ConnectorError && e.refused) release(id, `EZ Binder did not take it. ${why}`, now);
    updateReceipt(id, { note: `${why} It is not certain whether it was entered` });
  }
  return { kind: "done", said: await readBack(id, made, now) };
}

// Reads the expense back and compares it with what he confirmed. Also behind Look again, for an entry whose
// answer never came: only when EZ Binder does not have it may it be entered again.
export async function readBack(id: number, made: string, now: Date = new Date()): Promise<string> {
  const r = getReceipt(id)!;
  let list: Expense[];
  try {
    list = await expensesAround(r.date!, r.date!);
  } catch (e) {
    updateReceipt(id, { note: `${plain(e)} Press Look again to see whether it was entered` });
    showItem(id, now);
    return "Not certain yet. EZ Binder could not be read back.";
  }
  const used = new Set(findReceipts("expense_id IS NOT NULL AND id != ?", id).map((x) => x.expenseId));
  const free = list.filter((e) => !used.has(e.id));
  const mine = made ? list.find((e) => e.id === made) : free.find((e) => e.cents === r.cents && e.projectId === r.projectId && e.date === r.date && supplierClose(e.supplier, r.supplier));
  if (made && used.has(made)) {
    // EZ Binder answers the same request twice in 10 minutes with the first entry.
    release(id, "EZ Binder took this for a repeat of one you just entered, so nothing was added. If it is a second purchase, enter it again in 10 minutes", now);
  }
  if (!mine && !made) release(id, "It is not in EZ Binder, so nothing was entered. You can enter it again", now);
  const line = r.lineId ? { id: r.lineId, name: r.lineName } : null;
  const wrong = !mine
    ? ["it could not be found again"]
    : [
        mine.cents !== r.cents ? `the amount is ${money(mine.cents)}, not ${money(r.cents!)}` : "",
        mine.date !== r.date ? `the date is ${said(mine.date)}, not ${said(r.date!)}` : "",
        mine.projectId && mine.projectId !== r.projectId ? `it is on ${mine.project || "another job"}` : "",
        mine.supplier && !supplierClose(mine.supplier, r.supplier) ? `the supplier is ${mine.supplier}` : "",
        toolCheck().lineItem && line && mine.lineId !== line.id ? `the line is ${mine.lineName || "empty"}, not ${line.name}` : "",
      ].filter(Boolean);
  const byHand = !toolCheck().lineItem && line ? `Set the line in EZ Binder when you approve it: ${line.name}` : "";
  const note = wrong.length ? `EZ Binder has something different: ${wrong.join("; ")}. Fix it there` : byHand;
  updateReceipt(id, { state: note ? "check" : "entered", expenseId: made || mine!.id, note });
  showItem(id, now, "josh");
  if (wrong.length) return `Entered, but please check it. ${note}.`;
  return `Entered in EZ Binder on ${r.projectName}${line ? `, ${line.name}` : ""}, and read back. It waits in EZ Binder's review queue.${byHand ? ` ${byHand}.` : ""}`;
}

export async function lookAgain(id: number, by: string, now: Date = new Date()): Promise<string> {
  onlyJosh(by);
  const r = openOne(id, ["entering"]);
  if (r.filedAs !== "job") throw new SettingError("Look in Gmail's Sent folder, then say whether it was sent.");
  if (now.getTime() - new Date(r.filedAt!).getTime() < 60_000 && !r.note) throw new SettingError("It is being entered right now.");
  return readBack(id, "", now);
}

export async function fileOverhead(id: number, c: { again?: boolean }, by: string, now: Date = new Date()): Promise<Outcome> {
  onlyJosh(by);
  if (!featureOn("receipts")) throw new SettingError("Receipts are switched off in Settings.");
  const r = openOne(id);
  if (r.source === "statement") throw new SettingError("This is a charge from a statement, with no receipt to forward. Send it back to the audit and mark it there.");
  const v = complete(r, todayEastern(now));
  const to = allowedAddress("receipt");
  if (!to) throw new SettingError("Enter the accounting receipt address in Settings first.");
  if (!maySendMail()) throw new SettingError("Connect Gmail again in Settings so Command Center may send email.");
  let file: Awaited<ReturnType<typeof receiptFile>>;
  try {
    if (!c.again) {
      const same = sameAs(r, await expensesAround(v.date, v.date));
      if (same) return { kind: "again", why: same };
    }
    file = await receiptFile(r);
  } catch (e) {
    throw new SettingError(plain(e));
  }
  claim(id, { filedAs: "overhead", projectId: undefined }, by, now);
  updateReceipt(id, { projectId: null, projectName: "", lineId: null, lineName: "", lines: [], lineCount: 0 });
  const total = v.cents < 0 ? `Refund of ${money(-v.cents)}` : money(v.cents);
  try {
    await sendMail({
      kind: "receipt",
      to,
      subject: `Overhead receipt: ${v.supplier}, ${total}, ${v.date}`,
      body: [`Supplier: ${v.supplier}`, `Date: ${v.date}`, `Total: ${total}`, r.taxCents === null ? "" : `Tax: ${money(r.taxCents)}`, r.cards.length ? `Card ending: ${r.cards.map((x) => x.last4).join(", ")}` : "", r.items.length ? `Items: ${r.items.join(", ")}` : "", "", "Sent by Command Center after Josh marked it overhead."].filter((l, i) => l || i === 6).join("\n"),
      files: file ? [file] : [],
    });
  } catch (e) {
    const why = plain(e);
    if (!(e instanceof GoogleError && (e.unsure || e.status >= 500))) release(id, `It was not sent. ${why}`, now);
    updateReceipt(id, { note: `${why} It is not certain whether the email went. Look in Gmail's Sent folder` });
    showItem(id, now);
    return { kind: "done", said: "Not certain. Look in Gmail's Sent folder, then say here whether it was sent." };
  }
  updateReceipt(id, { state: "sent", mailedAt: nowEastern(now), note: "" });
  showItem(id, now, "josh");
  return { kind: "done", said: "Forwarded to accounting." };
}

// After an email whose answer never came: he looked in the Sent folder.
export function overheadWasSent(id: number, sent: boolean, by: string, now: Date = new Date()): string {
  onlyJosh(by);
  const r = openOne(id, ["entering"]);
  if (r.filedAs !== "overhead") throw new SettingError("That one goes to EZ Binder. Press Look again.");
  if (now.getTime() - new Date(r.filedAt!).getTime() < 60_000 && !r.note) throw new SettingError("It is being sent right now.");
  if (sent) updateReceipt(id, { state: "sent", mailedAt: r.filedAt, note: "" });
  else updateReceipt(id, { state: "open", filedAs: null, filedAt: null, filedBy: null, note: "" });
  if (!sent) suggest(id);
  showItem(id, now, "josh");
  return sent ? "Marked as forwarded." : "It can be filed again.";
}

// ---- Nowhere to send it -----------------------------------------------------------------------------------------

export function filePersonal(id: number, by: string, now: Date = new Date()): string {
  onlyJosh(by);
  const r = openOne(id, ["open", "aside"]);
  if (r.source === "statement") throw new SettingError("This is a charge from a statement. Send it back to the audit and mark it there.");
  updateReceipt(id, { state: "personal", filedAs: "personal", filedAt: nowEastern(now), filedBy: by, note: "", projectId: null, projectName: "", lines: [], lineCount: 0 });
  showItem(id, now, by);
  return "Marked personal. It was sent nowhere.";
}

// Not a receipt after all, or a statement's charge that goes back to the audit.
export function putBack(id: number, by: string, now: Date = new Date()): string {
  onlyJosh(by);
  const r = openOne(id, ["open", "aside"]);
  updateReceipt(id, { state: "back", filedAt: nowEastern(now), filedBy: by });
  showItem(id, now, by);
  return r.source === "statement" ? "Sent back to the audit." : "Taken off the list.";
}

// Undo for the two that sent nothing anywhere.
export function reopen(id: number, by: string, now: Date = new Date()): string {
  onlyJosh(by);
  const r = openOne(id, ["personal", "back"]);
  if (r.source === "statement") throw new SettingError("Mark that charge again in the audit.");
  updateReceipt(id, { state: "open", filedAs: null, filedAt: null, filedBy: null, note: "" });
  suggest(id);
  showItem(id, now);
  return "Back on the list.";
}

// One that is not on a card in Settings, or shows no card, that he says is the company's.
export async function fileAnyway(id: number, by: string, now: Date = new Date()): Promise<string> {
  onlyJosh(by);
  openOne(id, ["aside"]);
  updateReceipt(id, { state: "open" });
  await askLines([id], "button");
  showItem(id, now);
  return "Moved up to be filed.";
}
