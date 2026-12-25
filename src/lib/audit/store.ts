import { createHash } from "node:crypto";
import { getDb } from "@/lib/db";
import { getSetting, setSetting } from "@/lib/kanban/state";
import { nowEastern, todayEastern } from "@/lib/kanban/time";
import { addDays, daysFrom } from "@/lib/ezbinder/dates";
import { featureOn } from "@/lib/assistant/features";
import { SettingError } from "@/lib/assistant/settings";
import { ConnectorError, readTool } from "@/lib/ezconnector/client";
import { expensesIn, type Expense } from "@/lib/ezconnector/answer";
import { SignInError } from "@/lib/ezconnector/oauth";
import { addNeedsYou, closeOwnItem, openFrom, updateNeedsYou } from "@/lib/needs/store";
import { putBack } from "@/lib/receipts/enter";
import { showItem, suggest } from "@/lib/receipts/item";
import { maskAll } from "@/lib/receipts/mask";
import { readFileText } from "@/lib/receipts/reader";
import { addReceipt, findReceipts, getReceipt, updateReceipt } from "@/lib/receipts/store";
import { money, supplierKey, toCents } from "@/lib/receipts/words";
import { match, type Row as MatchRow, type Thing } from "./match";
import { activity, lookAtCsv, readCsv, readStatementText, StatementError, type CsvLook, type Kind, type Mapping, type Statement } from "./statement";

// The monthly statement audit (CC16 spec section 2). Everything is matched by code. Josh decides what is
// left, and Reconciled is his button. The statement file itself is never kept, only its lines, with every
// number of five digits or more cut to its last four.

export const AUDIT_SOURCE = "audit";
export const MARKS = { job: "Job", overhead: "Overhead", personal: "Personal", transfer: "Transfer", recorded: "Already recorded" } as const;
export type Mark = keyof typeof MARKS;

const onlyJosh = (by: string) => {
  if (by !== "josh") throw new SettingError("Only Josh can do that.");
};
const isMonth = (m: string) => /^20\d{2}-(0[1-9]|1[0-2])$/.test(m);
export const monthName = (m: string) => new Date(`${m}-15T12:00:00Z`).toLocaleDateString("en-US", { month: "long", year: "numeric", timeZone: "UTC" });
export const monthAfter = (m: string) => addDays(`${m}-28`, 5).slice(0, 7);
const lastDay = (m: string) => addDays(`${monthAfter(m)}-01`, -1);

// ---- Accounts, set in Settings -------------------------------------------------------------------------------------

export type Account = { id: number; name: string; kind: Kind; parentId: number | null; last4: string; mapping: Mapping | null };
export function listAccounts(): Account[] {
  return (getDb().prepare("SELECT id, name, kind, parent_id AS parentId, last4, mapping FROM audit_accounts WHERE removed_at IS NULL ORDER BY kind, COALESCE(parent_id, id), id").all() as (Omit<Account, "mapping"> & { mapping: string | null })[]).map((a) => ({ ...a, mapping: a.mapping ? (JSON.parse(a.mapping) as Mapping) : null }));
}
const cardsOf = (id: number, all: Account[]) => all.filter((a) => a.parentId === id);
const topOf = (a: Account) => a.parentId ?? a.id;

// `cards`: one per line, a name and its last four digits. They become the account's own list of cards.
export function addAccount(a: { name: string; kind: string; last4: string; cards: string }): string {
  const name = maskAll(a.name).trim().slice(0, 60);
  if (!name) throw new SettingError("Give the account a name.");
  if (a.kind !== "bank" && a.kind !== "card") throw new SettingError("Pick bank account or credit card.");
  if (a.last4.trim() && !/^\d{4}$/.test(a.last4.trim())) throw new SettingError("Enter only the last 4 digits of the account.");
  const cards = a.cards.split("\n").map((l) => l.trim()).filter(Boolean).map((l) => {
    const m = /^(.*?)\s*(?<!\d)(\d{4})$/.exec(l);
    const whole = (/[\d\s-]+$/.exec(l)?.[0].match(/\d/g) ?? []).length > 8; // a full number typed with spaces
    if (!m || whole) throw new SettingError("Enter each card as a name and only its last 4 digits, one per line.");
    return { name: maskAll(m[1]).trim().slice(0, 60) || `Card ${m[2]}`, last4: m[2] };
  });
  if (cards.length && a.kind === "bank") throw new SettingError("Only a credit card has cards under it.");
  if (new Set(cards.map((c) => c.last4)).size !== cards.length) throw new SettingError("Two cards have the same last 4 digits.");
  getDb().transaction(() => {
    const put = getDb().prepare("INSERT INTO audit_accounts (name, kind, parent_id, last4) VALUES (?, ?, ?, ?)");
    const id = Number(put.run(name, a.kind, null, a.last4.trim()).lastInsertRowid);
    for (const c of cards) put.run(c.name, "card", id, c.last4);
  })();
  refreshItems(new Date());
  return "Added";
}
export function removeAccount(id: number): string {
  const at = nowEastern();
  getDb().prepare("UPDATE audit_accounts SET removed_at = ? WHERE (id = ? OR parent_id = ?) AND removed_at IS NULL").run(at, id, id);
  refreshItems(new Date());
  return "Removed. What was already reconciled is kept.";
}
export function forgetColumns(id: number): string {
  getDb().prepare("UPDATE audit_accounts SET mapping = NULL WHERE id = ?").run(id);
  return "The next CSV asks which column is which.";
}
const accountOf = (id: number): Account => {
  const a = listAccounts().find((x) => x.id === id);
  if (!a) throw new SettingError("That account is not in Settings.");
  return a;
};

