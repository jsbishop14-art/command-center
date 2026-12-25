import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { getDb } from "../../src/lib/db";
import { setPeople } from "../../src/lib/assistant/settings";
import { checkTools } from "../../src/lib/ezconnector/client";
import { books } from "../../src/lib/ezconnector/stub";
import { runNeedsAction } from "../../src/lib/needs/actions";
import { finishNeedsYou, getNeedsItem, listNeedsYou, skipNeedsYou } from "../../src/lib/needs/store";
import { enterJob, fileAnyway, fileOverhead, filePersonal, lookAgain, overheadWasSent, pickJob, putBack } from "../../src/lib/receipts/enter";
import { dropReceipt, recheckCards } from "../../src/lib/receipts/find";
import { parseReceipt } from "../../src/lib/receipts/parse";
import { textPdf } from "../../src/lib/receipts/pdf";
import { getReceipt, loadFile, updateReceipt } from "../../src/lib/receipts/store";
import { firstSuggestions } from "../../src/lib/receipts/view";
import { clearJob, rankJobs, type JobText } from "../../src/lib/receipts/words";
import { ACCOUNTING, all, calls, CARD, CARD2, claudeCalls, dump, emails, JOBS, last, look, paper, PERSONAL_CARD, receiptMail, setRaw, setUpReceipts, type Paper } from "./receipts-kit";
import { DAY, later, MIN, now, START, tearDown } from "./sweep-kit";

beforeEach(() => setUpReceipts());
afterEach(tearDown);

const jobTexts: JobText[] = JOBS.map((j) => ({ id: j.id, name: j.name, number: String(j.project_number), client: String(j.client), address: String(j.address) }));

// ---- Check 1: invented receipts -----------------------------------------------------------------------------

