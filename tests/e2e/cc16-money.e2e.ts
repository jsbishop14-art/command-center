import fs from "node:fs";
import path from "node:path";
import { test, expect, type Page } from "@playwright/test";
import { signIn } from "./util";
import { getDb } from "../../src/lib/db";
import { writeBundle, type Target } from "../../src/lib/feeds/google";
import { todayEastern } from "../../src/lib/kanban/time";
import { textPdf } from "../../src/lib/receipts/pdf";
import { MessagesDb } from "../fixtures/messages-db";

// CC16 check 9: as Josh the receipts, the statement audit and the payments are reached from the menu and
// used; as Christine she sees them and has no button that enters, forwards, approves or records. Gmail,
// Messages, EZ Binder and Claude's answers are invented files.

test.describe.configure({ mode: "serial", timeout: 180_000 });

const DIR = path.resolve(".e2e/messages");
const GOOGLE = path.resolve(".e2e/google.json");
const SWEEP = path.resolve(".e2e/sweep.json");
const EZB = path.resolve(".e2e/ezb.json");
const KANBAN = path.resolve(process.env.CC_KANBAN_DIR || ".e2e/kanban");
const KEEP = path.resolve(".e2e/kanban-before-cc16");
const CLIENT = "+15615550111"; // Sample Client in the EZ Binder stand-in

const today = todayEastern(new Date());
const lastMonth = (() => {
  const d = new Date(`${today.slice(0, 7)}-01T12:00:00Z`);
  d.setUTCDate(0);
  return d.toISOString().slice(0, 7);
})();
const MONTH = new Date(`${lastMonth}-15T12:00:00Z`).toLocaleDateString("en-US", { month: "long", year: "numeric", timeZone: "UTC" });
const us = (d: string) => `${d.slice(5, 7)}/${d.slice(8, 10)}/${d.slice(0, 4)}`;

type Fields = Record<string, unknown>;
type Books = { expenses: Fields[]; prepared: Fields[]; recorded: Fields[]; log: { name: string; args: Fields }[] };
const ezb = () => JSON.parse(fs.readFileSync(EZB, "utf8")) as Books;
const called = (name: string) => ezb().log.filter((c) => c.name === name);
const google = () => ({ sent: [], drafts: [], messages: [], ...(fs.existsSync(GOOGLE) ? JSON.parse(fs.readFileSync(GOOGLE, "utf8")) : {}) }) as { sent: string[]; drafts: object[]; messages: object[] };
const paper = (supplier: string, total: string, extra: string[], card = "1111") => [supplier, `Date: ${us(today)}`, ...extra, `TOTAL   $${total}`, `VISA ending in ${card}`, "Thank you for your purchase"].join("\n");
let mails = 0;
const mail = (supplier: string, body: string) => {
  const g = google();
  g.messages.push({ id: `r${++mails}`, threadId: `t-r${mails}`, at: Date.now() - 60_000 + mails * 1000, from: `${supplier} <no-reply@store.example>`, to: "josh@work.example", subject: "Your receipt", body });
  fs.writeFileSync(GOOGLE, JSON.stringify(g));
};

let m: MessagesDb;
let saved: { table: string; rows: Fields[] }[];
// Everything these tests change is put back for the suites that follow.
function snapshot() {
  const names = getDb().prepare("SELECT name FROM sqlite_master WHERE type = 'table' AND name NOT LIKE 'sqlite_%'").all() as { name: string }[];
  saved = names.map((t) => ({ table: t.name, rows: getDb().prepare(`SELECT * FROM "${t.name}"`).all() as Fields[] }));
  fs.rmSync(KEEP, { recursive: true, force: true });
  fs.cpSync(KANBAN, KEEP, { recursive: true, preserveTimestamps: true });
}
function restore() {
  const db = getDb();
  db.pragma("foreign_keys = OFF");
  db.transaction(() => {
    for (const { table, rows } of saved) {
      db.prepare(`DELETE FROM "${table}"`).run();
      for (const r of rows) db.prepare(`INSERT INTO "${table}" (${Object.keys(r).map((k) => `"${k}"`).join(", ")}) VALUES (${Object.keys(r).map(() => "?").join(", ")})`).run(...Object.values(r));
    }
  })();
  db.pragma("foreign_keys = ON");
  fs.rmSync(KANBAN, { recursive: true, force: true, maxRetries: 20, retryDelay: 100 }); // the app may be writing a card
  fs.cpSync(KEEP, KANBAN, { recursive: true, preserveTimestamps: true });
  fs.rmSync(KEEP, { recursive: true, force: true });
  for (const f of [GOOGLE, SWEEP, EZB]) fs.rmSync(f, { force: true });
}