// ---- Months ------------------------------------------------------------------------------------------------------

const SINCE = "audit_since";
export type Month = { month: string; doneAt: string | null; expensesAt: string | null };
export const listMonths = (): Month[] => getDb().prepare("SELECT month, done_at AS doneAt, expenses_at AS expensesAt FROM audit_months ORDER BY month DESC").all() as Month[];
const monthOf = (month: string): Month => {
  const m = isMonth(month) ? listMonths().find((x) => x.month === month) : undefined;
  if (!m) throw new SettingError("That month is not open yet.");
  return m;
};
function openMonth(month: string): Month {
  const m = monthOf(month);
  if (m.doneAt) throw new SettingError(`${monthName(month)} is reconciled. Reopen an account first.`);
  return m;
}

// On the 1st, the month that just ended opens. It starts with the month the switch was first turned on. A month
// missed while the Mac was off opens at the next look.
export function auditTick(now: Date = new Date()): string[] {
  if (!featureOn("statement_audit") || !featureOn("needs_you")) return [];
  const current = todayEastern(now).slice(0, 7);
  const since = getSetting(SINCE);
  if (since === null || !isMonth(since)) {
    setSetting(SINCE, current);
    return [];
  }
  const opened: string[] = [];
  for (let m = since; m < current; m = monthAfter(m)) {
    if (getDb().prepare("INSERT INTO audit_months (month, opened_at) VALUES (?, ?) ON CONFLICT DO NOTHING").run(m, nowEastern(now)).changes) opened.push(m);
  }
  refreshItems(now);
  return opened;
}

// The pinned item of every unfinished month: it cannot be snoozed, skipped or marked done.
function refreshItems(now: Date): void {
  if (!featureOn("statement_audit")) return;
  const open = openFrom(AUDIT_SOURCE);
  for (const m of listMonths().reverse()) {
    const item = open.find((i) => i.sourceRef === m.month);
    if (m.doneAt) {
      if (item) closeOwnItem(item.id, "finished", "josh", m.doneAt);
      continue;
    }
    const tops = monthState(m.month).accounts;
    const left = tops.filter((a) => !a.done);
    const detail = !tops.length ? "Add your bank and card accounts in Settings, then drop the statements" : `Left: ${left.map((a) => a.name).join(", ")}`;
    if (item) {
      if (item.detail !== detail) updateNeedsYou(item.id, { detail });
      continue;
    }
    addNeedsYou({ source: AUDIT_SOURCE, sourceLabel: "Statement audit", ref: m.month, title: `Reconcile ${monthName(m.month)}`, detail, pinned: true, locked: true, actions: [{ kind: "link", label: "Open", href: `/audit?m=${m.month}` }], at: nowEastern(now) });
  }
}

// ---- Statement files -------------------------------------------------------------------------------------------------

export type AuditFile = { id: number; accountId: number; name: string; opening: number | null; closing: number | null; at: string; none: boolean; gap: number | null; rows: number };
const NONE = "none:";
function filesOf(month: string): AuditFile[] {
  const accounts = new Map(listAccounts().map((a) => [a.id, a]));
  const rows = getDb().prepare("SELECT id, account_id AS accountId, name, hash, opening, closing, at FROM audit_files WHERE month = ? AND removed_at IS NULL ORDER BY id").all(month) as (Omit<AuditFile, "none" | "gap" | "rows"> & { hash: string })[];
  return rows.flatMap(({ hash, ...f }) => {
    const account = accounts.get(f.accountId);
    if (!account) return [];
    // Every line of the file counts, also those another file already brought.
    const cents = (getDb().prepare("SELECT cents FROM audit_rows WHERE file_id = ?").all(f.id) as { cents: number }[]).map((r) => r.cents);
    return [{ ...f, none: hash.startsWith(NONE), rows: cents.length, gap: f.opening === null || f.closing === null ? null : f.closing - f.opening - activity(account.kind, cents) }];
  });
}

export type Added = { kind: "added"; said: string } | { kind: "columns"; look: CsvLook };

const isPdf = (b: Buffer) => b.subarray(0, 1024).includes("%PDF-");