type Want = { verdict?: "receipt" | "refund" | "not" | "unclear"; cents?: number; date?: string; job?: string | null; cards?: string[]; tax?: number; text?: string; subject?: string };
const CASES: [string, Paper, Want][] = [
  // A clear PO
  ["po is the job name", { po: "Sample Oak Kitchen" }, { job: "job-oak" }],
  ["po is part of the name", { po: "Oak kitchen" }, { job: "job-oak" }],
  ["po is the job number", { po: "S-104" }, { job: "job-pine" }],
  ["po is the client", { po: "Alder" }, { job: "job-oak" }],
  ["po is the client with the word job", { po: "Cedar job" }, { job: "job-pine" }],
  // Misspelled
  ["one letter missing", { po: "Pinewod" }, { job: "job-pine" }],
  ["two letters swapped", { po: "Pinewodo" }, { job: "job-pine" }],
  ["wrong letter in the client", { po: "Aldar" }, { job: "job-oak" }],
  ["written as one word", { po: "SAMPLEOAKKITCHEN" }, { job: "job-oak" }],
  ["capitals and a typo", { po: "PINEWOOOD" }, { job: "job-pine" }],
  // An address
  ["po is the address", { po: "77 Placeholder Ln" }, { job: "job-pine" }],
  ["po is the street name", { po: "Placeholder Lane" }, { job: "job-pine" }],
  ["po is number and street", { po: "14 Sample Oak" }, { job: "job-oak" }],
  // Two similar jobs
  ["two jobs share the name", { po: "Harbor" }, { job: null }],
  ["two jobs share the client", { po: "Birch" }, { job: null }],
  ["the word that differs settles it", { po: "Harbor Test South" }, { job: "job-harbor-s" }],
  ["one word, and the end differs", { po: "HARBORTESTSOUTH" }, { job: "job-harbor-s" }],
  ["the house number settles it", { po: "200 Example Harbor" }, { job: "job-harbor-n" }],
  // None
  ["no po at all", {}, { job: null }],
  ["a po that fits no job", { po: "Restock van" }, { job: null }],
  ["a word every kitchen shares", { po: "Bathroom" }, { job: null }],
  // Split tender
  ["two cards", { total: "300.00", tail: [`VISA ending in ${CARD}   200.00`, `MASTERCARD ending in ${CARD2}   100.00`] }, { cents: 30000, cards: [CARD, CARD2] }],
  ["card and cash", { total: "50.00", tail: ["CASH   20.00", `VISA ending in ${CARD}   30.00`] }, { cents: 5000, cards: [CARD] }],
  // Refunds
  ["a refund by name", { total: "40.00", tail: ["REFUND TO VISA", `ending in ${CARD}`] }, { verdict: "refund", cents: -4000 }],
  ["a refund with a minus", { total: "-12.34" }, { verdict: "refund", cents: -1234 }],
  ["a return policy is not a refund", { total: "12.34", tail: [`VISA ending in ${CARD}`, "Returns accepted within 90 days"] }, { verdict: "receipt", cents: 1234 }],
  // Not receipts
  ["a quote", {}, { verdict: "not", subject: "Your quote", text: "QUOTE 5521\nSample Tile Supply\nTile  84.00\nTOTAL 84.00\nQuote valid for 30 days" }],
  ["an estimate", {}, { verdict: "not", subject: "Estimate 12", text: "Estimate\nTOTAL 84.00" }],
  ["a shipping notice", {}, { verdict: "not", subject: "Your order has shipped", text: "Your order has shipped\nTracking number 1Z\nOrder total 84.00" }],
  ["a statement", {}, { verdict: "not", subject: "Your statement is ready", text: "Account statement\nPrevious balance 10.00\nTOTAL 84.00" }],
  ["an unpaid invoice", {}, { verdict: "not", subject: "Invoice 9", text: "INVOICE\nSample Tile Supply\nTotal 84.00\nPlease remit" }],
  ["a sale flyer", {}, { verdict: "not", subject: "Big savings", text: "Everything 20% off this weekend" }],
  // Cards
  ["a personal card", { card: PERSONAL_CARD }, { cards: [PERSONAL_CARD] }],
  ["a starred card number", { tail: [`XXXXXXXXXXXX${CARD} VISA`] }, { cards: [CARD] }],
  ["a whole card number in groups", { tail: ["VISA 4000 0012 3456 1111"] }, { cards: [CARD] }],
  ["subtotal and tax", { items: ["GROUT  10.00"], total: "10.70", tail: ["SUBTOTAL 10.00", "SALES TAX 0.70", `VISA ending in ${CARD}`] }, { cents: 1070, tax: 70 }],
  ["parts that do not add up", { total: "99.99", tail: ["SUBTOTAL 10.00", "SALES TAX 0.70", `VISA ending in ${CARD}`] }, { verdict: "unclear" }],
  ["a date in words", { date: "Dec 1, 2026" }, { date: "2026-12-01" }],
];