const nav = (page: Page) => page.getByRole("navigation", { name: "Main" });
async function open(page: Page, name: string, url: string) {
  await nav(page).getByRole("link", { name }).click();
  await page.waitForURL(url);
}
const openSettings = async (page: Page) => {
  await open(page, "Settings", "**/settings**");
  await expect(page.getByTestId("money-settings")).toBeVisible();
};
const openReceipts = (page: Page) => open(page, "Receipts", "**/receipts**");
const openAudit = (page: Page) => open(page, "Statement audit", "**/audit**");
const openMoney = (page: Page) => open(page, "Money", "**/money**");
const openNeeds = (page: Page) => open(page, "Needs you", "**/needs-you");
async function flip(page: Page, key: string, to: "On" | "Off") {
  await page.getByTestId(`switch-${key}`).click();
  await expect(page.getByTestId(`state-${key}`)).toHaveText(to);
}
const needsRow = (page: Page, words: string) => page.getByTestId("needs-open").locator("form").filter({ hasText: words });
const receipt = (page: Page, words: string) => page.getByTestId("receipts-open").locator(".receipt").filter({ hasText: words });
const doneReceipt = (page: Page, words: string) => page.getByTestId("receipts-done").locator(".receipt").filter({ hasText: words });
const accountId = (name: string) => (getDb().prepare("SELECT id FROM audit_accounts WHERE name = ? AND removed_at IS NULL").get(name) as { id: number }).id;
async function untilShown(page: Page, check: () => Promise<void>) {
  await expect(async () => {
    await page.reload();
    await check();
  }).toPass({ timeout: 100_000, intervals: [2000] });
}

