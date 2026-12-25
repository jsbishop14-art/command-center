import fs from "node:fs";
import path from "node:path";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

// CC16 checks 7, 8 and 9 (the parts under the screens): payments in two separate steps, overdue invoices,
// estimates with no answer, and who may press what. Every name and amount is invented.

const who = vi.hoisted(() => ({ user: null as null | { username: string; role: string } }));
vi.mock("../../src/lib/auth", () => ({ currentUser: () => who.user }));
vi.mock("next/cache", () => ({ revalidatePath: () => {} }));

import { auditAction } from "../../src/app/(app)/audit/actions";
import { paymentAction } from "../../src/app/(app)/money/actions";
import { needsYouAction } from "../../src/app/(app)/needs-you/actions";
import { dropReceipts, lookForReceipts, receiptAction } from "../../src/app/(app)/receipts/actions";
import { assistantAction } from "../../src/app/(app)/settings/assistant-actions";
import { GET as auditFile } from "../../src/app/api/audit/[month]/route";
import { GET as receiptPicture } from "../../src/app/api/receipts/[id]/route";
import { getDb } from "../../src/lib/db";
import { setSwitch } from "../../src/lib/assistant/features";
import { addAccount, listAccounts } from "../../src/lib/audit/store";
import { readTool, writeTool } from "../../src/lib/ezconnector/client";
import { books, saveBooks, type Books } from "../../src/lib/ezconnector/stub";
import { FORBIDDEN_ARGS, isAllowedTool, TOOLS } from "../../src/lib/ezconnector/tools";
import { stubMail } from "../../src/lib/mail/stub";
import { checkNow, draftReminder, estimateDays, followUpTick, listDue, overdueIn, resetFollowupsForTest, setEstimateDays, unansweredIn } from "../../src/lib/money/followups";
import { fillIn, listPayments, paymentOf, preparePayment, recordPayment, settleStuck, skipPayment, wasRecorded, type Payment } from "../../src/lib/money/payments";
import { runNeedsAction } from "../../src/lib/needs/actions";
import { finishNeedsYou, getNeedsItem, listNeedsYou, skipNeedsYou, type NeedsItem } from "../../src/lib/needs/store";
import { runCommands } from "../../src/lib/sweep/commands";
import { findItems } from "../../src/lib/sweep/items";
import { amountWasSaid } from "../../src/lib/sweep/plan";
import type { Finding } from "../../src/lib/sweep/claude";
import { calls, dump, JOBS, setUpReceipts } from "./receipts-kit";
import { CLIENT, command, DAY, HOUR, later, ME, MIN, moveTo, needs, now, readCommands, setAnswers, SUB, sweep, tearDown, text, toOthers, toSelf } from "./sweep-kit";

const MONEY = ["payments", "overdue_invoices", "estimate_followups"];
beforeEach(async () => {
  await setUpReceipts();
  resetFollowupsForTest();
  for (const f of MONEY) setSwitch(f, true);
});
afterEach(tearDown);

const set = (over: Partial<Books>) => saveBooks(Object.assign(books(), over));
const paid = (over: Partial<Finding["payments"][number]> = {}): Partial<Finding> => ({ asks: "says they paid", payments: [{ amount: 5000, method: "check", date: null, ...over }] });

// A client says they paid; the sweep finds it.
async function found(words = "I dropped off a check for $5,000 today", over: Partial<Finding["payments"][number]> = {}): Promise<{ p: Payment; item: NeedsItem }> {
  setAnswers({ [words]: paid(over) });
  text(CLIENT, words);
  await sweep();
  const i = findItems("kind = 'payment'").pop()!;
  return { p: paymentOf(i.id)!, item: getNeedsItem(i.needsId!)! };
}
const whole = { projectId: "job-oak", amount: "5,000.00", method: "check", paidOn: "" };
async function ready() {
  const f = await found();
  if (!f.p.projectId || f.p.projectId !== "job-oak") fillIn(f.p.id, whole, "josh", now());
  return f;
}
const press = (id: number, run: string, draft: string | null = null) => Promise.resolve().then(() => runNeedsAction(id, run, "josh", draft));
const runs = (id: number) => getNeedsItem(id)!.actions.flatMap((a) => (a.kind === "run" ? [a.run] : []));
const payment = (id: number) => (getDb().prepare("SELECT state, said FROM payments WHERE id = ?").get(id) as { state: string; said: string });