describe("check 1: reading receipts and matching the PO", () => {
  it(`there are ${CASES.length} invented receipts, at least 30`, () => expect(CASES.length).toBeGreaterThanOrEqual(30));

  it.each(CASES)("%s", (_name, p, want) => {
    const r = parseReceipt(want.text ?? paper(p), { subject: want.subject ?? "Your receipt", from: "Sample Tile Supply <no-reply@store.example>", day: "2026-12-02" });
    expect(r.verdict).toBe(want.verdict ?? "receipt");
    if (want.cents !== undefined) expect(r.cents).toBe(want.cents);
    if (want.tax !== undefined) expect(r.taxCents).toBe(want.tax);
    if (want.date) expect(r.date).toBe(want.date);
    if (want.cards) expect(r.cards.map((c) => c.last4)).toEqual(want.cards);
    if (want.job !== undefined) expect(clearJob(rankJobs(r.po, jobTexts))?.id ?? null).toBe(want.job);
  });

  it("a clear PO shows the job to confirm; none asks Job, Overhead or Personal", async () => {
    receiptMail({ po: "Sample Oak Kitchen" });
    receiptMail({ supplier: "Example Hardware", total: "9.00" });
    expect(await look()).toBe("Receipts: 2 found");
    const [a, b] = all();
    expect([a.projectId, a.lines[0].id]).toEqual(["job-oak", "oak-tile"]);
    expect(getNeedsItem(a.needsId!)!.actions.map((x) => x.label)).toEqual(["Confirm the line", "Overhead", "Personal"]);
    expect(b.projectId).toBeNull();
    expect(getNeedsItem(b.needsId!)!.actions.map((x) => x.label)).toEqual(["Job", "Overhead", "Personal"]);
    expect(claudeCalls()).toBe(0); // code read both
  });

  it("a personal card, a card not on the list and no card go aside; adding the card brings it up", async () => {
    receiptMail({ card: PERSONAL_CARD });
    receiptMail({ supplier: "Example Hardware", total: "9.00", tail: ["PAID CASH"] });
    receiptMail({ supplier: "Example Electric", total: "300.00", tail: [`VISA ending in ${CARD}  200.00`, `VISA ending in ${PERSONAL_CARD}  100.00`] });
    await look();
    expect(all().map((r) => r.state)).toEqual(["aside", "aside", "aside"]);
    expect(listNeedsYou("josh", now(), "josh")).toEqual([]);
    setPeople({ cardEndings: [CARD, PERSONAL_CARD], workContacts: [], groupChats: [], leaveOut: [] });
    expect(recheckCards(now())).toBe(2);
    expect(all().map((r) => r.state)).toEqual(["open", "aside", "open"]);
  });

  it("the same email is never read in twice, and a second look finds nothing", async () => {
    receiptMail();
    await look();
    expect(await look()).toBe("Receipts: nothing new");
    expect(all()).toHaveLength(1);
  });
});

// ---- Claude, once -----------------------------------------------------------------------------------------------

describe("Claude is asked only for what code cannot do, once", () => {
  it("an unreadable one goes in one batch, only values in its words are kept, and it is not asked again", async () => {
    receiptMail({ total: "99.99", tail: ["SUBTOTAL 10.00", "SALES TAX 0.70", `VISA ending in ${CARD}`] });
    setRaw({ items: [{ id: "r1", what: "receipt", supplier: "Made Up Store", date: "2026-11-30", total: 123.45, tax: null, items: [], po: null, card: null }] });
    await look();
    expect(claudeCalls()).toBe(1);
    // None of what it made up is on the paper, so none of it was taken.
    expect(last()).toMatchObject({ supplier: "Sample Tile Supply", date: "2026-12-01", cents: 9999 });
    await look();
    expect(claudeCalls()).toBe(1);
  });

  it("line items: asked when code has no clear first choice; an answer off the list is ignored", async () => {
    receiptMail({ po: "Sample Oak Kitchen", supplier: "Example Hardware", items: ["WIDGET 5.00"], total: "5.00" });
    setRaw({ items: [{ id: "r1", line: "l4", why: "sounds electrical" }] });
    await look();
    expect(claudeCalls()).toBe(1);
    expect(last().lines[0]).toEqual({ id: "oak-elec", name: "Electrical", why: "Claude's suggestion: sounds electrical" });
    receiptMail({ po: "Harbor Test North", supplier: "Example Hardware", items: ["WIDGET 6.00"], total: "6.00" });
    setRaw({ items: [{ id: "r1", line: "l99", why: "made up" }] });
    await look();
    expect(last().lines.map((l) => l.id)).toEqual(["hn-frame", "hn-roof"]);
  });

  it("a clear first choice asks nothing, and a one-line job shows that line", async () => {
    receiptMail({ po: "Pinewood" });
    await look();
    expect(last().lines).toEqual([{ id: "pine-all", name: "Everything", why: "The only line on this job" }]);
    expect(claudeCalls()).toBe(0);
  });
});

// ---- Check 2: one or the other, never both ------------------------------------------------------------------------

async function one(p: Paper = {}): Promise<number> {
  receiptMail({ po: "Sample Oak Kitchen", ...p });
  await look();
  return last().id;
}
const JOB = { projectId: "job-oak", lineId: "oak-tile" };