export async function addStatement(a: { month: string; accountId: number; name: string; data: Buffer; mapping?: Mapping }, by: string, now: Date = new Date()): Promise<Added> {
  onlyJosh(by);
  openMonth(a.month);
  const account = accountOf(a.accountId);
  if (!a.data.length) throw new SettingError("Pick the statement file first.");
  if (a.data.length > 15 * 1024 * 1024) throw new SettingError("That file is over 15 MB. Download the CSV instead.");
  const hash = createHash("sha256").update(a.data).digest("hex");
  const had = getDb().prepare("SELECT month FROM audit_files WHERE hash = ? AND removed_at IS NULL").get(hash) as { month: string } | undefined;
  if (had) throw new SettingError(`That same file was already added for ${monthName(had.month)}. Nothing was added.`);
  let s: Statement | null;
  let mapping: Mapping | null = null;
  try {
    if (isPdf(a.data)) {
      const read = await readFileText(a.data);
      s = read ? readStatementText(read.text, a.month, account.kind) : null;
      if (!s) throw new SettingError("That PDF could not be read exactly to the cent, so nothing was added. Download the CSV of the same statement from the bank and drop that.");
    } else {
      const text = a.data.toString("utf8");
      if (text.includes("\0")) throw new SettingError("That is not a CSV or a PDF.");
      const look = lookAtCsv(text, account.kind);
      const saved = account.mapping ?? listAccounts().find((x) => x.id === account.parentId)?.mapping ?? null;
      mapping = a.mapping ? { ...a.mapping, head: look.guess.head } : saved;
      if (!mapping || mapping.head !== look.guess.head) return { kind: "columns", look };
      s = readCsv(text, mapping, account.kind);
    }
  } catch (e) {
    if (e instanceof StatementError) throw new SettingError(e.message);
    throw e;
  }
  const from = s.rows.map((r) => r.date).sort()[0];
  const to = s.rows.map((r) => r.date).sort().pop()!;
  // A file for another month is a mistake that would be hard to see later.
  if (to < `${a.month}-01` || from > addDays(lastDay(a.month), 31)) throw new SettingError(`The charges in that file are from ${from} to ${to}, not ${monthName(a.month)}. Nothing was added.`);
  const statement = s;
  const added = getDb().transaction(() => {
    if (mapping) getDb().prepare("UPDATE audit_accounts SET mapping = ? WHERE id = ?").run(JSON.stringify(mapping), account.id);
    // "No activity" was wrong after all.
    getDb().prepare("UPDATE audit_files SET removed_at = ? WHERE month = ? AND account_id = ? AND hash LIKE 'none:%' AND removed_at IS NULL").run(nowEastern(now), a.month, account.id);
    const file = Number(
      getDb().prepare("INSERT INTO audit_files (month, account_id, name, hash, opening, closing, at) VALUES (?, ?, ?, ?, ?, ?, ?)")
        .run(a.month, account.id, maskAll(a.name).slice(0, 120), hash, statement.opening, statement.closing, nowEastern(now)).lastInsertRowid,
    );
    return saveRows(file, account, statement);
  })();
  const compared = await compare(a.month, now);
  refreshItems(now);
  return { kind: "added", said: `${added.kept} line${added.kept === 1 ? "" : "s"} added${added.repeats ? `. ${added.repeats} were already here from another file` : ""}. ${compared}` };
}

function saveRows(file: number, account: Account, s: Statement): { kept: number; repeats: number } {
  const all = listAccounts();
  const cards = cardsOf(account.id, all);
  const inOther = getDb().prepare("SELECT count(*) AS n FROM audit_rows r JOIN audit_files f ON f.id = r.file_id WHERE f.removed_at IS NULL AND f.id != ? AND r.account_id = ? AND r.date = ? AND r.cents = ? AND r.key = ? AND r.state != 'repeat'");
  const put = getDb().prepare("INSERT INTO audit_rows (file_id, account_id, date, text, key, cents, state) VALUES (?, ?, ?, ?, ?, ?, ?)");
  const used = new Map<string, number>();
  const n = { kept: 0, repeats: 0 };
  for (const r of s.rows) {
    const to = cards.find((c) => c.last4 === r.card)?.id ?? account.id;
    const key = supplierKey(r.text) || r.text.toLowerCase();
    const same = `${to}|${r.date}|${r.cents}|${key}`;
    const had = (inOther.get(file, to, r.date, r.cents, key) as { n: number }).n;
    // Two charges alike in one file are two charges. Only as many as another file already has are repeats.
    const nth = (used.get(same) ?? 0) + 1;
    used.set(same, nth);
    const repeat = nth <= had;
    put.run(file, to, r.date, r.text, key, r.cents, repeat ? "repeat" : "open");
    n[repeat ? "repeats" : "kept"]++;
  }
  return n;
}

export function setBalances(fileId: number, opening: string, closing: string, by: string, now: Date = new Date()): string {
  onlyJosh(by);
  const f = getDb().prepare("SELECT month FROM audit_files WHERE id = ? AND removed_at IS NULL").get(fileId) as { month: string } | undefined;
  if (!f) throw new SettingError("That file is no longer here.");
  openMonth(f.month);
  const [o, c] = [toCents(opening), toCents(closing)];
  if (o === null || c === null) throw new SettingError("Enter both balances as dollars and cents.");
  getDb().prepare("UPDATE audit_files SET opening = ?, closing = ? WHERE id = ?").run(o, c, fileId);
  const gap = filesOf(f.month).find((x) => x.id === fileId)?.gap;
  refreshItems(now);
  return gap ? `Saved, but they are ${money(Math.abs(gap))} apart from the charges.` : "The balances add up.";
}