test.beforeAll(() => {
  process.env.CC_DB_PATH = path.resolve(process.env.CC_DB_PATH || ".e2e/cc.db");
  process.env.CC_SECRET_KEY ||= "0000000000000000000000000000000000000000000000000000000000000000"; // as in playwright.config.ts
  snapshot();
  const all = ["gmail.readonly", "gmail.compose", "gmail.send"].map((s) => `https://www.googleapis.com/auth/${s}`).join(" ");
  const target: Target = { kind: "gmail" };
  writeBundle(target, { accessToken: "stub", refreshToken: "stub", expiry: "2099-01-01T00:00:00Z", scope: all, account: "josh@work.example" }, "test");
  // Without this the audit would start with this month, and open on the next 1st.
  getDb().prepare("INSERT INTO app_settings (key, value) VALUES ('audit_since', ?) ON CONFLICT(key) DO UPDATE SET value = excluded.value").run(lastMonth);
  fs.rmSync(DIR, { recursive: true, force: true });
  m = new MessagesDb(path.join(DIR, "chat.db"));
  fs.writeFileSync(SWEEP, JSON.stringify({ "check for $5,000": { asks: "says they paid", payments: [{ amount: 5000, method: "check", date: null }] } }));
  const line = (id: string, name: string) => ({ id, name, kind: "line" });
  const daysAgo = (n: number) => todayEastern(new Date(Date.parse(`${today}T12:00:00-05:00`) - n * 86_400_000));
  fs.writeFileSync(EZB, JSON.stringify({
    projects: [
      { id: "job-oak", name: "Sample Oak Kitchen", project_number: "S-101", status: "active", client: "Sample Alder", address: "14 Sample Oak St", line_items: [line("oak-tile", "Tile"), line("oak-paint", "Painting"), line("oak-elec", "Electrical"), line("oak-roof", "Roofing")] },
      { id: "job-pine", name: "Pinewood Sample", project_number: "S-104", status: "active", client: "Sample Cedar", address: "77 Placeholder Ln", line_items: [line("pine-all", "Everything")] },
    ],
    lineField: true,
    expenses: [
      { id: "e-match", date: `${lastMonth}-10`, supplier: "Sample Tile Supply", amount: 84, project_id: "job-oak", project_name: "Sample Oak Kitchen", state: "approved" },
      { id: "e-extra", date: `${lastMonth}-12`, supplier: "Sample Paint Co", amount: 55, project_id: "job-oak", project_name: "Sample Oak Kitchen", state: "approved" },
    ],
    receivables: [{ client_name: "Sample Birch", client_email: "birch@client.example", invoice_number: "INV-3", due_date: daysAgo(40), balance_due: 2500, project_name: "Pinewood Sample" }],
    estimates: [{ client_name: "Sample Cedar", number: "E-7", sent_at: daysAgo(9), total: 1200, status: "sent" }],
    prepared: [], recorded: [], refuse: {}, lose: [], wrong: null, log: [],
  }));
  mail("Sample Tile Supply", paper("Sample Tile Supply", "126.40", ["PO: Sampel Oak Kitchn", "PORCELAIN TILE 12X24   126.40"]));
  mail("Sample Cloud Office", paper("Sample Cloud Office", "20.00", ["MONTHLY PLAN   20.00"]));
  mail("Sample Toy Shop", paper("Sample Toy Shop", "15.00", ["WOOD TRAIN   15.00"]));
  mail("Sample Grocery", paper("Sample Grocery", "31.00", ["APPLES   31.00"], "9999"));
});
test.afterAll(() => {
  m.close();
  restore();
});

test("josh: cards, accounts and switches are set from Settings, and nothing is in the menu before", async ({ page }) => {
  await signIn(page, "josh");
  for (const name of ["Receipts", "Statement audit"]) await expect(nav(page).getByRole("link", { name })).toHaveCount(0);
  await openSettings(page);
  await page.getByTestId("alert-start").fill("00:00");
  await page.getByTestId("alert-end").fill("23:59");
  await page.getByTestId("alerts-save").click();
  await expect(page.getByRole("status").filter({ hasText: "Saved" }).first()).toBeVisible();
  await flip(page, "ez_connector", "On");
  await page.getByTestId("ez-connect").click();
  await expect(page.getByTestId("ez-state")).toHaveText("Connected");
  await expect(page.getByTestId("setup-receipts")).toContainText("Enter your business card endings below");
  await expect(page.getByTestId("setup-statement_audit")).toContainText("Add your bank and card accounts below");

  await page.getByTestId("people-cardEndings").fill("1111\n2222");
  await page.getByTestId("people-save").click();
  await page.getByTestId("mail-work").fill("josh@work.example");
  await page.getByTestId("mail-receipt").fill("receipts@books.example");
  await page.getByTestId("mail-save").click();
  await expect(page.getByTestId("sweep-settings").getByText("Saved", { exact: true })).toBeVisible();

  const add = page.getByTestId("account-add-form");
  await page.getByTestId("account-name").fill("Sample Bank");
  await page.getByTestId("account-last4").fill("3333");
  await page.getByTestId("account-add").click();
  await expect(add.getByRole("status")).toHaveText("Added");
  await expect(page.getByTestId(`account-${accountId("Sample Bank")}`)).toContainText("Bank account");
  await page.getByTestId("account-name").fill("Sample Card");
  await page.getByTestId("account-kind").selectOption("card");
  await page.getByTestId("account-last4").fill("5555");
  await page.getByTestId("account-cards").fill("Truck 1111\nOffice 4000 0012 3456 2222");
  await page.getByTestId("account-add").click();
  await expect(add.getByRole("alert")).toContainText("only its last 4 digits");
  await page.getByTestId("account-cards").fill("Truck 1111\nOffice 2222");
  await page.getByTestId("account-add").click();
  await expect(page.getByText("Credit card: Truck (1111), Office (2222)")).toBeVisible();
  await page.getByTestId("estimate-days").fill("5");
  await page.getByTestId("estimate-days-save").click();
  await expect(page.getByTestId("money-settings").getByText("Saved", { exact: true })).toBeVisible();

  for (const k of ["needs_you", "texts", "sweep_schedule", "text_email_sweep", "receipts", "statement_audit", "payments", "overdue_invoices", "estimate_followups"]) await flip(page, k, "On");
  await expect(page.getByTestId("setup-receipts")).toHaveText("Ready");
  await expect(nav(page).getByRole("link", { name: "Receipts" })).toBeVisible();
  await expect(nav(page).getByRole("link", { name: "Statement audit" })).toBeVisible();
});