describe("check 2: a job receipt is one expense and no email, overhead one email and no expense", () => {
  it("job", async () => {
    const id = await one();
    const r = await enterJob(id, JOB, "josh", now());
    expect(r).toMatchObject({ kind: "done" });
    expect(calls("create_expense")).toHaveLength(1);
    expect(calls("create_expense")[0].args).toMatchObject({ project_id: "job-oak", supplier: "Sample Tile Supply", amount: 84, expense_date: "2026-12-01", line_item_id: "oak-tile", receipt_mime_type: "application/pdf" });
    expect(emails()).toHaveLength(0);
    expect(getReceipt(id)).toMatchObject({ state: "entered", filedAs: "job", mailedAt: null });
    expect(getNeedsItem(getReceipt(id)!.needsId!)!.status).toBe("finished");
    // Every other way of filing it is now refused.
    for (const go of [() => enterJob(id, { ...JOB, again: true }, "josh"), () => fileOverhead(id, { again: true }, "josh"), async () => filePersonal(id, "josh"), async () => putBack(id, "josh")]) await expect(go()).rejects.toThrow("already handled");
    expect([calls("create_expense").length, emails().length]).toEqual([1, 0]);
  });

  it("overhead", async () => {
    const id = await one();
    expect(await fileOverhead(id, {}, "josh", now())).toEqual({ kind: "done", said: "Forwarded to accounting." });
    expect(emails()).toHaveLength(1);
    expect(emails()[0]).toContain(`To: ${ACCOUNTING}\r\n`);
    expect(emails()[0]).toContain('filename="receipt.pdf"');
    expect(calls("create_expense")).toHaveLength(0);
    await expect(enterJob(id, { ...JOB, again: true }, "josh")).rejects.toThrow("already handled");
    expect([calls("create_expense").length, emails().length]).toEqual([0, 1]);
  });

  it("both pressed at the same moment: only one happens", async () => {
    const id = await one();
    const done = await Promise.allSettled([enterJob(id, JOB, "josh"), fileOverhead(id, {}, "josh"), enterJob(id, JOB, "josh"), fileOverhead(id, {}, "josh")]);
    expect(done.filter((d) => d.status === "fulfilled")).toHaveLength(1);
    expect(calls("create_expense").length + emails().length).toBe(1);
  });

  it("the database itself refuses a receipt with both", async () => {
    const id = await one();
    await enterJob(id, JOB, "josh");
    expect(() => getDb().prepare("UPDATE receipts SET mailed_at = '2026-12-02' WHERE id = ?").run(id)).toThrow("CHECK");
    expect(() => getDb().prepare("UPDATE receipts SET filed_as = 'overhead' WHERE id = ?").run(id)).toThrow("CHECK");
  });

  it("personal is recorded and sent nowhere", async () => {
    const id = await one();
    filePersonal(id, "josh");
    expect([getReceipt(id)!.state, calls("create_expense").length, emails().length]).toEqual(["personal", 0, 0]);
  });

  it("EZ Binder does the work but never answers: found by reading back, never entered twice", async () => {
    const id = await one();
    books().lose = ["create_expense"];
    await enterJob(id, JOB, "josh");
    expect(getReceipt(id)!.state).toBe("entered");
    expect(books().expenses).toHaveLength(1);
  });

  it("neither answers: it waits as not certain, cannot go to accounting, and Look again settles it", async () => {
    const id = await one();
    books().lose = ["create_expense"];
    // The first list_expenses is the duplicate check; the read back is what fails.
    const log = books().log;
    vi.spyOn(log, "push").mockImplementation((...c) => {
      if (c[0].name === "create_expense") books().refuse = { list_expenses: "busy" };
      return Array.prototype.push.apply(log, c);
    });
    await enterJob(id, JOB, "josh", now());
    expect(getReceipt(id)!.state).toBe("entering");
    expect(getNeedsItem(getReceipt(id)!.needsId!)!.actions.flatMap((a) => (a.kind === "link" ? [a.href] : []))).toContain("/go/job/job-oak"); // CC19
    await expect(fileOverhead(id, { again: true }, "josh")).rejects.toThrow("already handled");
    books().refuse = {};
    later(2 * MIN);
    expect(await lookAgain(id, "josh", now())).toContain("read back");
    expect([getReceipt(id)!.state, books().expenses.length, emails().length]).toEqual(["entered", 1, 0]);
  });

  it("EZ Binder says no: its reason is shown and nothing changed", async () => {
    const id = await one();
    books().refuse = { create_expense: "This job is locked." };
    await expect(enterJob(id, JOB, "josh")).rejects.toThrow("This job is locked.");
    expect(getReceipt(id)).toMatchObject({ state: "open", filedAs: null });
    books().refuse = {};
    await enterJob(id, JOB, "josh");
    expect(books().expenses).toHaveLength(1);
  });

  it("an email that may or may not have gone is his to settle", async () => {
    const { stubMail } = await import("../../src/lib/mail/stub");
    const id = await one();
    stubMail().fail = "messages/send";
    expect(await fileOverhead(id, {}, "josh", now())).toMatchObject({ kind: "done", said: expect.stringContaining("Not certain") });
    await expect(enterJob(id, JOB, "josh")).rejects.toThrow("already handled");
    stubMail().fail = null;
    overheadWasSent(id, false, "josh", now());
    await fileOverhead(id, {}, "josh", now());
    expect(emails()).toHaveLength(1);
  });

  it("looks already entered: needs a second yes, for both ways", async () => {
    books().expenses.push({ id: "crew-1", date: "2026-12-01", supplier: "SAMPLE TILE SUPPLY #12", amount: 84, project_id: "job-oak", project_name: "Sample Oak Kitchen" });
    const id = await one();
    expect(getNeedsItem(last().needsId!)!.detail).toContain("Looks already entered: EZ Binder has SAMPLE TILE SUPPLY #12, $84.00");
    expect(await enterJob(id, JOB, "josh")).toMatchObject({ kind: "again" });
    expect(await fileOverhead(id, {}, "josh")).toMatchObject({ kind: "again" });
    expect([calls("create_expense").length, emails().length]).toEqual([0, 0]);
    // From the Needs you list too: the first press only changes the button.
    const item = getReceipt(id)!.needsId!;
    await expect(runNeedsAction(item, "receipt-overhead", "josh")).rejects.toThrow("Nothing was sent");
    expect(emails()).toHaveLength(0);
    expect(await runNeedsAction(item, "receipt-overhead-again", "josh")).toBe("Forwarded to accounting.");
    expect(emails()).toHaveLength(1);
    // And one already forwarded counts the same.
    const two = await one({ supplier: "Sample Tile Supply" });
    books().expenses = [];
    expect(await enterJob(two, JOB, "josh")).toMatchObject({ kind: "again", why: expect.stringContaining("was forwarded to accounting") });
  });

  it("refunds are entered as minus amounts", async () => {
    const id = await one({ total: "40.00", tail: ["REFUND TO VISA", `ending in ${CARD}`] });
    await enterJob(id, JOB, "josh");
    expect(calls("create_expense")[0].args.amount).toBe(-40);
    expect(getReceipt(id)!.state).toBe("entered");
  });
});