describe("a payment found in his messages", () => {
  it("becomes one item with the client, the amount and how, and nothing reaches EZ Binder", async () => {
    const { p, item } = await found();
    expect(p).toMatchObject({ client: "Sample Client", cents: 500000, method: "check", state: "found" });
    expect(item).toMatchObject({ title: "Sample Client says they paid $5,000.00", onlyJosh: true, locked: true, draft: null });
    expect(runs(item.id)).toEqual(["payment-prepare", "payment-skip"]);
    expect(calls("prepare_payment")).toEqual([]);
    await sweep();
    expect(findItems("kind = 'payment'").length).toBe(1);
  });

  it("an amount that is not in their words is left for him to fill in", async () => {
    const { p } = await found("I mailed you a check", { amount: 5000 });
    expect(p.cents).toBeNull();
    await expect(preparePayment(p.id, "josh", now())).rejects.toThrow(/Fill in .*the amount/);
    expect(calls("prepare_payment")).toEqual([]);
  });

  it.each([["$5,000", true], ["5000.00", true], ["5k", true], ["15,000", false], ["500", false], ["5000.50", false]])("reads %s as 5,000.00: %s", (words, yes) => {
    expect(amountWasSaid([{ text: `paid ${words} today`, mine: false }] as Parameters<typeof amountWasSaid>[0], 500000)).toBe(yes);
  });

  it("switched off, no item is made", async () => {
    setSwitch("payments", false);
    setAnswers({ "check for": paid() });
    text(CLIENT, "check for $5,000 today");
    await sweep();
    expect(findItems("kind = 'payment'")).toEqual([]);
  });

  it("what he fills in is checked", async () => {
    const { p } = await found();
    const bad: [Partial<typeof whole>, RegExp][] = [[{ projectId: "nope" }, /Pick the job/], [{ amount: "-5" }, /dollars and cents/], [{ amount: "lots" }, /dollars and cents/], [{ method: "barter" }, /how it was paid/], [{ paidOn: "2027-06-01" }, /has come/]];
    for (const [over, why] of bad) expect(() => fillIn(p.id, { ...whole, ...over }, "josh", now()), JSON.stringify(over)).toThrow(why);
  });
});