export function removeFile(fileId: number, by: string, now: Date = new Date()): string {
  onlyJosh(by);
  const f = getDb().prepare("SELECT month, account_id AS accountId FROM audit_files WHERE id = ? AND removed_at IS NULL").get(fileId) as { month: string; accountId: number } | undefined;
  if (!f) throw new SettingError("That file is no longer here.");
  openMonth(f.month);
  const rows = rowsWhere("r.file_id = ?", fileId);
  if (rows.some((r) => r.state === "waiting" && r.receiptId && getReceipt(r.receiptId)?.state === "entering")) throw new SettingError("One of its charges is being entered right now. Try again in a minute.");
  getDb().transaction(() => {
    for (const r of rows) release(r, by, now);
    getDb().prepare("UPDATE audit_files SET removed_at = ? WHERE id = ?").run(nowEastern(now), fileId);
    // The account it was for, and every card under it, rested on this file even where it had no charge.
    const under = cardsOf(f.accountId, listAccounts()).map((c) => c.id);
    for (const id of new Set([f.accountId, ...under, ...rows.map((r) => r.accountId)])) getDb().prepare("DELETE FROM audit_done WHERE month = ? AND account_id = ?").run(f.month, id);
    freeRepeats(rows);
  })();
  rematch(f.month);
  refreshItems(now);
  return "Removed, with its charges.";
}
// Lines that were only here through the removed file count again from the file that also had them.
function freeRepeats(gone: AuditRow[]): void {
  for (const r of gone.filter((x) => x.state !== "repeat")) {
    getDb()
      .prepare("UPDATE audit_rows SET state = 'open' WHERE id = (SELECT r.id FROM audit_rows r JOIN audit_files f ON f.id = r.file_id WHERE f.removed_at IS NULL AND r.state = 'repeat' AND r.account_id = ? AND r.date = ? AND r.cents = ? AND r.key = ? LIMIT 1)")
      .run(r.accountId, r.date, r.cents, r.key);
  }
}

export function noActivity(month: string, accountId: number, by: string, now: Date = new Date()): string {
  onlyJosh(by);
  openMonth(month);
  const account = accountOf(accountId);
  if (filesOf(month).some((f) => f.accountId === accountId)) throw new SettingError("There is already a statement for that one.");
  getDb().prepare("INSERT INTO audit_files (month, account_id, name, hash, opening, closing, at) VALUES (?, ?, 'No activity this month', ?, 0, 0, ?)").run(month, account.id, `${NONE}${month}:${accountId}:${now.getTime()}`, nowEastern(now));
  refreshItems(now);
  return "Marked as no activity.";
}

// ---- Lines ---------------------------------------------------------------------------------------------------------

export type AuditRow = { id: number; fileId: number; month: string; accountId: number; date: string; text: string; key: string; cents: number; state: "open" | "matched" | "marked" | "waiting" | "repeat" | "money_in"; mark: Mark | null; note: string; by: string | null; receiptId: number | null };
function rowsWhere(where: string, ...args: unknown[]): AuditRow[] {
  return getDb()
    .prepare(`SELECT r.id, r.file_id AS fileId, f.month, r.account_id AS accountId, r.date, r.text, r.key, r.cents, r.state, r.mark, r.note, r.by, r.receipt_id AS receiptId FROM audit_rows r JOIN audit_files f ON f.id = r.file_id WHERE f.removed_at IS NULL AND ${where} ORDER BY r.date, r.id`)
    .all(...args) as AuditRow[];
}
const rowOf = (id: number): AuditRow => {
  const r = rowsWhere("r.id = ?", id)[0];
  if (!r) throw new SettingError("That charge is no longer here.");
  return r;
};
const link = (row: number, kind: "expense" | "receipt" | "row", ref: string) => getDb().prepare("INSERT INTO audit_links (row_id, kind, ref) VALUES (?, ?, ?) ON CONFLICT DO NOTHING").run(row, kind, ref);
const setRow = (id: number, c: { state: AuditRow["state"]; mark?: Mark | null; note?: string; by?: string | null; receiptId?: number | null }) =>
  getDb().prepare("UPDATE audit_rows SET state = ?, mark = ?, note = ?, by = ?, receipt_id = ? WHERE id = ?").run(c.state, c.mark ?? null, c.note ?? "", c.by ?? null, c.receiptId ?? null, id);

// Everything recorded that no charge has been matched to.
function freeThings(): Thing[] {
  const linked = new Set((getDb().prepare("SELECT l.kind, l.ref FROM audit_links l JOIN audit_rows r ON r.id = l.row_id JOIN audit_files f ON f.id = r.file_id WHERE f.removed_at IS NULL").all() as { kind: string; ref: string }[]).map((l) => `${l.kind}:${l.ref}`));
  const expenses = (getDb().prepare("SELECT id AS ref, date, supplier, cents FROM audit_expenses").all() as Omit<Thing, "kind">[]).map((e): Thing => ({ kind: "expense", ...e }));
  const sent = findReceipts("state = 'sent' AND date IS NOT NULL AND cents IS NOT NULL").map((r): Thing => ({ kind: "receipt", ref: String(r.id), date: r.date!, supplier: r.supplier, cents: r.cents! }));
  return [...expenses, ...sent].filter((t) => !linked.has(`${t.kind}:${t.ref}`));
}

const asRow = (r: AuditRow, accounts: Map<number, Account>): MatchRow => {
  const a = accounts.get(r.accountId)!;
  return { id: r.id, account: topOf(a), kind: a.kind, date: r.date, text: r.text, cents: r.cents };
};
const byId = () => new Map(listAccounts().map((a) => [a.id, a]));

