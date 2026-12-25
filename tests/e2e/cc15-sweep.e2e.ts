import fs from "node:fs";
import path from "node:path";
import { test, expect, type Page } from "@playwright/test";
import { signIn } from "./util";
import { getDb } from "../../src/lib/db";
import { writeBundle, type Target } from "../../src/lib/feeds/google";
import { nowEastern } from "../../src/lib/kanban/time";
import { MessagesDb } from "../fixtures/messages-db";

// CC15 check 9: as Josh every button of the sweep is reached from the menu and used; as Christine his
// message items are not shown. Messages, Gmail, the calendars and Claude's answers are invented files.

test.describe.configure({ mode: "serial", timeout: 150_000 });

const DIR = path.resolve(".e2e/messages");
const GOOGLE = path.resolve(".e2e/google.json");
const SWEEP = path.resolve(".e2e/sweep.json");
const KANBAN = path.resolve(process.env.CC_KANBAN_DIR || ".e2e/kanban");
const HOUR = 3_600_000;
const ago = (hours: number) => Date.now() - hours * HOUR;
const CLIENT = "+15615550111"; // Sample Client in the EZ Binder stand-in
const TILE = "+15615550113"; // Sample Tile Co
const NEW = "+15615550190";
const JUNK = "+15615550191";
const JUNK2 = "+15615550192";
const ME = "+15615550100";

type Google = { sent: string[]; drafts: { threadId: string }[]; events: Record<string, { summary: string }[]>; messages: object[] };
const google = () => ({ sent: [], drafts: [], events: {}, messages: [], ...(fs.existsSync(GOOGLE) ? JSON.parse(fs.readFileSync(GOOGLE, "utf8")) : {}) }) as Google;
const mail = (id: string, subject: string, body: string) => {
  const g = google();
  g.messages.push({ id, threadId: `t-${id}`, at: Date.now() - 60_000, from: "Sample Architect <plans@office.example>", to: "josh@work.example", subject, body });
  fs.writeFileSync(GOOGLE, JSON.stringify(g));
};
const answers = (a: Record<string, object>) => fs.writeFileSync(SWEEP, JSON.stringify(a));
const sentTo = () => {
  const f = path.join(DIR, "calls.jsonl");
  const all = fs.existsSync(f) ? fs.readFileSync(f, "utf8").trim().split("\n").map((l) => JSON.parse(l) as { script: string; args: string[] }) : [];
  return all.filter((c) => c.script === "send.applescript").map((c) => c.args.slice(1));
};
// The next weekday at least two days away, so no agreed time is ever in the past.
const visit = (() => {
  const d = new Date(Date.now() + 2 * 24 * HOUR);
  while ([0, 6].includes(d.getUTCDay())) d.setUTCDate(d.getUTCDate() + 1);
  return d.toISOString().slice(0, 10);
})();

let m: MessagesDb;
const say = (who: string, text: string, hours: number, mine = false) => m.say(m.chat(who), { text, mine, at: ago(hours) });

// Everything these tests change is put back for the suites that follow.
let saved: { table: string; rows: Record<string, unknown>[] }[];
const KEEP = path.resolve(".e2e/kanban-before-cc15");
function snapshot() {
  const names = getDb().prepare("SELECT name FROM sqlite_master WHERE type = 'table' AND name NOT LIKE 'sqlite_%'").all() as { name: string }[];
  saved = names.map((t) => ({ table: t.name, rows: getDb().prepare(`SELECT * FROM "${t.name}"`).all() as Record<string, unknown>[] }));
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
  for (const f of [GOOGLE, SWEEP]) fs.rmSync(f, { force: true });
}