// ---- Check 3: the line ----------------------------------------------------------------------------------------------

describe("check 3: the line item", () => {
  it("is set and read back", async () => {
    const id = await one();
    await enterJob(id, JOB, "josh");
    expect(books().expenses[0]).toMatchObject({ line_item_id: "oak-tile", line_item_name: "Tile" });
    expect(getReceipt(id)!.note).toBe("");
  });

  it("no line field in EZ Binder: it goes at the start of the description and the item says to set it", async () => {
    books().lineField = false;
    await checkTools();
    const id = await one();
    await enterJob(id, JOB, "josh");
    const { args } = calls("create_expense")[0];
    expect(args.description).toMatch(/^Line: Tile/);
    expect(args).not.toHaveProperty("line_item_id");
    const item = getNeedsItem(getReceipt(id)!.needsId!)!;
    expect(item.detail).toContain("Set the line in EZ Binder when you approve it");
    expect([item.status, item.locked]).toEqual(["open", false]);
    expect(finishNeedsYou(item.id, "josh")).toBe(true);
  });

  it.each([
    ["the line", { line_item_id: "oak-elec", line_item_name: "Electrical" }, "the line is Electrical, not Tile"],
    ["the amount", { amount: 8.4 }, "the amount is $8.40, not $84.00"],
    ["the job", { project_id: "job-pine", project_name: "Pinewood Sample" }, "it is on Pinewood Sample"],
    ["the date", { date: "2026-12-02" }, "the date is Dec 2, not Dec 1"],
  ])("a wrong read-back is flagged: %s", async (_n, wrong, says) => {
    const id = await one();
    books().wrong = wrong;
    expect(await enterJob(id, JOB, "josh")).toMatchObject({ said: expect.stringContaining(says) });
    expect(getReceipt(id)!.state).toBe("check");
    expect(getNeedsItem(getReceipt(id)!.needsId!)!.title).toMatch(/^Check in EZ Binder/);
    expect(getNeedsItem(getReceipt(id)!.needsId!)!.actions.flatMap((a) => (a.kind === "link" ? [a.href] : []))).toContain("/go/job/job-oak"); // CC19
  });

  it("a line that is not on the job, or none picked, is refused before anything is sent", async () => {
    const id = await one();
    for (const lineId of [null, "hn-roof", "made-up"]) await expect(enterJob(id, { projectId: "job-oak", lineId }, "josh")).rejects.toThrow("Pick the line item first.");
    expect(calls("create_expense")).toHaveLength(0);
  });
});