// Matches what is still open. What he decided is never touched, and nothing here is a decision of his.
export function rematch(month: string): void {
  settleWaiting();
  const accounts = byId();
  // Other open months too, so a card paid on the 1st still finds its other half.
  const open = rowsWhere("r.state = 'open'").filter((r) => accounts.has(r.accountId) && !monthDone(r.month) && Math.abs(daysFrom(r.month + "-01", month + "-01")) < 70);
  const m = match(open.map((r) => asRow(r, accounts)), freeThings());
  getDb().transaction(() => {
    for (const l of m.links) {
      setRow(l.row, { state: "matched" });
      for (const t of l.things) link(l.row, t.kind, t.ref);
    }
    for (const [a, b] of m.transfers) {
      setRow(a, { state: "matched", mark: "transfer" });
      setRow(b, { state: "matched", mark: "transfer" });
      link(a, "row", String(b));
      link(b, "row", String(a));
    }
    for (const id of m.moneyIn) setRow(id, { state: "money_in" });
  })();
}
const monthDone = (month: string) => !!listMonths().find((m) => m.month === month)?.doneAt;

// A charge he sent to Receipts as a job: once it is in EZ Binder it is matched, and if it came back it is
// open again.
function settleWaiting(): void {
  for (const r of rowsWhere("r.state = 'waiting'")) {
    const receipt = r.receiptId ? getReceipt(r.receiptId) : null;
    if (receipt?.expenseId) {
      setRow(r.id, { state: "matched", mark: "job", note: r.note, by: r.by, receiptId: r.receiptId });
      link(r.id, "expense", receipt.expenseId);
    } else if (!receipt || receipt.state === "back") setRow(r.id, { state: "open" });
  }
}

// ---- EZ Binder's expenses ----------------------------------------------------------------------------------------------

export async function compare(month: string, now: Date = new Date()): Promise<string> {
  const m = monthOf(month);
  const dates = rowsWhere("f.month = ?", month).map((r) => r.date);
  const from = [addDays(`${month}-01`, -5), ...dates.map((d) => addDays(d, -5))].sort()[0];
  const to = [addDays(lastDay(month), 5), ...dates.map((d) => addDays(d, 5))].sort().pop()!;
  const got: Expense[] = [];
  try {
    for (let a = from; a <= to; a = addDays(a, 61)) {
      const b = addDays(a, 60) < to ? addDays(a, 60) : to; // 62 days at most in one question
      got.push(...expensesIn(await readTool<unknown>("list_expenses", { from: a, to: b })).filter((e) => e.id));
    }
  } catch (e) {
    if (!(e instanceof ConnectorError || e instanceof SignInError)) throw e;
    rematch(month);
    return `EZ Binder could not be read, so its expenses are not compared yet. ${e.message}`;
  }
  const db = getDb();
  db.transaction(() => {
    const have = new Map((db.prepare("SELECT id, cents FROM audit_expenses WHERE date BETWEEN ? AND ?").all(from, to) as { id: string; cents: number }[]).map((e) => [e.id, e.cents]));
    const put = db.prepare("INSERT INTO audit_expenses (id, date, supplier, cents, project_id, project) VALUES (@id, @date, @supplier, @cents, @projectId, @project) ON CONFLICT(id) DO UPDATE SET date = excluded.date, supplier = excluded.supplier, cents = excluded.cents, project_id = excluded.project_id, project = excluded.project");
    for (const e of got) put.run({ id: e.id, date: e.date, supplier: maskAll(e.supplier).slice(0, 80), cents: e.cents, projectId: e.projectId, project: e.project });
    // Changed or removed in EZ Binder since: what was matched to it has to be looked at again.
    for (const [id, cents] of have) {
      const same = got.find((e) => e.id === id);
      if (same?.cents === cents) continue;
      if (!same) db.prepare("DELETE FROM audit_expenses WHERE id = ?").run(id);
      for (const r of rowsWhere("r.state = 'matched' AND r.id IN (SELECT row_id FROM audit_links WHERE kind = 'expense' AND ref = ?)", id)) {
        if (monthDone(r.month)) continue;
        db.prepare("DELETE FROM audit_links WHERE row_id = ?").run(r.id);
        setRow(r.id, { state: "open" });
        db.prepare("DELETE FROM audit_done WHERE month = ? AND account_id = ?").run(r.month, r.accountId);
      }
    }
    db.prepare("UPDATE audit_months SET expenses_at = ? WHERE month = ?").run(nowEastern(now), m.month);
  })();
  rematch(month);
  return "Compared with EZ Binder.";
}