const nav = (page: Page) => page.getByRole("navigation", { name: "Main" });
async function open(page: Page, name: string, url: string) {
  await nav(page).getByRole("link", { name }).click();
  await page.waitForURL(url);
}
const openSettings = async (page: Page) => {
  await open(page, "Settings", "**/settings**");
  await expect(page.getByTestId("sweep-settings")).toBeVisible();
};
const openNeeds = (page: Page) => open(page, "Needs you", "**/needs-you");
const openSummary = async (page: Page) => {
  await open(page, "Summary", "**/summary");
  await expect(page.getByRole("heading", { name: "Summary", exact: true })).toBeVisible();
};
async function flip(page: Page, key: string, to: "On" | "Off") {
  await page.getByTestId(`switch-${key}`).click();
  await expect(page.getByTestId(`state-${key}`)).toHaveText(to);
}
async function runSweep(page: Page, says: string) {
  await openSettings(page);
  await page.getByTestId("sweep-now").click();
  await expect(page.getByTestId("sweep-last")).toContainText(says, { timeout: 30_000 });
}
const row = (page: Page, words: string) => page.getByTestId("needs-open").locator("form").filter({ hasText: words });
async function untilShown(page: Page, check: () => Promise<void>) {
  await expect(async () => {
    await page.reload();
    await check();
  }).toPass({ timeout: 90_000, intervals: [2000] });
}

test.beforeAll(() => {
  process.env.CC_DB_PATH = path.resolve(process.env.CC_DB_PATH || ".e2e/cc.db");
  snapshot();
  // Connected before this build, as Josh's are: without the two new permissions.
  process.env.CC_SECRET_KEY ||= "0000000000000000000000000000000000000000000000000000000000000000"; // as in playwright.config.ts
  const old = (t: Target, scope: string) => writeBundle(t, { accessToken: "stub", refreshToken: "stub", expiry: "2099-01-01T00:00:00Z", scope, account: "josh@work.example" }, "test");
  old({ kind: "gmail" }, "https://www.googleapis.com/auth/gmail.readonly https://www.googleapis.com/auth/gmail.compose");
  old({ kind: "calendar", slug: "josh_work" }, "https://www.googleapis.com/auth/calendar.readonly");
  fs.rmSync(DIR, { recursive: true, force: true });
  m = new MessagesDb(path.join(DIR, "chat.db"));
  answers({
    vanity: { asks: "whether the vanity can move", needs_reply: true, reply_kind: "answer", draft: "Let me check" },
    "at 2 works": { times: [{ what: "Site visit", kind: "meeting", date: visit, start: "14:00", end: null, place: null, agreed: "both" }] },
    OLDJUNK: { spam: true, asks: "selling" },
  });
  say(CLIENT, "Can we move the vanity?", 30);
  say(TILE, "Can you meet at 2?", 28, true);
  say(TILE, "Yes, at 2 works", 27);
  say(JUNK, "OLDJUNK offer", 26);
});
test.afterAll(() => {
  m.close();
  restore();
});

test("josh: everything the sweep needs is set from Settings, and nothing is on before", async ({ page }) => {
  await signIn(page, "josh");
  await expect(nav(page).getByRole("link", { name: "Summary" })).toHaveCount(0);
  await expect(page.getByTestId("home-summary")).toHaveCount(0);
  await openSettings(page);
  await page.getByTestId("alert-start").fill("00:00");
  await page.getByTestId("alert-end").fill("23:59");
  await page.getByTestId("alerts-save").click();
  await expect(page.getByRole("status").filter({ hasText: "Saved" }).first()).toBeVisible();
  await flip(page, "ez_connector", "On");
  await page.getByTestId("ez-connect").click();
  await expect(page.getByTestId("ez-state")).toHaveText("Connected");

  // Both Google permissions are asked for here, by name, and only he can give them.
  for (const k of ["mail-permission", "calendar-permission"]) {
    await expect(page.getByTestId(k)).toContainText("Connect it again");
    await page.getByTestId(`${k}-connect`).click();
    await page.waitForURL("**/settings**");
    await expect(page.getByTestId(k)).toContainText("Ready");
    await expect(page.getByTestId(`${k}-connect`)).toHaveCount(0);
  }

  await page.getByTestId("mail-work").fill("a@b.example, c@d.example");
  await page.getByTestId("mail-save").evaluate((b: HTMLButtonElement) => (b.form!.noValidate = true));
  await page.getByTestId("mail-save").click();
  await expect(page.getByText("Enter one email address.")).toBeVisible();
  await page.getByTestId("mail-work").fill("josh@work.example");
  await page.getByTestId("mail-receipt").fill("receipts@books.example");
  await page.getByTestId("mail-save").click();
  await expect(page.getByTestId("sweep-settings").getByText("Saved", { exact: true })).toBeVisible();
  await page.getByTestId("delivery-person").fill("Sample Helper");
  await page.getByTestId("delivery-save").click();
  await expect(page.getByTestId("sweep-settings").getByText("Saved", { exact: true })).toHaveCount(2);
  await page.getByTestId("my-number").fill("561-555-0100");
  await page.getByTestId("texts-save").click();
  await expect(page.getByTestId("texts-settings").getByText("Saved", { exact: true })).toBeVisible();

  // Nothing sends by itself, and nothing can be switched to yet.
  for (const k of ["confirm_time", "acknowledge_delivery", "acknowledge"]) {
    await expect(page.getByTestId(`auto-state-${k}`)).toHaveText("Off");
    await expect(page.getByTestId(`auto-switch-${k}`)).toHaveCount(0);
  }
  await expect(page.getByTestId("auto-spam-state")).toHaveText("Off");
  await expect(page.getByTestId("auto-spam-switch")).toHaveCount(0);

  for (const k of ["needs_you", "texts", "send_replies", "sweep_schedule", "text_email_sweep", "promises", "leads", "appointments", "text_approvals", "reply_learning", "spam", "prepare_it"]) await flip(page, k, "On");
  await open(page, "Texts", "**/texts");
  await untilShown(page, async () => {
    await expect(page.getByTestId("texts-all")).toContainText("Sample Tile Co", { timeout: 1000 });
  });
});