test("josh: a job receipt becomes one expense and no email, overhead one email and no expense", async ({ page }) => {
  await signIn(page, "josh");
  await openReceipts(page);
  await page.getByTestId("receipts-look").click();
  await expect(receipt(page, "Sample Tile Supply")).toBeVisible({ timeout: 60_000 });
  await expect(page.getByTestId("receipts-aside")).toContainText("Sample Grocery");
  const before = ezb().expenses.length;

  const tile = receipt(page, "Sample Tile Supply");
  await expect(tile).toContainText("Line item on Sample Oak Kitchen");
  await expect(tile.getByTestId("receipt-line-0")).toContainText("Tile");
  await expect(tile.getByTestId("receipt-line-0").locator("input")).toBeChecked();
  expect(called("create_expense")).toEqual([]); // nothing is entered without him
  await tile.getByTestId("receipt-enter").click();
  await expect(doneReceipt(page, "Sample Tile Supply")).toContainText("In EZ Binder: Sample Oak Kitchen, Tile", { timeout: 30_000 });
  expect(ezb().expenses.length).toBe(before + 1);
  expect(ezb().expenses.at(-1)).toMatchObject({ amount: 126.4, line_item_id: "oak-tile", has_receipt: true, state: "pending_review" });
  expect(google().sent).toEqual([]);

  // No PO: Needs you asks Job, Overhead or Personal.
  await openNeeds(page);
  const cloud = needsRow(page, "Sample Cloud Office");
  await expect(cloud.getByTestId("needs-finish")).toHaveCount(0);
  await cloud.getByTestId("needs-run-receipt-overhead").click();
  await expect(cloud).toHaveCount(0, { timeout: 30_000 });
  expect(google().sent.length).toBe(1);
  expect(google().sent[0]).toMatch(/^To: receipts@books\.example\r\n/);
  expect(ezb().expenses.length).toBe(before + 1);
  await needsRow(page, "Sample Toy Shop").getByTestId("needs-run-receipt-personal").click();
  await expect(needsRow(page, "Sample Toy Shop")).toHaveCount(0);
  expect([google().sent.length, ezb().expenses.length]).toEqual([1, before + 1]);
});

test("josh: a dropped receipt that looks already entered needs a second yes", async ({ page }) => {
  await signIn(page, "josh");
  await openReceipts(page);
  const again = textPdf(paper("Sample Tile Supply", "126.40", ["PORCELAIN TILE 12X24   126.40", "Copy"]));
  await page.getByTestId("receipts-file").setInputFiles({ name: "receipt.pdf", mimeType: "application/pdf", buffer: again });
  await page.getByTestId("receipts-add").click();
  const r = receipt(page, "Sample Tile Supply");
  await expect(r).toBeVisible({ timeout: 60_000 });
  await r.getByTestId("receipt-job").selectOption({ label: "Sample Oak Kitchen" });
  await r.getByTestId("receipt-pick").click();
  await expect(r).toContainText("Line item on Sample Oak Kitchen", { timeout: 30_000 });
  const n = called("create_expense").length;
  await r.getByTestId("receipt-enter").click();
  await expect(r.getByRole("alert")).toContainText("Looks already entered", { timeout: 30_000 });
  expect(called("create_expense").length).toBe(n);
  await r.getByTestId("receipt-back").click();
  await expect(r).toHaveCount(0);
});