// ---- Check 4: suggestions improve, nothing without a confirm ------------------------------------------------------------

describe("check 4: suggestions learn from his choices", () => {
  it("a replay of 24 invented choices: the last third beats the first third, and code alone gets there", async () => {
    // Words that say nothing about the line, so only his own choices can teach it.
    const habits = [["Example Hardware", "WIDGET BRACKET", "oak-elec"], ["Sample Depot Two", "GADGET SLEEVE", "oak-plumb"], ["Placeholder Goods", "GIZMO PANEL", "oak-paint"]];
    const right: boolean[] = [];
    setRaw({ items: [{ id: "r1", line: null, why: "" }] });
    for (let i = 0; i < 24; i++) {
      const [supplier, item, lineId] = habits[i % 3];
      const id = await one({ supplier, items: [`${item}  ${10 + i}.00`], total: `${10 + i}.00` });
      right.push(getReceipt(id)!.lines[0].id === lineId);
      expect(books().expenses).toHaveLength(i); // finding it entered nothing
      await enterJob(id, { projectId: "job-oak", lineId }, "josh", now());
    }
    const score = (from: number) => right.slice(from, from + 8).filter(Boolean).length;
    expect(score(16)).toBe(8);
    expect(score(16)).toBeGreaterThan(score(0));
    expect(claudeCalls()).toBeLessThanOrEqual(3); // once each at the start, then never
    const [m] = firstSuggestions();
    expect(m).toEqual({ month: "2026-12", right: right.filter(Boolean).length, of: 24 });
  });

  it("nothing is entered or sent by a look, by time passing, or by Done and Skip", async () => {
    const id = await one();
    const item = getReceipt(id)!.needsId!;
    expect(getNeedsItem(item)!.locked).toBe(true);
    expect([finishNeedsYou(item, "josh"), skipNeedsYou(item, "josh")]).toEqual([false, false]);
    for (let i = 0; i < 3; i++) {
      later(DAY);
      await look();
    }
    expect([calls("create_expense").length, emails().length, getReceipt(id)!.state]).toEqual([0, 0, "open"]);
  });

  it("nobody but Josh files anything", async () => {
    const id = await one();
    for (const by of ["christine", "app", "claude", "duet", "shortcut"]) {
      await expect(enterJob(id, JOB, by)).rejects.toThrow("Only Josh");
      await expect(fileOverhead(id, {}, by)).rejects.toThrow("Only Josh");
      await expect(pickJob(id, "job-pine", by)).rejects.toThrow("Only Josh");
      await expect(fileAnyway(id, by)).rejects.toThrow("Only Josh");
      expect(() => filePersonal(id, by)).toThrow("Only Josh");
      expect(() => putBack(id, by)).toThrow("Only Josh");
    }
    const item = getReceipt(id)!.needsId!;
    expect(() => runNeedsAction(item, "receipt-personal", "christine")).toThrow("Only Josh can do that.");
    expect(listNeedsYou("josh", now(), "christine")[0].actions).toEqual([]);
    expect(getReceipt(id)!.state).toBe("open");
  });
});

