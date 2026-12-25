import { afterEach, beforeEach, describe, expect, it } from "vitest";
import { getDb } from "../../src/lib/db";
import { setSwitch } from "../../src/lib/assistant/features";
import { addAccount, addStatement, auditTick, compare, expenseIsFine, linkRow, listAccounts, listMonths, markRow, monthState, noActivity, offers, reconcile, removeFile, reopenAccount, savedSummary, setBalances, summaryCsv, undoRow, type AccountState } from "../../src/lib/audit/store";
import { activity, lookAtCsv, readCsv, readStatementText } from "../../src/lib/audit/statement";
import { books } from "../../src/lib/ezconnector/stub";
import { finishNeedsYou, listNeedsYou, skipNeedsYou, snoozeNeedsYou } from "../../src/lib/needs/store";
import { enterJob, putBack } from "../../src/lib/receipts/enter";
import { textPdf } from "../../src/lib/receipts/pdf";
import { addReceipt, findReceipts } from "../../src/lib/receipts/store";
import { dump, setUpReceipts } from "./receipts-kit";
import { refreshJobs } from "../../src/lib/texts/people";
import { useTempDb } from "./helpers";
import { DAY, E, moveTo, now, tearDown } from "./sweep-kit";

// CC16 checks 5, 6 and the audit's part of 8. Every account, supplier and amount is invented.

const M = "2026-12";
beforeEach(async () => {
  await setUpReceipts();
  setSwitch("statement_audit", true);
});
afterEach(tearDown);

const audits = (viewer: "josh" | "christine" = "josh") => listNeedsYou("josh", now(), viewer).filter((i) => i.source === "audit");

describe("check 5: the pinned item", () => {
  it("opens on the 1st, not before, for the month that just ended", () => {
    expect(auditTick(now())).toEqual([]);
    moveTo(E("2026-12-31T23:59"));
    expect(auditTick(now())).toEqual([]);
    expect(audits()).toEqual([]);
    moveTo(E("2027-01-01T00:01"));
    expect(auditTick(now())).toEqual(["2026-12"]);
    expect(audits()).toMatchObject([{ title: "Reconcile December 2026", pinned: true, locked: true }]);
    expect(auditTick(now())).toEqual([]);
    expect(audits()).toHaveLength(1);
  });

  it("cannot be snoozed, skipped or marked done, and both logins see it", () => {
    auditTick(now());
    moveTo(E("2027-01-01T08:00"));
    auditTick(now());
    const [i] = audits();
    expect(() => snoozeNeedsYou(i.id, new Date(now().getTime() + DAY), now())).toThrow("pinned");
    expect([skipNeedsYou(i.id, "josh"), finishNeedsYou(i.id, "josh")]).toEqual([false, false]);
    expect(audits("christine")).toHaveLength(1);
  });

  it("survives a restart and stays through the next month, beside that one", () => {
    auditTick(now());
    moveTo(E("2027-01-01T08:00"));
    auditTick(now());
    // What a restart does: this connection is closed and the database is opened again from its file.
    const [file, before] = [process.env.CC_DB_PATH, getDb()];
    useTempDb();
    getDb();
    process.env.CC_DB_PATH = file;
    expect(getDb()).not.toBe(before);
    expect(audits()).toHaveLength(1);
    moveTo(E("2027-02-01T08:00"));
    expect(auditTick(now())).toEqual(["2027-01"]);
    expect(audits().map((i) => i.title).sort()).toEqual(["Reconcile December 2026", "Reconcile January 2027"]);
  });

  it("a Mac that was off on the 1st opens every missed month at the next look", () => {
    auditTick(now());
    moveTo(E("2027-03-09T08:00"));
    expect(auditTick(now())).toEqual(["2026-12", "2027-01", "2027-02"]);
  });

  it("with no accounts it stays, and says what to do; with the switch off nothing opens", () => {
    auditTick(now());
    setSwitch("statement_audit", false);
    moveTo(E("2027-01-01T08:00"));
    expect(auditTick(now())).toEqual([]);
    setSwitch("statement_audit", true);
    auditTick(now());
    expect(audits()[0].detail).toContain("Add your bank and card accounts");
    expect(listMonths()[0].doneAt).toBeNull();
  });
});