test("josh: a payment found in a text is prepared, read back and only then recorded", async ({ page }) => {
  m.say(m.chat(CLIENT), { text: "Dropped off a check for $5,000 this morning", at: Date.now() - 60_000 });
  await signIn(page, "josh");
  // The first run would put it on the review list; these are the days after it.
  getDb().prepare("INSERT INTO app_settings (key, value) VALUES ('sweep_first_done_at', ?) ON CONFLICT(key) DO UPDATE SET value = excluded.value").run(new Date(Date.now() - 86_400_000).toISOString());
  await open(page, "Texts", "**/texts");
  await untilShown(page, async () => {
    await expect(page.getByTestId("texts-all")).toContainText("$5,000", { timeout: 1000 });
  });
  await openSettings(page);
  await page.getByTestId("sweep-now").click();
  await expect(page.getByTestId("sweep-last")).toContainText("1 item found", { timeout: 60_000 });

  await openMoney(page);
  const p = page.getByTestId("payments").locator(".receipt").filter({ hasText: "$5,000.00" });
  await expect(p).toContainText("Not prepared yet");
  await p.getByTestId("payment-job").selectOption({ label: "Sample Oak Kitchen" });
  await p.getByTestId("payment-method").selectOption("check");
  await p.getByTestId("payment-save").click();
  await expect(p.getByRole("status")).toContainText("Press Prepare it next");
  expect(called("prepare_payment")).toEqual([]);
  await p.getByRole("link", { name: "Open in Needs you" }).click();
  await page.waitForURL("**/needs-you");
  const item = needsRow(page, "says they paid $5,000.00");
  await expect(item.getByTestId("needs-run-payment-record")).toHaveCount(0);
  await item.getByTestId("needs-run-payment-prepare").click();
  const ready = needsRow(page, "Record this payment?");
  await expect(ready).toContainText("EZ Binder read back", { timeout: 30_000 });
  await expect(ready).toContainText("INV-1");
  expect([ezb().prepared.length, ezb().recorded.length, called("approve_prepared_payment").length]).toEqual([1, 0, 0]);
  await ready.getByTestId("needs-draft").fill("Yes, record the $5,000 check");
  await ready.getByTestId("needs-run-payment-record").click();
  await expect(ready).toHaveCount(0, { timeout: 30_000 });
  expect(ezb().recorded.map((r) => r.person_said)).toEqual(["Yes, record the $5,000 check"]);
  await openMoney(page);
  await expect(page.getByTestId("payments")).toContainText("Recorded in EZ Binder");
});

test("josh: overdue invoices and estimates come up, with a Gmail draft", async ({ page }) => {
  await signIn(page, "josh");
  await openMoney(page);
  await untilShown(page, async () => {
    await expect(page.getByTestId("overdue_invoices")).toContainText("Sample Birch: Invoice INV-3, $2,500.00", { timeout: 1000 });
    await expect(page.getByTestId("estimate_followups")).toContainText("Sample Cedar: Estimate E-7", { timeout: 1000 });
  });
  await openNeeds(page);
  const late = needsRow(page, "Sample Birch is 40 days past due");
  await late.getByTestId("needs-run-money-draft").click();
  await expect(late).toContainText("a draft is in Gmail", { timeout: 30_000 });
  expect([google().drafts.length, google().sent.length]).toEqual([1, 1]); // the one sent is the overhead receipt
});