describe("two separate steps", () => {
  it("Prepare it shows what EZ Binder read back and records nothing; a later press records it with his words", async () => {
    const { p, item } = await ready();
    await press(item.id, "payment-prepare");
    expect(calls("prepare_payment").map((c) => c.args)).toEqual([{ project_id: "job-oak", amount: 5000, method: "check" }]);
    expect([calls("approve_prepared_payment").length, books().recorded.length]).toEqual([0, 0]);
    const shown = getNeedsItem(item.id)!;
    expect(shown.detail).toContain("Sample Oak Kitchen");
    expect(shown.detail).toContain("INV-1");
    expect(shown.detail).toContain("Nothing is recorded until you say so");
    expect(runs(item.id)).toEqual(["payment-record", "payment-skip"]);
    later(MIN);
    expect(await press(item.id, "payment-record", "Yes record it, check 1042")).toContain("Recorded in EZ Binder: $5,000.00 by check for Sample Oak Kitchen");
    expect(books().recorded.map((r) => r.person_said)).toEqual(["Yes record it, check 1042"]);
    expect(payment(p.id)).toEqual({ state: "recorded", said: "Yes record it, check 1042" });
    expect(getNeedsItem(item.id)).toMatchObject({ status: "finished", title: "Payment recorded: Sample Client, $5,000.00 by check" });
    await expect(press(item.id, "payment-record", "again")).rejects.toThrow("already closed");
    await expect(recordPayment(p.id, "again", "josh", now())).rejects.toThrow("already handled");
    expect(calls("approve_prepared_payment").length).toBe(1);
  });

  it("cannot be recorded before it is prepared, by any way in", async () => {
    const { p, item } = await ready();
    await expect(press(item.id, "payment-record", "yes")).rejects.toThrow("not on this item");
    await expect(recordPayment(p.id, "yes", "josh", now())).rejects.toThrow("Prepare it");
    expect(books().recorded).toEqual([]);
  });

  it("words said before it was prepared, at the same moment, or none at all, do not count", async () => {
    const { p } = await ready();
    const before = now();
    later(MIN);
    await preparePayment(p.id, "josh", now());
    await expect(recordPayment(p.id, "yes", "josh", before)).rejects.toThrow("before it was prepared");
    await expect(recordPayment(p.id, "yes", "josh", now())).rejects.toThrow("before it was prepared");
    later(MIN);
    await expect(recordPayment(p.id, "   ", "josh", now())).rejects.toThrow("own words");
    expect(calls("approve_prepared_payment")).toEqual([]);
  });

  it("two presses at once record it once", async () => {
    const { p } = await ready();
    await preparePayment(p.id, "josh", now());
    later(MIN);
    const r = await Promise.allSettled([recordPayment(p.id, "yes", "josh", now()), recordPayment(p.id, "yes", "josh", now())]);
    expect(r.map((x) => x.status).sort()).toEqual(["fulfilled", "rejected"]);
    expect(books().recorded.length).toBe(1);
  });

  it("Skip lets go of what was prepared", async () => {
    const { p, item } = await ready();
    await press(item.id, "payment-prepare");
    expect(books().prepared.length).toBe(1);
    expect(await press(item.id, "payment-skip")).toBe("Skipped. Nothing was recorded.");
    expect([books().prepared.length, books().recorded.length, calls("discard_prepared_payment").length]).toEqual([0, 0, 1]);
    expect([payment(p.id).state, getNeedsItem(item.id)!.status]).toEqual(["skipped", "skipped"]);
  });

  it("skipped before it was prepared, EZ Binder is never called", async () => {
    const { p } = await ready();
    await skipPayment(p.id, "josh", now());
    expect(["prepare_payment", "discard_prepared_payment", "approve_prepared_payment"].flatMap(calls)).toEqual([]);
  });

  it("the general Done and Skip cannot close it and leave something prepared behind", async () => {
    const { item } = await ready();
    await press(item.id, "payment-prepare");
    expect([finishNeedsYou(item.id, "josh"), skipNeedsYou(item.id, "josh")]).toEqual([false, false]);
    expect(getNeedsItem(item.id)!.status).toBe("open");
  });

  it("when EZ Binder says no, its reason is shown, for either step", async () => {
    const { p, item } = await ready();
    set({ refuse: { prepare_payment: "No open invoice on this job." } });
    await expect(press(item.id, "payment-prepare")).rejects.toThrow("No open invoice on this job.");
    expect(getNeedsItem(item.id)!.detail).toContain("nothing was recorded");
    expect(payment(p.id).state).toBe("found");
    set({ refuse: { approve_prepared_payment: "The invoice changed." } });
    await press(item.id, "payment-prepare");
    later(MIN);
    await expect(press(item.id, "payment-record", "yes")).rejects.toThrow("The invoice changed.");
    expect(getNeedsItem(item.id)!.detail).toContain("Not recorded.");
    expect([payment(p.id).state, books().recorded.length]).toEqual(["prepared", 0]);
  });

  it("no answer to the approval: he looks, and it is never sent twice by itself", async () => {
    const { p, item } = await ready();
    await press(item.id, "payment-prepare");
    later(MIN);
    set({ lose: ["approve_prepared_payment"] });
    await expect(press(item.id, "payment-record", "yes")).rejects.toThrow("Not certain");
    expect(runs(item.id)).toEqual(["payment-was", "payment-not"]);
    expect(getNeedsItem(item.id)!.actions.flatMap((a) => (a.kind === "link" ? [a.href] : []))).toContain("/go/job/job-oak"); // CC19: where he looks
    await expect(recordPayment(p.id, "yes", "josh", now())).rejects.toThrow();
    expect(calls("approve_prepared_payment").length).toBe(1);
    expect(wasRecorded(p.id, true, "josh")).toContain("Recorded in EZ Binder");
  });

  it("the timer leaves a payment alone while it is still being prepared or recorded", async () => {
    const { p } = await ready();
    const a = preparePayment(p.id, "josh", now());
    expect(payment(p.id).state).toBe("preparing");
    settleStuck();
    expect(payment(p.id).state).toBe("preparing");
    await a;
    later(MIN);
    const b = recordPayment(p.id, "yes", "josh", now());
    settleStuck();
    expect(await b).toContain("Recorded in EZ Binder");
  });

  it("stopped half way: a prepare starts over, a record is his to look up", async () => {
    const { p, item } = await ready();
    getDb().prepare("UPDATE payments SET state = 'preparing' WHERE id = ?").run(p.id);
    settleStuck();
    expect(payment(p.id).state).toBe("found");
    getDb().prepare("UPDATE payments SET state = 'recording' WHERE id = ?").run(p.id);
    settleStuck();
    expect(payment(p.id).state).toBe("recording");
    expect(runs(item.id)).toEqual(["payment-was", "payment-not"]);
    await press(item.id, "payment-not");
    expect(runs(item.id)).toEqual(["payment-prepare", "payment-skip"]);
  });
});