// ---- Setting up a month -----------------------------------------------------------------------------------------

const BANK = "Date,Description,Amount\n";
let bank: number, card: number, cards: number[];
async function ready(): Promise<void> {
  auditTick(now());
  moveTo(E("2027-01-02T08:00"));
  auditTick(now());
  addAccount({ name: "Sample Checking", kind: "bank", last4: "5550", cards: "" });
  addAccount({ name: "Sample Visa", kind: "card", last4: "", cards: "Card A 1111\nCard B 2222\nCard C 3333\nCard D 4444" });
  const all = listAccounts();
  bank = all.find((a) => a.kind === "bank")!.id;
  card = all.find((a) => a.kind === "card" && a.parentId === null)!.id;
  cards = all.filter((a) => a.parentId === card).map((a) => a.id);
}
let files = 0;
const csv = (body: string) => Buffer.from(body);
async function add(accountId: number, body: string | Buffer, name = `file${++files}.csv`): Promise<string> {
  const data = Buffer.isBuffer(body) ? body : csv(body);
  const r = await addStatement({ month: M, accountId, name, data }, "josh", now());
  if (r.kind === "added") return r.said;
  const again = await addStatement({ month: M, accountId, name, data, mapping: r.look.guess }, "josh", now());
  if (again.kind !== "added") throw new Error("the columns were asked for twice");
  return again.said;
}
const expense = (id: string, date: string, supplier: string, amount: number, project = "Sample Oak Kitchen") => books().expenses.push({ id, date, supplier, amount, project_id: project ? "job-oak" : "", project_name: project });
const state = () => monthState(M);
const flat = (): AccountState[] => state().accounts.flatMap((a) => [a, ...a.cards]);
const acct = (id: number) => flat().find((a) => a.id === id)!;
const rows = () => flat().flatMap((a) => a.rows);
const states = () => rows().map((r) => `${r.text}: ${r.state}${r.mark ? ` ${r.mark}` : ""}`);
const CARDS = "Transaction Date,Description,Amount,Card No.\n";