test("josh: the statement audit is pinned everywhere and clears only when every account is reconciled", async ({ page }) => {
  await signIn(page, "josh");
  await untilShown(page, async () => {
    await expect(page.locator(".needs-row").filter({ hasText: `Reconcile ${MONTH}` })).toBeVisible({ timeout: 1000 });
  });
  await open(page, "Touch screen", "**/touch**");
  await expect(page.locator("body")).toContainText(`Reconcile ${MONTH}`);
  await page.goBack();
  await openNeeds(page);
  const pinned = needsRow(page, `Reconcile ${MONTH}`);
  await expect(pinned).toContainText("Pinned");
  for (const id of ["needs-snooze", "needs-finish", "needs-skip"]) await expect(pinned.getByTestId(id)).toHaveCount(0);

  await openAudit(page);
  await expect(page.getByText("It has no connection to your accounting software")).toBeVisible();
  const [bank, card, truck, office] = ["Sample Bank", "Sample Card", "Truck", "Office"].map(accountId);
  await page.getByTestId(`statement-none-${bank}`).click();
  await page.getByTestId(`reconcile-${bank}`).click();
  await expect(page.getByTestId(`reopen-${bank}`)).toBeVisible();

  const csv = ["Date,Description,Card,Amount", `${us(`${lastMonth}-10`)},SAMPLE TILE SUPPLY #12,4000001234561111,84.00`, `${us(`${lastMonth}-15`)},SAMPLE CLOUD OFFICE,4000001234562222,20.00`].join("\n");
  await page.getByTestId(`statement-file-${card}`).setInputFiles({ name: "statement.csv", mimeType: "text/csv", buffer: Buffer.from(csv) });
  await page.getByTestId(`statement-add-${card}`).click();
  await expect(page.getByTestId("audit-columns")).toBeVisible();
  await expect(page.getByTestId("audit-columns")).not.toContainText("400000123456"); // only four digits, even here
  await page.getByTestId(`statement-add-${card}`).click();
  await expect(page.getByText("The file does not say the opening and closing balance")).toBeVisible({ timeout: 30_000 });
  await expect(page.locator("body")).not.toContainText("400000123456");
  await page.locator('[data-testid^="opening-"]').fill("0.00");
  await page.locator('[data-testid^="closing-"]').fill("99.00");
  await page.locator('[data-testid^="balances-"]').click();
  await expect(page.getByText("closing $99.00. They are $5.00 apart")).toBeVisible();
  await expect(page.getByTestId(`reconcile-${truck}`)).toHaveCount(0);
  await page.locator('[data-testid^="closing-"]').fill("104.00");
  await page.locator('[data-testid^="balances-"]').click();
  await expect(page.getByText("It adds up.")).toBeVisible();

  await page.getByTestId(`reconcile-${truck}`).click(); // its one charge matched the expense in EZ Binder
  await expect(page.getByTestId(`reopen-${truck}`)).toBeVisible();
  const charge = page.getByTestId(`account-${office}`).last();
  await expect(page.getByTestId(`why-${office}`)).toContainText("1 to decide");
  await charge.locator('[data-testid^="row-mark-"]').selectOption("overhead");
  await charge.locator('[data-testid^="row-note-"]').fill("Office software");
  await charge.locator('[data-testid^="row-save-"]').click();
  await expect(page.getByTestId(`why-${office}`)).toContainText("Decide the 1 EZ Binder expense with no charge first");
  await expect(page.getByTestId("audit-extras")).toContainText("Sample Paint Co");
  await page.getByTestId("fine-e-extra").click();
  await page.getByTestId(`reconcile-${office}`).click();
  await expect(page.getByTestId("audit-done")).toBeVisible();
  await expect(page.getByTestId("audit-summary")).toContainText("Truck1$84.00");
  const [file] = await Promise.all([page.waitForEvent("download"), page.getByTestId("audit-download").click()]);
  expect(file.suggestedFilename()).toBe(`statement_audit_${lastMonth.replace("-", "_")}.csv`);
  expect(fs.readFileSync((await file.path())!, "utf8")).not.toContain("400000123456");

  await openNeeds(page);
  await expect(needsRow(page, `Reconcile ${MONTH}`)).toHaveCount(0);
  await openAudit(page);
  await page.getByTestId(`reopen-${office}`).click(); // left open for the next test
  await expect(page.getByTestId(`reconcile-${office}`)).toBeVisible();
});