describe("approving by number", () => {
  const numberOf = () => findItems("kind = 'payment'").pop()!.number!;

  it("in his own thread: refused before Prepare it, recorded after, with his text quoted", async () => {
    const { p } = await ready();
    const n = numberOf();
    command(String(n));
    await readCommands();
    expect(toSelf().pop()).toContain("Press Prepare it in Command Center first");
    expect(books().recorded).toEqual([]);
    later(MIN);
    await preparePayment(p.id, "josh", now());
    command(String(n));
    await readCommands();
    expect(toSelf().pop()).toContain("Recorded in EZ Binder: $5,000.00");
    expect(books().recorded.map((r) => r.person_said)).toEqual([String(n)]);
    expect(toOthers()).toEqual([]);
  });

  it("a number texted before it was prepared does not record it, even when it is read later", async () => {
    const { p } = await ready();
    const at = now();
    later(MIN);
    await preparePayment(p.id, "josh", now());
    expect(await runCommands(String(numberOf()), at, now())).toContain("before it was prepared");
    expect(books().recorded).toEqual([]);
  });

  it("the same number from someone else does nothing", async () => {
    const { p } = await ready();
    await preparePayment(p.id, "josh", now());
    later(MIN);
    text(SUB, String(numberOf()), { at: Date.now() });
    text(ME, String(numberOf()), { at: Date.now() }); // received there, not written by him
    await readCommands();
    expect(books().recorded).toEqual([]);
  });

  it("skip lets it go; edit is refused", async () => {
    const { p } = await ready();
    await preparePayment(p.id, "josh", now());
    later(MIN);
    expect(await runCommands(`${numberOf()} edit: 6000`, now(), now())).toContain("changed in Command Center");
    expect(await runCommands(`${numberOf()} skip`, now(), now())).toBe(`Skipped ${numberOf()}.`);
    expect([books().prepared.length, books().recorded.length]).toEqual([0, 0]);
  });
});