describe("check 6: reconciling a month", () => {
  beforeEach(ready);

  it("exact matches, within 5 days and with a supplier that is close", async () => {
    expense("e1", "2026-12-03", "Sample Tile Supply", 84);
    expense("e2", "2026-12-10", "Example Hardware", 20);
    await add(card, `${CARDS}12/05/2026,SAMPLE TILE SUPPLY #0012 FL,84.00,1111\n12/16/2026,EXAMPLE HARDWARE,20.00,1111\n12/11/2026,PLACEHOLDER GOODS,20.00,2222\n`);
    expect(states()).toEqual(["SAMPLE TILE SUPPLY #0012 FL: matched", "EXAMPLE HARDWARE: open", "PLACEHOLDER GOODS: open"]);
    // Six days off, and a different supplier: offered or left, never taken.
    expect(offers(rows()).get(rows()[2].id)!.same).toMatchObject({ ref: "e2" });
    linkRow(rows()[2].id, "expense", "e2", "josh", now());
    expect(states()[2]).toBe("PLACEHOLDER GOODS: matched");
  });

  it("one charge that is several expenses, and several charges that are one expense", async () => {
    expense("a", "2026-12-03", "Sample Tile Supply", 30);
    expense("b", "2026-12-03", "Sample Tile Supply", 50);
    expense("c", "2026-12-08", "Example Hardware", 300);
    await add(card, `${CARDS}12/03/2026,SAMPLE TILE SUPPLY,80.00,1111\n12/08/2026,EXAMPLE HARDWARE,200.00,1111\n12/08/2026,EXAMPLE HARDWARE,100.00,2222\n`);
    expect(rows().every((r) => r.state === "matched")).toBe(true);
    expect(state().extras).toEqual([]);
  });

  it("two ways to add up means none is taken", async () => {
    for (const [id, n] of [["a", 30], ["b", 50], ["c", 30], ["d", 50]] as const) expense(id, "2026-12-03", "Sample Tile Supply", n);
    await add(card, `${CARDS}12/03/2026,SAMPLE TILE SUPPLY,80.00,1111\n`);
    expect(states()).toEqual(["SAMPLE TILE SUPPLY: open"]);
  });

  it("two charges of the same amount each get their own expense, whatever the order", async () => {
    // The greedy choice for the first charge would leave the second with none.
    expense("early", "2026-12-01", "Sample Tile Supply", 40);
    expense("late", "2026-12-07", "Sample Tile Supply", 40);
    await add(card, `${CARDS}12/04/2026,SAMPLE TILE SUPPLY,40.00,1111\n12/11/2026,SAMPLE TILE SUPPLY,40.00,1111\n`);
    expect(rows().map((r) => r.state)).toEqual(["matched", "matched"]);
    // With only one expense, only one is matched.
    books().expenses = books().expenses.filter((e) => e.id !== "late");
    await compare(M, now());
    expect(rows().filter((r) => r.state === "matched")).toHaveLength(1);
  });

  it("a charge with no expense is left, and an expense with no charge is listed", async () => {
    expense("extra", "2026-12-09", "Example Electric", 55);
    await add(card, `${CARDS}12/03/2026,PLACEHOLDER GOODS,12.00,1111\n`);
    expect(states()).toEqual(["PLACEHOLDER GOODS: open"]);
    expect(state().extras).toMatchObject([{ id: "extra", twice: false }]);
    expenseIsFine("extra", "paid by check", "josh", now());
    expect(state().extras).toEqual([]);
  });

  it("a duplicate pair is listed once, also when both have a charge", async () => {
    expense("one", "2026-12-09", "Example Electric", 55);
    expense("two", "2026-12-09", "Example Electric", 55);
    await add(card, `${CARDS}12/09/2026,EXAMPLE ELECTRIC,55.00,1111\n`);
    expect(state().extras).toMatchObject([{ twice: true, cents: 5500 }]);
    await add(card, `${CARDS}12/10/2026,EXAMPLE ELECTRIC,55.00,2222\n`);
    expect(rows().every((r) => r.state === "matched")).toBe(true);
    expect(state().extras).toMatchObject([{ twice: true }]);
  });

  it("a card payment is a transfer on both sides; a refund stays a refund; a client's deposit needs nothing", async () => {
    expense("r", "2026-12-12", "Example Hardware", -15);
    await add(bank, `${BANK}12/10/2026,SAMPLE VISA PAYMENT,-500.00\n12/11/2026,MOBILE DEPOSIT,2500.00\n`);
    await add(card, `${CARDS}12/11/2026,PAYMENT THANK YOU,-500.00,\n12/12/2026,EXAMPLE HARDWARE,-15.00,1111\n12/13/2026,PLACEHOLDER GOODS,-9.00,1111\n`);
    expect(states().sort()).toEqual(["EXAMPLE HARDWARE: matched", "MOBILE DEPOSIT: money_in", "PAYMENT THANK YOU: matched transfer", "PLACEHOLDER GOODS: open", "SAMPLE VISA PAYMENT: matched transfer"]);
  });

  it("receipts Command Center forwarded count as recorded", async () => {
    addReceipt({ ref: "x", source: "drop", at: "2026-12-05T10:00:00-05:00", state: "sent", filedAs: "overhead", mailedAt: "2026-12-05", supplier: "Example Office", date: "2026-12-05", cents: 3100 });
    await add(card, `${CARDS}12/06/2026,EXAMPLE OFFICE,31.00,1111\n`);
    expect(states()).toEqual(["EXAMPLE OFFICE: matched"]);
  });

  it("a gap in the balances stops Reconciled until it is closed", async () => {
    await add(bank, `${BANK}12/10/2026,PLACEHOLDER GOODS,-20.00\n12/11/2026,EXAMPLE OFFICE,-5.00\n`);
    for (const r of rows()) markRow(r.id, "overhead", "", "josh", now());
    expect(acct(bank).why).toBe("Enter the opening and closing balance");
    const f = acct(bank).files[0].id;
    expect(setBalances(f, "1,000.00", "970.00", "josh", now())).toContain("$5.00 apart");
    expect(acct(bank).canReconcile).toBe(false);
    expect(() => reconcile(M, bank, "josh", now())).toThrow("a charge is missing or doubled");
    expect(setBalances(f, "1000", "975", "josh", now())).toBe("The balances add up.");
    expect(reconcile(M, bank, "josh", now())).toBe("Sample Checking is reconciled.");
  });

  it("the same file twice is refused, and an overlapping one counts nothing twice", async () => {
    const a = `${BANK}12/10/2026,PLACEHOLDER GOODS,-20.00\n12/10/2026,PLACEHOLDER GOODS,-20.00\n`;
    await add(bank, a);
    await expect(add(bank, a)).rejects.toThrow("already added for December 2026");
    expect(rows()).toHaveLength(2); // two alike in one file are two charges
    expect(await add(bank, `${a}12/11/2026,EXAMPLE OFFICE,-5.00\n`)).toContain("2 were already here");
    expect(rows().filter((r) => r.state !== "repeat")).toHaveLength(3);
    // Taking the first one out brings its lines back from the second.
    removeFile(acct(bank).files[0].id, "josh", now());
    expect(rows().map((r) => r.state)).toEqual(["open", "open", "open"]);
  });

  it("a job charge goes through Receipts with his confirm, and matches once it is entered", async () => {
    await add(card, `${CARDS}12/03/2026,PLACEHOLDER GOODS,12.00,1111\n`);
    const id = rows()[0].id;
    await refreshJobs(now());
    markRow(id, "job", "corner bead", "josh", now());
    const [r] = findReceipts("source = 'statement'");
    expect(books().expenses).toHaveLength(0);
    expect(acct(cards[0]).canReconcile).toBe(false);
    putBack(r.id, "josh", now());
    expect(rows()[0].state).toBe("open");
    markRow(id, "job", "corner bead", "josh", now());
    await enterJob(r.id, { projectId: "job-oak", lineId: "oak-paint" }, "josh", now());
    expect(rows()[0]).toMatchObject({ state: "matched", mark: "job" });
    expect(books().expenses).toHaveLength(1);
  });

  it("what he chose before is offered and never applied", async () => {
    await add(card, `${CARDS}12/03/2026,PLACEHOLDER GOODS,12.00,1111\n`);
    markRow(rows()[0].id, "overhead", "shop supplies", "josh", now());
    await add(card, `${CARDS}12/20/2026,PLACEHOLDER GOODS,18.00,1111\n`);
    const open = rows().find((r) => r.state === "open")!;
    expect(offers(rows()).get(open.id)!.before).toEqual({ mark: "overhead", note: "shop supplies" });
    undoRow(rows()[0].id, "josh", now());
    expect(rows().map((r) => r.state)).toEqual(["open", "open"]);
  });

  it("a whole month: each card on its own, the card when all are, the item goes only at the end, the summary stays", async () => {
    expense("e1", "2026-12-03", "Sample Tile Supply", 84);
    expense("extra", "2026-12-09", "Example Electric", 55);
    await add(card, `${CARDS}12/03/2026,SAMPLE TILE SUPPLY,84.00,1111\n12/04/2026,PLACEHOLDER GOODS,12.00,2222\n12/20/2026,PAYMENT THANK YOU,-100.00,\n`);
    setBalances(acct(card).files[0].id, "100.00", "96.00", "josh", now());
    noActivity(M, bank, "josh", now());
    reconcile(M, bank, "josh", now());
    reconcile(M, cards[0], "josh", now());
    expect(() => reconcile(M, cards[1], "josh", now())).toThrow("1 to decide");
    markRow(rows().find((r) => r.text === "PLACEHOLDER GOODS")!.id, "personal", "", "josh", now());
    for (const c of [cards[1], cards[2]]) reconcile(M, c, "josh", now());
    // The last card waits for the charge on no card, then for the expense with no charge.
    expect(() => reconcile(M, cards[3], "josh", now())).toThrow("none of the cards");
    markRow(rows().find((r) => r.text === "PAYMENT THANK YOU")!.id, "transfer", "", "josh", now());
    expect(acct(card).done).toBeNull();
    expect(() => reconcile(M, cards[3], "josh", now())).toThrow("1 EZ Binder expense with no charge");
    expenseIsFine("extra", "", "josh", now());
    expect(audits()).toHaveLength(1);
    expect(reconcile(M, cards[3], "josh", now())).toBe("December 2026 is reconciled.");
    expect(acct(card).done).not.toBeNull();
    expect(audits()).toEqual([]);
    expect(savedSummary(M)!.find((l) => l.account === "Card B")).toMatchObject({ charges: 1, out: 1200, personal: 1 });
    expect(summaryCsv(M)).toContain('"Card B",2026-12-04,"PLACEHOLDER GOODS",12.00,"Personal"');
    // Reopening brings the item back.
    reopenAccount(M, cards[3], "josh", now());
    expect(audits()).toHaveLength(1);
  });

  it("taking a file away opens every account that rested on it, also one with no charges", async () => {
    noActivity(M, bank, "josh", now());
    reconcile(M, bank, "josh", now());
    removeFile(acct(bank).files[0].id, "josh", now());
    expect([acct(bank).done, acct(bank).canReconcile]).toEqual([null, false]);
    await add(card, `${CARDS}12/10/2026,SAMPLE PAINT CO,20.00,1111\n`);
    const file = acct(card).files[0].id;
    setBalances(file, "0", "20", "josh", now());
    reconcile(M, cards[1], "josh", now()); // on the statement, with no charge
    expect(acct(cards[1]).done).not.toBeNull();
    removeFile(file, "josh", now());
    expect(acct(cards[1]).done).toBeNull();
  });

  it("an expense changed in EZ Binder opens its charge again", async () => {
    expense("e1", "2026-12-03", "Sample Tile Supply", 84);
    await add(card, `${CARDS}12/03/2026,SAMPLE TILE SUPPLY,84.00,1111\n`);
    expect(rows()[0].state).toBe("matched");
    books().expenses[0].amount = 48;
    await compare(M, now());
    expect(rows()[0].state).toBe("open");
  });

  it("nobody but Josh decides anything", async () => {
    await add(card, `${CARDS}12/03/2026,PLACEHOLDER GOODS,12.00,1111\n`);
    const id = rows()[0].id;
    for (const by of ["christine", "app", "claude", "duet", "shortcut"]) {
      for (const go of [() => markRow(id, "overhead", "", by), () => undoRow(id, by), () => reconcile(M, cards[0], by), () => reopenAccount(M, cards[0], by), () => expenseIsFine("x", "", by), () => noActivity(M, bank, by), () => setBalances(1, "1", "1", by), () => removeFile(1, by), () => linkRow(id, "expense", "x", by)]) expect(go).toThrow("Only Josh");
      await expect(addStatement({ month: M, accountId: bank, name: "a.csv", data: csv("x") }, by)).rejects.toThrow("Only Josh");
    }
  });

  it("check 8: no account or card number longer than four digits is kept, shown or downloaded", async () => {
    addAccount({ name: "Spare 4000001234561111", kind: "bank", last4: "", cards: "" });
    await add(bank, `${BANK}12/10/2026,TRANSFER TO CHK 123456789012,-20.00\n12/11/2026,EXAMPLE OFFICE 4000 0012 3456 1111,-5.00\n12/12/2026,ACH 99887766 PLACEHOLDER,-6.00\n`, "statement 4000001234561111.csv");
    markRow(rows()[0].id, "overhead", "acct 123456789012", "josh", now());
    for (const place of [dump(), summaryCsv(M), JSON.stringify(state())]) {
      for (const n of ["4000001234561111", "4000 0012 3456 1111", "123456789012", "99887766"]) expect(place).not.toContain(n);
      expect(place).toContain("9012"); // the control: the last four are kept
    }
    expect(() => addAccount({ name: "X", kind: "bank", last4: "123456", cards: "" })).toThrow("last 4 digits");
    expect(() => addAccount({ name: "X", kind: "card", last4: "", cards: "Card 4000001234561111" })).toThrow("last 4 digits");
  });
});