test("on a phone none of the money screens scroll sideways", async ({ page }) => {
  await page.setViewportSize({ width: 390, height: 844 });
  await signIn(page, "josh");
  for (const go of [openReceipts, openAudit, openMoney, openSettings]) {
    await go(page);
    expect(await page.evaluate(() => document.documentElement.scrollWidth - document.documentElement.clientWidth)).toBeLessThanOrEqual(1);
  }
});

test("christine: sees receipts, the audit and payments, with nothing to approve", async ({ page }) => {
  mail("Sample Hardware", paper("Sample Hardware", "42.00", ["PO: Pinewood Sample", "WOOD SCREWS   42.00"]));
  await signIn(page, "christine");
  await openReceipts(page);
  await page.getByTestId("receipts-look").click(); // looking files nothing, so both may
  const r = receipt(page, "Sample Hardware");
  await expect(r).toContainText("Waiting for Josh", { timeout: 60_000 });
  for (const id of ["receipt-enter", "receipt-overhead", "receipt-personal", "receipt-back", "receipt-pick"]) await expect(page.getByTestId(id)).toHaveCount(0);
  await expect(page.getByTestId("receipts-done")).toContainText("In EZ Binder: Sample Oak Kitchen, Tile");

  await openAudit(page);
  await expect(page.getByTestId(`account-${accountId("Sample Card")}`)).toContainText("Office");
  await expect(page.getByTestId("audit-download")).toBeVisible();
  for (const p of ["reconcile-", "reopen-", "statement-add-", "statement-none-", "row-save-", "row-undo-", "remove-file-", "fine-", "balances-", "audit-compare"]) await expect(page.locator(`[data-testid^="${p}"]`), p).toHaveCount(0);

  await openMoney(page);
  await expect(page.getByTestId("payments")).toContainText("Recorded in EZ Binder");
  await expect(page.getByTestId("payment-save")).toHaveCount(0);
  await expect(page.getByTestId("overdue_invoices")).toContainText("Sample Birch");

  await page.getByRole("group", { name: "Board" }).getByRole("button", { name: "Josh" }).click();
  await openNeeds(page);
  await expect(needsRow(page, `Reconcile ${MONTH}`)).toBeVisible();
  await expect(needsRow(page, "No answer from Sample Cedar")).toBeVisible();
  for (const p of ["needs-run-receipt", "needs-run-payment", "needs-run-money"]) await expect(page.locator(`[data-testid^="${p}"]`), p).toHaveCount(0);
  await expect(page.locator("body")).not.toContainText("Dropped off a check");

  await openSettings(page);
  await page.getByTestId("account-remove").first().click();
  await expect(page.getByText("Only Josh can change this.")).toBeVisible();
  expect(called("create_expense").length).toBe(1);
  await page.getByRole("group", { name: "Board" }).getByRole("button", { name: "Christine" }).click();
});

test("signed out, the screens and downloads lead nowhere; switched off, they leave the menu", async ({ page, request }) => {
  for (const url of ["/receipts", "/audit", "/money"]) expect((await request.get(url, { maxRedirects: 0 })).headers().location, url).toMatch(/\/signin$/);
  const { claude, duet, shortcut } = JSON.parse(fs.readFileSync(path.resolve(".e2e/tokens.json"), "utf8")) as Record<string, string>;
  for (const token of ["", claude, duet, shortcut]) {
    for (const url of [`/api/audit/${lastMonth}`, "/api/receipts/1"]) expect((await request.get(url, { headers: token ? { authorization: `Bearer ${token}` } : {} })).status(), url).toBe(401);
  }
  await signIn(page, "josh");
  await openSettings(page);
  await flip(page, "receipts", "Off");
  await flip(page, "statement_audit", "Off");
  for (const name of ["Receipts", "Statement audit"]) await expect(nav(page).getByRole("link", { name })).toHaveCount(0);
  for (const url of ["/receipts", "/audit"]) {
    await page.goto(url);
    await expect(page).toHaveURL(/\/home$/);
  }
});