export type Extra = { id: string; date: string; supplier: string; cents: number; project: string; twice: boolean };
// The other direction: what EZ Binder has for this month and no statement does, and expenses entered twice.
function extrasOf(month: string): Extra[] {
  const free = new Set(freeThings().filter((t) => t.kind === "expense").map((t) => t.ref));
  const all = getDb().prepare("SELECT id, date, supplier, cents, project_id AS projectId, project, ok_by AS okBy FROM audit_expenses WHERE substr(date, 1, 7) = ? ORDER BY date, id").all(month) as (Omit<Extra, "twice"> & { projectId: string; okBy: string | null })[];
  const group = (e: (typeof all)[number]) => `${e.projectId}|${supplierKey(e.supplier)}|${e.date}|${e.cents}`;
  const counts = new Map<string, number>();
  for (const e of all) counts.set(group(e), (counts.get(group(e)) ?? 0) + 1);
  // Of a pair alike, he decides once: the one with no charge, or the last if both have one.
  const lastOf = new Map(all.map((e) => [group(e), e.id]));
  return all.flatMap((e) => {
    const twice = counts.get(group(e))! > 1;
    const pairMissing = twice && all.some((x) => group(x) === group(e) && free.has(x.id));
    if (e.okBy || !(free.has(e.id) || (twice && !pairMissing && lastOf.get(group(e)) === e.id))) return [];
    return [{ id: e.id, date: e.date, supplier: e.supplier, cents: e.cents, project: e.project, twice }];
  });
}
export function expenseIsFine(id: string, note: string, by: string, now: Date = new Date()): string {
  onlyJosh(by);
  const e = getDb().prepare("SELECT date FROM audit_expenses WHERE id = ?").get(id) as { date: string } | undefined;
  if (!e) throw new SettingError("That expense is no longer in EZ Binder.");
  getDb().prepare("UPDATE audit_expenses SET ok_by = ?, ok_note = ? WHERE id = ?").run(by, maskAll(note).trim().slice(0, 200), id);
  refreshItems(now);
  return "Kept as it is.";
}

// ---- What he decides about a charge ----------------------------------------------------------------------------------------

function openRow(id: number): AuditRow {
  settleWaiting();
  const r = rowOf(id);
  openMonth(r.month);
  if (getDb().prepare("SELECT 1 FROM audit_done WHERE month = ? AND account_id = ?").get(r.month, r.accountId)) throw new SettingError("That account is reconciled. Reopen it first.");
  return r;
}

export function markRow(id: number, mark: string, note: string, by: string, now: Date = new Date()): string {
  onlyJosh(by);
  if (!Object.hasOwn(MARKS, mark)) throw new SettingError("Pick what it is.");
  const r = openRow(id);
  if (r.state !== "open") throw new SettingError("That charge is already decided. Undo it first.");
  const words = maskAll(note).trim().slice(0, 200);
  if (mark !== "job") {
    setRow(id, { state: "marked", mark: mark as Mark, note: words, by });
    refreshItems(now);
    return `Marked ${MARKS[mark as Mark].toLowerCase()}.`;
  }
  if (!featureOn("receipts")) throw new SettingError("Turn on Receipts in Settings first: a job charge is entered from there.");
  // Into the receipt flow. It still takes his confirm there, and has no file.
  const ref = `row:${id}`;
  const fresh = { state: "open" as const, note: words, supplier: r.text.slice(0, 80), supplierKey: supplierKey(r.text), date: r.date, cents: r.cents, kind: r.cents < 0 ? ("refund" as const) : ("receipt" as const) };
  const receipt = addReceipt({ ref, source: "statement", at: nowEastern(now), ...fresh, business: true }) ?? findReceipts("ref = ?", ref)[0];
  if (receipt.expenseId) throw new SettingError("That charge was already entered in EZ Binder.");
  updateReceipt(receipt.id, { ...fresh, filedAs: null, filedAt: null, filedBy: null, projectId: null, projectName: "" });
  setRow(id, { state: "waiting", mark: "job", note: words, by, receiptId: receipt.id });
  suggest(receipt.id);
  showItem(receipt.id, now);
  refreshItems(now);
  return "On the Receipts screen now. Confirm the job and line there.";
}

// It is the one with the same amount that code was not sure about.
export function linkRow(id: number, kind: string, ref: string, by: string, now: Date = new Date()): string {
  onlyJosh(by);
  const r = openRow(id);
  const t = freeThings().find((x) => x.kind === kind && x.ref === ref);
  if (r.state !== "open" || !t || t.cents !== r.cents) throw new SettingError("Those two can no longer be matched.");
  setRow(id, { state: "matched", by });
  link(id, t.kind, t.ref);
  refreshItems(now);
  return "Matched.";
}

function release(r: AuditRow, by: string, now: Date): void {
  for (const l of getDb().prepare("SELECT ref FROM audit_links WHERE row_id = ? AND kind = 'row'").all(r.id) as { ref: string }[]) {
    getDb().prepare("DELETE FROM audit_links WHERE row_id = ?").run(Number(l.ref));
    setRow(Number(l.ref), { state: "open" });
  }
  getDb().prepare("DELETE FROM audit_links WHERE row_id = ?").run(r.id);
  const receipt = r.receiptId ? getReceipt(r.receiptId) : null;
  if (r.state === "waiting" && receipt?.state === "open") putBack(receipt.id, by, now);
}
export function undoRow(id: number, by: string, now: Date = new Date()): string {
  onlyJosh(by);
  const r = openRow(id);
  if (r.state === "open" || r.state === "repeat") throw new SettingError("There is nothing to undo.");
  if (r.receiptId && getReceipt(r.receiptId)?.state === "entering") throw new SettingError("It is being entered right now.");
  getDb().transaction(() => {
    const others = (getDb().prepare("SELECT ref FROM audit_links WHERE row_id = ? AND kind = 'row'").all(id) as { ref: string }[]).map((l) => rowOf(Number(l.ref)));
    for (const o of others) if (getDb().prepare("SELECT 1 FROM audit_done WHERE month = ? AND account_id = ?").get(o.month, o.accountId)) throw new SettingError("Its other half is on an account that is reconciled. Reopen that first.");
    release(r, by, now);
    setRow(id, { state: "open" });
  })();
  refreshItems(now);
  return "Open again.";
}