describe("tools that can never be called", () => {
  it("no refund, award, send or delete tool is on the list, and each is refused before it leaves the app", async () => {
    expect(Object.keys(TOOLS).filter((t) => /refund|award|send|delete|void|remove|email|message/i.test(t))).toEqual([]);
    const names = ["refund_payment", "record_refund", "award_bid", "send_invoice", "send_estimate", "delete_expense", "record_payment", "approve_expense"];
    const n = books().log.length;
    for (const name of names) {
      expect(isAllowedTool(name), name).toBe(false);
      await expect(readTool(name as never, {}), name).rejects.toThrow();
      await expect(writeTool(name as never, {}, { kind: "item", itemId: 1, by: "josh" }), name).rejects.toThrow();
    }
    expect(books().log.length).toBe(n);
    expect(isAllowedTool("prepare_payment")).toBe(true); // the control
  });

  it("the repeat override and calendar invites are refused too", async () => {
    const approval = { kind: "item", itemId: 1, by: "josh" } as const;
    for (const arg of FORBIDDEN_ARGS) await expect(writeTool("prepare_payment", { project_id: "job-oak", amount: 1, method: "check", [arg]: true }, approval)).rejects.toThrow();
    expect(calls("prepare_payment")).toEqual([]);
  });

  it("only payments.ts names the payment tools", () => {
    const hits: string[] = [];
    const walk = (d: string) => fs.readdirSync(d, { withFileTypes: true }).forEach((e) => {
      const f = path.join(d, e.name);
      if (e.isDirectory()) walk(f);
      else if (/Tool(<[^>]*>)?\("(prepare_payment|approve_prepared_payment|discard_prepared_payment)"/.test(fs.readFileSync(f, "utf8"))) hits.push(e.name);
    });
    walk(path.resolve(__dirname, "../../src"));
    expect(hits).toEqual(["payments.ts"]);
  });
});

// ---- Overdue invoices and estimates -------------------------------------------------------------------------------------

const invoice = (client: string, invoice_number: string, due_date: string, balance_due: number, over = {}) => ({ client_name: client, invoice_number, due_date, balance_due, project_name: "Sample Oak Kitchen", ...over });
const estimate = (client: string, number: string, sent_at: string, over = {}) => ({ client_name: client, number, sent_at, total: 12000, status: "sent", ...over });

describe("overdue invoices", () => {
  beforeEach(() => set({
    receivables: [invoice("Sample Alder", "INV-9", "2026-11-20", 900), invoice("Sample Birch", "INV-3", "2026-10-15", 2500), invoice("Sample Alder", "INV-4", "2026-11-01", 100.5), invoice("Sample Cedar", "INV-8", "2026-12-20", 50), invoice("Sample Cedar", "INV-7", "2026-11-01", 0)],
    estimates: [],
  }));

  it("lists what is past due, oldest first, one item for each client", async () => {
    await followUpTick(now());
    expect(listDue("overdue_invoices").map((d) => d.what)).toEqual(["Invoice INV-3", "Invoice INV-4", "Invoice INV-9"]);
    const items = needs().filter((i) => i.source === "overdue_invoices");
    expect(items.map((i) => i.title)).toEqual(["Sample Birch is 48 days past due: $2,500.00", "Sample Alder is 31 days past due: $1,000.50"]);
  });

  it("one item a week for each client: closed, it stays away until Monday", async () => {
    await followUpTick(now());
    for (const i of needs().filter((x) => x.source === "overdue_invoices")) skipNeedsYou(i.id, "josh");
    const open = () => needs().filter((i) => i.source === "overdue_invoices").length;
    for (let d = 0; d < 4; d++) {
      later(DAY); // Thursday to Sunday
      await followUpTick(now());
      expect(open(), `day ${d + 1}`).toBe(0);
    }
    later(DAY);
    await followUpTick(now());
    expect(open()).toBe(2);
    later(7 * DAY); // still open: brought up to date, never doubled
    await followUpTick(now());
    expect(open()).toBe(2);
  });

  it("paid: the item closes by itself", async () => {
    await followUpTick(now());
    set({ receivables: [] });
    later(DAY);
    await followUpTick(now());
    expect(needs().filter((i) => i.source === "overdue_invoices")).toEqual([]);
  });

  it("EZ Binder is read once a day, not before alert hours, and tried again after a failure", async () => {
    moveTo(new Date("2026-12-03T05:00:00-05:00"));
    await followUpTick(now());
    expect(calls("list_open_receivables").length).toBe(0);
    moveTo(new Date("2026-12-03T10:00:00-05:00"));
    set({ refuse: { list_open_receivables: "Busy." } });
    await followUpTick(now());
    await followUpTick(now());
    expect(calls("list_open_receivables").length).toBe(1);
    set({ refuse: {} });
    later(31 * MIN);
    await followUpTick(now());
    later(HOUR);
    await followUpTick(now());
    expect(calls("list_open_receivables").length).toBe(2);
    expect(listDue("overdue_invoices").length).toBe(3);
  });

  it("Draft reply makes one Gmail draft and sends nothing", async () => {
    set({ receivables: [invoice("Sample Birch", "INV-3", "2026-10-15", 2500, { client_email: "birch@client.example" })] });
    await followUpTick(now());
    const [i] = needs().filter((x) => x.source === "overdue_invoices");
    expect(await press(i.id, "money-draft")).toBe("The draft is in Gmail. Nothing was sent.");
    expect([stubMail().drafts.length, stubMail().sent.length, toOthers().length]).toEqual([1, 0, 0]);
    expect(runs(i.id)).toEqual([]);
    expect(getNeedsItem(i.id)!.actions.flatMap((a) => (a.kind === "link" ? [a.href] : []))).toContain("/go/drafts/open"); // CC19
    await expect(press(i.id, "money-draft")).rejects.toThrow();
    expect(stubMail().drafts.length).toBe(1);
  });

  it("with no email address the words are on the item to copy", async () => {
    await followUpTick(now());
    const [i] = needs().filter((x) => x.source === "overdue_invoices");
    expect(await draftReminder(i.id, "josh")).toContain("no email address");
    expect(getNeedsItem(i.id)!.draft).toContain("Invoice INV-3, $2,500.00, due Oct 15");
    expect(getNeedsItem(i.id)!.actions.flatMap((a) => (a.kind === "link" ? [a.href] : [])).some((h) => h.startsWith("/go/"))).toBe(true); // CC19
    expect(stubMail().drafts).toEqual([]);
  });

  it("reads other shapes of the same answer", () => {
    expect(overdueIn([{ client: { name: "Sample Dogwood" }, days_past_due: 10, amount_due: "$1,200.00" }], "2026-12-02")).toMatchObject([{ client: "Sample Dogwood", cents: 120000, date: "2026-11-22", days: 10 }]);
    expect(overdueIn({ ok: true }, "2026-12-02")).toEqual([]);
  });
});

describe("estimates with no answer", () => {
  it("come up after 7 days, or the days he sets; answered ones never do", async () => {
    set({ receivables: [], estimates: [estimate("Sample Alder", "E-1", "2026-11-25"), estimate("Sample Birch", "E-2", "2026-11-26"), estimate("Sample Cedar", "E-3", "2026-11-01", { status: "approved" })] });
    await checkNow("estimate_followups", now());
    expect(listDue("estimate_followups").map((d) => d.what)).toEqual(["Estimate E-1"]);
    expect(needs().find((i) => i.source === "estimate_followups")!.title).toBe("No answer from Sample Alder for 7 days: Estimate E-1");
    setEstimateDays("6");
    await checkNow("estimate_followups", now());
    expect(listDue("estimate_followups").length).toBe(2);
    for (const bad of ["0", "-1", "soon", "", "1.5"]) expect(() => setEstimateDays(bad), bad).toThrow();
    expect(estimateDays()).toBe(6);
    expect(unansweredIn([estimate("Sample Alder", "E-4", "2026-11-01", { status: "Declined" })], "2026-12-02", 7)).toEqual([]);
  });

  it("switched off, nothing is read and nothing is listed", async () => {
    for (const f of MONEY) setSwitch(f, false);
    await followUpTick(now());
    expect([calls("list_estimates").length, calls("list_open_receivables").length, listDue("estimate_followups").length]).toEqual([0, 0, 0]);
  });
});

// ---- Who may do what -------------------------------------------------------------------------------------------------------

const form = (o: Record<string, string>) => {
  const f = new FormData();
  for (const [k, v] of Object.entries(o)) f.set(k, v);
  return f;
};
const JOSH = { username: "josh", role: "josh" };
const CHRISTINE = { username: "christine", role: "christine" };
const as = async <T,>(u: typeof who.user, f: () => Promise<T>): Promise<T> => {
  who.user = u;
  return f();
};
const ENTRY = ["enter", "enter-again", "overhead", "overhead-again", "personal", "back", "pick", "anyway", "look", "was-sent", "not-sent", "reopen"];
const AUDIT = ["statement", "balances", "remove-file", "none", "compare", "mark", "same", "undo", "fine", "reconcile", "reopen"];

describe("who may use it", () => {
  it.each([["christine", CHRISTINE], ["signed out", null]])("%s: cannot approve an entry, a payment or a statement", async (_n, u) => {
    const { p, item } = await ready();
    await preparePayment(p.id, "josh", now());
    const n = books().log.length;
    later(MIN);
    for (const what of ENTRY) expect((await as(u, () => receiptAction({}, form({ do: what, id: "1" })))).error, what).toMatch(/^(Only Josh|Sign in)/);
    for (const what of AUDIT) expect((await as(u, () => auditAction({}, form({ do: what, id: "1", month: "2026-11" })))).error, what).toMatch(/^(Only Josh|Sign in)/);
    expect((await as(u, () => paymentAction({}, form({ id: String(p.id) })))).error).toMatch(/^(Only Josh|Sign in)/);
    for (const run of ["payment-prepare", "payment-record", "payment-skip"]) expect((await as(u, () => needsYouAction({}, form({ id: String(item.id), do: `run:${run}`, draft: "yes" })))).error, run).toBeTruthy();
    for (const f of [{ do: "account-add", name: "X", kind: "bank" }, { do: "account-remove", id: "1" }, { do: "account-columns", id: "1" }]) expect((await as(u, () => assistantAction({}, form(f as unknown as Record<string, string>)))).error, f.do).toMatch(/^(Only Josh|Sign in)/);
    expect([books().log.length, books().recorded.length, listAccounts().length, payment(p.id).state]).toEqual([n, 0, 0, "prepared"]);
  });

  it("the code behind the buttons refuses anyone but Josh as well", async () => {
    const { p } = await ready();
    for (const by of ["christine", "claude", "duet", "shortcut", ""]) {
      expect(() => fillIn(p.id, whole, by), by).toThrow("Only Josh");
      await expect(preparePayment(p.id, by), by).rejects.toThrow("Only Josh");
      await expect(recordPayment(p.id, "yes", by, now()), by).rejects.toThrow("Only Josh");
      await expect(skipPayment(p.id, by), by).rejects.toThrow("Only Josh");
      expect(() => wasRecorded(p.id, true, by), by).toThrow("Only Josh");
    }
  });

  it("christine sees overdue clients with no buttons, a payment only once it is prepared, and may look for receipts", async () => {
    set({ receivables: [invoice("Sample Birch", "INV-3", "2026-10-15", 2500)] });
    await followUpTick(now());
    const hers = listNeedsYou("josh", now(), "christine").filter((i) => i.source === "overdue_invoices");
    expect(hers.map((i) => i.actions.map((a) => a.kind))).toEqual([["link"]]);
    expect((await as(CHRISTINE, () => needsYouAction({}, form({ id: String(hers[0].id), do: "run:money-draft" })))).error).toBe("Only Josh can do that.");
    const { p } = await ready();
    expect([listPayments("christine").length, listPayments("josh").length]).toEqual([0, 1]);
    await preparePayment(p.id, "josh", now());
    expect(listPayments("christine").length).toBe(1);
    expect((await as(CHRISTINE, () => lookForReceipts())).error).toBeUndefined();
    expect((await as(null, () => lookForReceipts())).error).toBe("Sign in first.");
    expect((await as(null, () => dropReceipts({}, form({})))).error).toBe("Sign in first.");
  });

  it("josh: accounts and days are set from Settings, and only four digits are taken", async () => {
    const bad = await as(JOSH, () => assistantAction({}, form({ do: "account-add", name: "Sample Bank", kind: "bank", last4: "000123456789" })));
    expect(bad.error).toContain("last 4 digits");
    for (const cards of ["Office 4000 0012 3456 2222", "Office 4000-0012-3456-2222", "Office 4000001234562222"]) expect((await as(JOSH, () => assistantAction({}, form({ do: "account-add", name: "Sample Card", kind: "card", last4: "", cards })))).error, cards).toContain("only its last 4 digits");
    expect(listAccounts()).toEqual([]);
    expect((await as(JOSH, () => assistantAction({}, form({ do: "account-add", name: "Sample Card", kind: "card", last4: "5555", cards: "Truck 1111\nOffice 2222" })))).ok).toBe("Added");
    expect(listAccounts().map((a) => a.last4)).toEqual(["5555", "1111", "2222"]);
    expect((await as(JOSH, () => assistantAction({}, form({ do: "estimate-days", days: "10" })))).ok).toBe("Saved");
    expect(estimateDays()).toBe(10);
    expect(dump()).not.toContain("000123456789");
  });

  it("the two downloads need a login; no token opens them", async () => {
    addAccount({ name: "Sample Bank", kind: "bank", last4: "3333", cards: "" });
    for (const headers of [{}, { authorization: "Bearer claude" }, { authorization: "Bearer duet" }, { authorization: "Bearer shortcut" }]) {
      const req = new Request("http://127.0.0.1:3190/x", { headers: headers as Record<string, string> });
      who.user = null;
      expect((await auditFile(req, { params: { month: "2026-11" } })).status).toBe(401);
      expect((await receiptPicture(req, { params: { id: "1" } })).status).toBe(401);
    }
    who.user = CHRISTINE;
    expect((await receiptPicture(new Request("http://127.0.0.1:3190/x"), { params: { id: "999" } })).status).toBe(404);
  });
});

it("the jobs these tests use are the invented ones", () => {
  expect(JOBS.map((j) => j.name).join()).toMatch(/Sample|Test/);
});