test("josh: the first run gives a list, and nothing happens until he approves", async ({ page }) => {
  await signIn(page, "josh");
  await runSweep(page, "3 items found");
  expect(google().events["cal:josh_work"] ?? []).toEqual([]);
  await expect(page.getByTestId("nav-count-summary")).toHaveText("3");
  await openNeeds(page);
  await row(page, "Your 60-day review list is ready: 3").getByRole("link", { name: "Open the list" }).click();
  await page.waitForURL("**/summary**");
  const list = page.getByTestId("review-list");
  const item = (words: string) => list.locator(".needs-row").filter({ hasText: words });
  await expect(item("whether the vanity can move")).toContainText("Draft reply: Let me check");

  await item("Likely spam").getByTestId("do-drop").click();
  await expect(item("Likely spam")).toHaveCount(0);
  await item("Site visit with Sample Tile Co").getByTestId("do-approve").click();
  await expect(item("Site visit")).toHaveCount(0);
  expect(google().events["cal:josh_work"].map((e) => e.summary)).toEqual(["Site visit · Sample Tile Co"]);
  await list.getByTestId("do-approve-all").click();
  await expect(list).toHaveCount(0);
  expect(sentTo().filter((a) => a[0] !== ME)).toEqual([]);

  const change = page.getByTestId("change-calendar");
  await expect(change).toContainText("Site visit with Sample Tile Co");
  await change.getByTestId("do-revert").click();
  await expect(change).toContainText("Reverted");
  expect(google().events["cal:josh_work"]).toEqual([]);
});