// ---- Where a month stands ----------------------------------------------------------------------------------------------------

export type AccountState = { id: number; name: string; kind: Kind; last4: string; files: AuditFile[]; rows: AuditRow[]; done: { at: string; by: string } | null; left: number; canReconcile: boolean; why: string; cards: AccountState[]; loose: boolean };
export type MonthState = { month: string; doneAt: string | null; expensesAt: string | null; accounts: AccountState[]; extras: Extra[]; started: boolean };

export function monthState(month: string): MonthState {
  settleWaiting();
  const m = monthOf(month);
  const accounts = listAccounts();
  const files = filesOf(month);
  const rows = rowsWhere("f.month = ?", month);
  const started = files.some((f) => !f.none);
  const extras = started && m.expensesAt ? extrasOf(month) : [];
  const done = new Map((getDb().prepare("SELECT account_id AS id, at, by FROM audit_done WHERE month = ?").all(month) as { id: number; at: string; by: string }[]).map((d) => [d.id, { at: d.at, by: d.by }]));
  const leaves = accounts.filter((a) => !cardsOf(a.id, accounts).length);
  const notDone = leaves.filter((a) => !done.has(a.id));

  const one = (a: Account): AccountState => {
    const cards = cardsOf(a.id, accounts).map(one);
    const mine = files.filter((f) => f.accountId === a.id);
    const list = rows.filter((r) => r.accountId === a.id);
    const left = list.filter((r) => r.state === "open" || r.state === "waiting").length;
    const above = files.filter((f) => f.accountId === a.parentId);
    const its = [...mine, ...above];
    const gaps = its.filter((f) => f.gap !== 0);
    const parentLeft = a.parentId === null ? 0 : rows.filter((r) => r.accountId === a.parentId && (r.state === "open" || r.state === "waiting")).length;
    // Nothing may be left when the last account goes: charges on no card, and expenses with no charge.
    const last = notDone.length === 1 && notDone[0].id === a.id;
    const lastCard = a.parentId !== null && cardsOf(a.parentId, accounts).every((c) => c.id === a.id || done.has(c.id));
    const why = !its.length
      ? "Add its statement, or say there was no activity"
      : left
        ? `${left} to decide`
        : gaps.some((f) => f.gap === null)
          ? "Enter the opening and closing balance"
          : gaps.length
            ? `The balances are ${money(Math.abs(gaps[0].gap!))} apart from the charges, so a charge is missing or doubled`
            : !m.expensesAt && its.some((f) => !f.none)
              ? "EZ Binder's expenses are not compared yet"
              : lastCard && parentLeft
                ? `${parentLeft} to decide that ${parentLeft === 1 ? "is" : "are"} on none of the cards`
                : last && extras.length
                  ? `Decide the ${extras.length} EZ Binder expense${extras.length === 1 ? "" : "s"} with no charge first`
                  : "";
    const isDone = cards.length ? (cards.every((c) => c.done) && !left && !mine.some((f) => f.gap !== 0) ? { at: cards.map((c) => c.done!.at).sort().pop()!, by: "josh" } : null) : (done.get(a.id) ?? null);
    return { id: a.id, name: a.name, kind: a.kind, last4: a.last4, files: mine, rows: list, done: isDone, left, canReconcile: !cards.length && !isDone && !why && !m.doneAt, why: isDone ? "" : why, cards, loose: cards.length > 0 };
  };
  return { month, doneAt: m.doneAt, expensesAt: m.expensesAt, accounts: accounts.filter((a) => a.parentId === null).map(one), extras, started };
}

export function reconcile(month: string, accountId: number, by: string, now: Date = new Date()): string {
  onlyJosh(by);
  openMonth(month);
  const a = monthState(month).accounts.flatMap((x) => [x, ...x.cards]).find((x) => x.id === accountId);
  if (!a || a.loose) throw new SettingError("That account is not in Settings.");
  if (a.done) throw new SettingError("It is already reconciled.");
  if (!a.canReconcile) throw new SettingError(`Not yet. ${a.why}.`);
  getDb().prepare("INSERT INTO audit_done (month, account_id, at, by) VALUES (?, ?, ?, ?)").run(month, accountId, nowEastern(now), by);
  const s = monthState(month);
  const all = s.accounts.length > 0 && s.accounts.every((x) => x.done);
  if (all) getDb().prepare("UPDATE audit_months SET done_at = ?, summary = ? WHERE month = ?").run(nowEastern(now), JSON.stringify(summaryOf(s)), month);
  refreshItems(now);
  return all ? `${monthName(month)} is reconciled.` : `${a.name} is reconciled.`;
}

export function reopenAccount(month: string, accountId: number, by: string, now: Date = new Date()): string {
  onlyJosh(by);
  monthOf(month);
  getDb().prepare("DELETE FROM audit_done WHERE month = ? AND account_id = ?").run(month, accountId);
  getDb().prepare("UPDATE audit_months SET done_at = NULL, summary = NULL WHERE month = ?").run(month);
  refreshItems(now);
  return "Open again.";
}