describe("reading the files", () => {
  it("separate money out and money in columns, quotes, commas and a running balance", () => {
    const file = 'Date,Payee,Debit,Credit,Balance\r\n12/01/2026,"Shop, The ""Best""","1,000.50",,"-0.50"\r\n12/02/2026,Deposit,,100.00,99.50\r\n';
    const { guess } = lookAtCsv(file, "bank");
    expect(guess).toMatchObject({ date: 0, text: 1, amount: null, out: 2, in: 3, balance: 4 });
    const s = readCsv(file, guess, "bank");
    expect(s.rows.map((r) => [r.text, r.cents])).toEqual([['Shop, The "Best"', 100050], ["Deposit", -10000]]);
    expect([s.opening, s.closing]).toEqual([100000, 9950]);
  });

  it("the bank's own opening and closing lines, newest first, and purchases as minus on a card", () => {
    const file = "Description,,Summary Amt.\nBeginning balance as of 12/01/2026,,500.00\nEnding balance as of 12/31/2026,,455.00\n\nDate,Description,Amount\n12/09/2026,B,-40.00\n12/02/2026,A,-5.00\n";
    const s = readCsv(file, lookAtCsv(file, "bank").guess, "bank");
    expect([s.opening, s.closing, s.opening! + activity("bank", s.rows.map((r) => r.cents))]).toEqual([50000, 45500, 45500]);
    const c = "Date,Description,Amount\n12/09/2026,B,-40.00\n12/02/2026,A,-5.00\n12/03/2026,PAYMENT,20.00\n";
    expect(readCsv(c, lookAtCsv(c, "card").guess, "card").rows.map((r) => r.cents)).toEqual([4000, 500, -2000]);
  });

  it("a line that cannot be read refuses the whole file", () => {
    const file = "Date,Description,Amount\n12/09/2026,B,40.00\nsoon,A,5.00\n";
    expect(() => readCsv(file, lookAtCsv(file, "card").guess, "card")).toThrow("1 line could not be read");
  });

  const PDF = (last: string) => `Sample Bank\nBeginning balance on December 1 $1,000.00\nDeposits\n12/02 CLIENT CHECK 250.00\nWithdrawals\n12/05 EXAMPLE OFFICE 30.00\n12/06 PLACEHOLDER GOODS 20.00\nEnding balance on December 31 ${last}`;
  it("a PDF is taken only when it adds up to the cent; otherwise the CSV is asked for", async () => {
    expect(readStatementText(PDF("$1,200.00"), M, "bank")!.rows.map((r) => [r.date, r.cents])).toEqual([["2026-12-02", -25000], ["2026-12-05", 3000], ["2026-12-06", 2000]]);
    expect(readStatementText(PDF("$1,200.01"), M, "bank")).toBeNull();
    await ready();
    await expect(add(bank, textPdf(PDF("$1,200.01")), "a.pdf")).rejects.toThrow("Download the CSV");
    await expect(add(bank, textPdf(PDF("$1,200.00")), "b.pdf")).resolves.toContain("3 lines added");
    expect(acct(bank).files[0].gap).toBe(0);
  });

  it("a file for another month is refused", async () => {
    await ready();
    await expect(add(bank, `${BANK}10/10/2026,PLACEHOLDER GOODS,-20.00\n`)).rejects.toThrow("not December 2026");
    expect(getDb().prepare("SELECT count(*) AS n FROM audit_files").get()).toEqual({ n: 0 });
  });
});