test("josh: a later sweep, the summary on Home, and each item's buttons on Needs you", async ({ page }) => {
  const hour = 1 / 60;
  answers({
    "white grout": { asks: "whether white grout is fine", needs_reply: true, reply_kind: "answer", draft: "White is fine" },
    porch: { asks: "a porch", needs_reply: true, lead: true, draft: "Thanks for reaching out." },
    shelf: { asks: "one more shelf", extra_work: "change_order", job: "Sample Kitchen" },
    JUNKONE: { spam: true, asks: "selling" },
    JUNKTWO: { spam: true, asks: "selling" },
    elevation: { asks: "for the elevation", needs_reply: true, reply_kind: "answer" },
  });
  say(TILE, "Is white grout fine?", hour);
  say(CLIENT, "Can you add one more shelf?", hour);
  say(NEW, "Do you build a porch?", hour);
  say(JUNK, "JUNKONE", hour);
  say(JUNK2, "JUNKTWO", hour);
  mail("m1", "Elevation", "Can you send the elevation?");
  await signIn(page, "josh");
  await runSweep(page, "6 items found");
  expect(google().sent.length).toBe(2); // one for each sweep, to himself
  for (const s of google().sent) expect(s).toMatch(/^To: josh@work\.example\r\n/);

  await open(page, "Home", "**/home");
  await expect(page.getByTestId("home-summary")).toContainText("need you, 2 likely spam");
  await page.getByTestId("home-summary-open").click();
  await page.waitForURL("**/summary");
  await expect(page.getByTestId("summary-last")).toContainText("whether white grout is fine");

  // The text, answered by text: the fake Messages holds both sides.
  const summary = sentTo().filter((a) => a[0] === ME).pop()![1];
  const number = /^(\d+)\. Sample Tile Co/m.exec(summary)![1];
  expect(summary).toContain('"J6" reports spam.');
  const lead = /^(\d+)\. New lead/m.exec(summary)![1];
  m.say(m.chat(ME), { mine: true, text: `${number} edit: White, please\n`, at: Date.now() });
  await openNeeds(page);
  await untilShown(page, async () => {
    await expect(page.getByTestId("needs-open")).toBeVisible({ timeout: 1000 });
    await expect(row(page, "white grout")).toHaveCount(0, { timeout: 1000 }); // closed here too
  });
  expect(sentTo().filter((a) => a[0] !== ME)).toEqual([[TILE, "White, please"]]);
  await expect.poll(() => sentTo().pop()).toEqual([ME, `Sent ${number}.`]);

  // Lead: his own words from the box, then the card is taken back.
  const box = row(page, "New lead");
  await expect(box.getByTestId("needs-draft")).toHaveValue(/^Thanks for reaching out\. I could come take a look .* or .*\?$/);
  await box.getByTestId("needs-copy").click();
  await box.getByTestId("needs-run-sweep-revert").click();
  await expect(box.getByRole("status")).toContainText("is discarded");
  await box.getByTestId("needs-draft").fill("Yes we do. When can we talk?");
  await box.getByTestId("needs-run-sweep-send").click();
  await expect(box).toHaveCount(0, { timeout: 20_000 });
  expect(sentTo().pop()).toEqual([NEW, "Yes we do. When can we talk?"]);
  m.say(m.chat(ME), { mine: true, text: lead, at: Date.now() }); // approving it again by text does nothing
  await expect.poll(() => sentTo().pop()![1], { timeout: 60_000 }).toContain("already closed");

  const mailItem = row(page, "for the elevation");
  await expect(mailItem.getByTestId("needs-run-sweep-send")).toHaveCount(0);
  await mailItem.getByTestId("needs-run-sweep-draft").click();
  await expect(mailItem).toContainText("A draft is in Gmail");
  await expect(mailItem.getByTestId("needs-run-sweep-draft")).toHaveCount(0);
  expect(google().drafts.map((d) => d.threadId)).toEqual(["t-m1"]);

  const extra = row(page, "one more shelf");
  await extra.getByTestId("needs-run-sweep-prepare").click();
  await expect(extra.getByTestId("needs-draft")).toHaveValue(/Price: \[to fill in\]/);
  await extra.getByTestId("needs-skip").click();
  await expect(extra).toHaveCount(0);

  await row(page, "0191").getByTestId("needs-run-sweep-spam").click();
  await expect(row(page, "0191")).toHaveCount(0);
  await row(page, "0192").getByTestId("needs-run-sweep-not-spam").click();
  await expect(row(page, "0192")).toHaveCount(0);
  await openSummary(page);
  const spam = page.getByTestId("spam-list");
  await expect(spam.locator(".needs-row")).toHaveCount(1);
  await expect(spam).toContainText("(561) 555-0191");
  await spam.getByTestId("do-not-spam").click();
  await expect(spam).toHaveCount(0);
});