// ---- The summary that is kept ---------------------------------------------------------------------------------------------------

export type SummaryLine = { account: string; charges: number; out: number; back: number; matched: number; job: number; overhead: number; personal: number; transfer: number; recorded: number };
export function summaryOf(s: MonthState): SummaryLine[] {
  return s.accounts.flatMap((a) => [a, ...a.cards]).filter((a) => !a.loose || a.rows.length).map((a) => {
    const rows = a.rows.filter((r) => r.state !== "repeat");
    const n = (m: Mark) => rows.filter((r) => r.mark === m).length;
    return {
      account: a.loose ? `${a.name}, on no card` : a.name, charges: rows.length,
      out: rows.filter((r) => r.cents > 0).reduce((t, r) => t + r.cents, 0), back: -rows.filter((r) => r.cents < 0).reduce((t, r) => t + r.cents, 0),
      matched: rows.filter((r) => r.state === "matched" && r.mark === null).length, job: n("job"), overhead: n("overhead"), personal: n("personal"), transfer: n("transfer"), recorded: n("recorded"),
    };
  });
}
export const savedSummary = (month: string): SummaryLine[] | null => {
  const r = getDb().prepare("SELECT summary FROM audit_months WHERE month = ? AND done_at IS NOT NULL").get(month) as { summary: string } | undefined;
  return r ? (JSON.parse(r.summary) as SummaryLine[]) : null;
};

// What each line was matched to, in words.
export function linkedTo(rowId: number): string[] {
  return (getDb().prepare("SELECT kind, ref FROM audit_links WHERE row_id = ?").all(rowId) as { kind: string; ref: string }[]).flatMap((l) => {
    if (l.kind === "row") {
      const r = rowsWhere("r.id = ?", Number(l.ref))[0];
      return r ? [`${byId().get(r.accountId)?.name ?? "another account"}, ${r.date}`] : [];
    }
    if (l.kind === "receipt") {
      const r = getReceipt(Number(l.ref));
      return r ? [`Overhead receipt from ${r.supplier}, ${r.date}`] : [];
    }
    const e = getDb().prepare("SELECT supplier, date, project FROM audit_expenses WHERE id = ?").get(l.ref) as { supplier: string; date: string; project: string } | undefined;
    if (e) return [`EZ Binder: ${e.supplier}, ${e.date}${e.project ? `, ${e.project}` : ""}`];
    const mine = findReceipts("expense_id = ?", l.ref)[0];
    return [mine ? `EZ Binder: ${mine.supplier}, ${mine.date}, ${mine.projectName}` : "EZ Binder"];
  });
}

const RESULT = (r: AuditRow) => (r.state === "money_in" ? "Money in" : r.state === "repeat" ? "In another file too" : r.mark ? MARKS[r.mark] : r.state === "matched" ? "Matched" : "Not decided");
// For the download. A cell that a spreadsheet would run as a formula is made plain text.
export function summaryCsv(month: string): string {
  const s = monthState(month);
  const cell = (v: string) => `"${(/^[=+\-@\t]/.test(v) ? `'${v}` : v).replace(/"/g, '""')}"`;
  const amount = (c: number) => (c / 100).toFixed(2);
  const head = summaryOf(s).map((l) => [cell(l.account), l.charges, amount(l.out), amount(l.back), l.matched, l.job, l.overhead, l.personal, l.transfer, l.recorded].join(","));
  const lines = s.accounts.flatMap((a) => [a, ...a.cards]).flatMap((a) => a.rows.map((r) => [cell(a.name), r.date, cell(r.text), amount(r.cents), cell(RESULT(r)), cell(linkedTo(r.id).join("; ")), cell(r.note)].join(",")));
  return [cell(`${monthName(month)}, ${s.doneAt ? "reconciled" : "not finished"}`), "", "Account,Lines,Money out,Money in,Matched,Job,Overhead,Personal,Transfer,Already recorded", ...head, "", "Account,Date,Description,Amount (money in is minus),Result,Matched to,Note", ...lines, ""].join("\r\n");
}

// What code can offer for a line it could not settle: something with the same amount, or what he chose for the
// same supplier before. Offered, never applied.
export type Offer = { same: { kind: string; ref: string; words: string } | null; before: { mark: Mark; note: string } | null };
export function offers(rows: AuditRow[]): Map<number, Offer> {
  const free = freeThings();
  const last = getDb().prepare("SELECT mark, note FROM audit_rows WHERE key = ? AND id != ? AND mark IS NOT NULL AND by IS NOT NULL ORDER BY id DESC LIMIT 1");
  return new Map(
    rows.filter((r) => r.state === "open").map((r) => {
      const t = free.filter((x) => x.cents === r.cents && Math.abs(daysFrom(x.date, r.date)) <= 5).sort((a, b) => Math.abs(daysFrom(a.date, r.date)) - Math.abs(daysFrom(b.date, r.date)))[0];
      return [r.id, { same: t ? { kind: t.kind, ref: t.ref, words: `${t.kind === "expense" ? "EZ Binder" : "Forwarded receipt"}: ${t.supplier}, ${money(t.cents)}, ${t.date}` } : null, before: (last.get(r.key, r.id) as Offer["before"]) ?? null }];
    }),
  );
}