// ---- Check 8, the receipts' part ------------------------------------------------------------------------------------------

// An invented number that passes the card check digit.
const WHOLE = "4000001234561111";
const SPACED = "4000 0012 3456 1111";
describe("check 8: numbers longer than four digits never get in", () => {
  it("not from an email, a file name, a dropped PDF, or in what is entered and sent", async () => {
    const logs = ["log", "error", "warn", "info"].map((k) => vi.spyOn(console, k as "log").mockImplementation(() => {}));
    receiptMail({ po: "Sample Oak Kitchen", tail: [`VISA ${SPACED}`, "ACCOUNT NUMBER: 123456789", `VISA ending in ${CARD}`] });
    receiptMail({ supplier: "Example Hardware", total: "7.00", tail: [`VISA ${WHOLE}`] });
    await look();
    const [a, b] = all();
    expect(a.cards.map((c) => c.last4)).toEqual([CARD]);
    await enterJob(a.id, JOB, "josh");
    await fileOverhead(b.id, {}, "josh");
    expect(await dropReceipt(`scan ${WHOLE}.pdf`, textPdf(paper({ supplier: "Placeholder Goods", total: "3.00", tail: [`VISA ${SPACED}`] })), now())).toContain("Added");
    const kept = loadFile(last().file!)!.toString("latin1");
    const sent = Buffer.from(emails()[0].split("\r\n\r\n").slice(1).join("").replace(/\s/g, ""), "base64").toString("latin1") + emails()[0];
    for (const place of [dump(), kept, sent, JSON.stringify(books().log), JSON.stringify(logs.map((l) => l.mock.calls))]) {
      expect(place.replace(/[ -]/g, "")).not.toContain(WHOLE);
      expect(place).not.toContain("123456789");
    }
    expect(dump()).toContain(CARD); // the control: the last four are kept
  });

  it("dropped twice is refused, and a quote is not added", async () => {
    const file = textPdf(paper({ supplier: "Placeholder Goods" }));
    await dropReceipt("a.pdf", file, now());
    await expect(dropReceipt("b.pdf", file, now())).rejects.toThrow("already here");
    await expect(dropReceipt("q.pdf", textPdf("QUOTE 5521\nSample Tile Supply\nTile  84.00\nTOTAL 84.00"), now())).rejects.toThrow("does not look like a receipt");
    await expect(dropReceipt("x.txt", Buffer.from("hello"), now())).rejects.toThrow("not a PDF or a photo");
    expect(all()).toHaveLength(1);
    expect(START.getTime()).toBeLessThanOrEqual(now().getTime());
  });

  it("typed-over values are checked and cut too", async () => {
    const { saveFixes } = await import("../../src/lib/receipts/enter");
    const id = await one();
    saveFixes(id, { supplier: `Shop ${WHOLE}`, total: "12.50", date: "2026-12-02" }, "josh");
    expect(getReceipt(id)).toMatchObject({ supplier: "Shop ••1111", cents: 1250, date: "2026-12-02" });
    expect(() => saveFixes(id, { date: "2026-02-30" }, "josh")).toThrow("real date");
    expect(() => saveFixes(id, { total: "lots" }, "josh")).toThrow("dollars and cents");
    updateReceipt(id, { date: "2027-01-30" });
    await expect(enterJob(id, JOB, "josh", now())).rejects.toThrow("has not come yet");
  });
});