test("josh: what may happen without asking is offered, turned on and turned off", async ({ page }) => {
  const db = getDb();
  for (let i = 0; i < 10; i++) db.prepare("INSERT INTO sweep_examples (reply_kind, result, at) VALUES ('acknowledge', 'kept', ?)").run(nowEastern());
  const old = nowEastern(new Date(Date.now() - 31 * 24 * HOUR));
  db.prepare("DELETE FROM sweep_spam").run();
  for (let i = 0; i < 5; i++) db.prepare("INSERT INTO sweep_spam (key, state, found_at, decided_at, decided_by) VALUES (?, 'confirmed', ?, ?, 'josh')").run(`p:561555017${i}`, old, old);
  await signIn(page, "josh");
  // His own reply in a thread about a time is read again: it may be the agreement.
  await runSweep(page, "1 conversation read, 0 items found");
  await openNeeds(page);
  await page.getByTestId("needs-run-sweep-auto-on").click();
  await expect(page.getByTestId("needs-run-sweep-auto-on")).toHaveCount(0);
  await page.getByTestId("needs-run-sweep-auto-spam").click();
  await expect(page.getByTestId("needs-run-sweep-auto-spam")).toHaveCount(0);

  await openSettings(page);
  await expect(page.getByTestId("auto-state-acknowledge")).toHaveText("On");
  await page.getByTestId("auto-switch-acknowledge").click();
  await expect(page.getByTestId("auto-state-acknowledge")).toHaveText("Off");
  await page.getByTestId("auto-switch-acknowledge").click();
  await expect(page.getByTestId("auto-state-acknowledge")).toHaveText("On");
  await page.getByTestId("auto-all-off").click();
  await expect(page.getByTestId("auto-state-acknowledge")).toHaveText("Off");
  await expect(page.getByTestId("auto-spam-state")).toHaveText("On");
  await page.getByTestId("auto-spam-switch").click();
  await expect(page.getByTestId("auto-spam-state")).toHaveText("Off");
});

test("josh: Sync runs the sweep too and says what it found", async ({ page }) => {
  answers({ SECRETWORD: { asks: "SECRETWORD question", needs_reply: true, reply_kind: "answer", draft: "SECRETWORD answer" } });
  say(CLIENT, "SECRETWORD?", 1 / 60);
  await signIn(page, "josh");
  await page.getByTestId("sync-open").click();
  for (const k of ["inbox", "kanban"]) await page.getByTestId(`sync-item-${k}`).uncheck();
  await page.getByTestId("sync-run").click();
  await expect(page.getByTestId("sync-sweep")).toContainText("1 conversation read, 1 item found", { timeout: 30_000 });
  await page.getByTestId("sync-done").click();
  await openNeeds(page);
  await expect(row(page, "SECRETWORD question")).toHaveCount(1);
});

test("on a phone the Summary and Needs you screens do not scroll sideways", async ({ page }) => {
  await page.setViewportSize({ width: 390, height: 844 });
  await signIn(page, "josh");
  for (const go of [openSummary, openNeeds, openSettings]) {
    await go(page);
    expect(await page.evaluate(() => document.documentElement.scrollWidth - document.documentElement.clientWidth)).toBeLessThanOrEqual(1);
  }
});

test("christine: no Summary, no message items, and his settings refused", async ({ page }) => {
  await signIn(page, "christine");
  await expect(nav(page).getByRole("link", { name: "Needs you" })).toBeVisible(); // the control
  await expect(nav(page).getByRole("link", { name: "Summary" })).toHaveCount(0);
  await expect(page.getByTestId("home-summary")).toHaveCount(0);
  await expect(page.locator("body")).not.toContainText("SECRETWORD");
  await openNeeds(page);
  await expect(page.locator("body")).not.toContainText("SECRETWORD");
  await expect(page.getByTestId("needs-run-sweep-send")).toHaveCount(0);
  await open(page, "Touch screen", "**/touch**");
  await expect(page.getByTestId("touch-today")).toBeVisible();
  await expect(page.locator("body")).not.toContainText("SECRETWORD");
  await page.goBack();
  await openSettings(page);
  await page.getByTestId("mail-work").fill("x@people.example");
  await page.getByTestId("mail-save").click();
  await expect(page.getByText("Only Josh can change this.")).toBeVisible();
  const r = await page.goto("/summary");
  expect(r!.status()).toBe(404);
  await expect(page.locator("body")).not.toContainText("SECRETWORD");
});

test("signed out, /summary leads only to the sign-in page; switched off, it is gone from the menu", async ({ page, request }) => {
  const r = await request.get("/summary", { maxRedirects: 0 });
  expect(r.headers().location).toMatch(/\/signin$/);
  await signIn(page, "josh");
  await openSettings(page);
  await flip(page, "text_email_sweep", "Off");
  await expect(nav(page).getByRole("link", { name: "Summary" })).toHaveCount(0);
  await page.goto("/summary");
  await expect(page).toHaveURL(/\/home$/);
});
