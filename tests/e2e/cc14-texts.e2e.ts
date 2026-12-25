import fs from "node:fs";
import path from "node:path";
import { test, expect, type Page } from "@playwright/test";
import { signIn } from "./util";
import { getDb } from "../../src/lib/db";
import { CallsDb, MessagesDb } from "../fixtures/messages-db";

// CC14 check 6: as Josh, Texts and Missed calls are reached from the menu and used, and a reply shows
// each send state; as Christine there is no menu item and the address is refused. The Messages and call
// history files are invented and a stand-in takes the place of osascript, so no text is ever sent.

test.describe.configure({ mode: "serial", timeout: 120_000 });

const DIR = path.resolve(".e2e/messages");
const HOUR = 3_600_000;
const ago = (hours: number) => Date.now() - hours * HOUR;
const mode = (v: string) => fs.writeFileSync(path.join(DIR, "mode"), v);
const sentTo = () => {
  const f = path.join(DIR, "calls.jsonl");
  const all = fs.existsSync(f) ? fs.readFileSync(f, "utf8").trim().split("\n").map((l) => JSON.parse(l) as { script: string; args: string[] }) : [];
  return all.filter((c) => c.script === "send.applescript").map((c) => c.args);
};

const CLIENT = "p:5615550111"; // Sample Client in the EZ Binder stand-in, on the active Sample Kitchen
const LEAD = "p:5615550112";
const SUB = "p:5615550113";
const NEW = "p:5615550190";
const FRIEND = "p:5615550191";
const CALLER = "p:5615550193";

let m: MessagesDb;
let calls: CallsDb;
let group: string;

const nav = (page: Page) => page.getByRole("navigation", { name: "Main" });
async function openSettings(page: Page) {
  await nav(page).getByRole("link", { name: "Settings" }).click();
  await page.waitForURL("**/settings**");
  await expect(page.getByTestId("assistant-panel")).toBeVisible();
}
async function flip(page: Page, key: string, to: "On" | "Off") {
  await page.getByTestId(`switch-${key}`).click();
  await expect(page.getByTestId(`state-${key}`)).toHaveText(to);
}
async function openTexts(page: Page) {
  await nav(page).getByRole("link", { name: "Texts" }).click();
  await page.waitForURL("**/texts");
  await expect(page.getByRole("heading", { name: "Texts", exact: true })).toBeVisible();
}
async function openThread(page: Page, key: string) {
  await openTexts(page);
  await page.getByTestId("texts-all").getByTestId(`thread-${key}`).getByRole("link").click();
  await expect(page.getByTestId("bubbles")).toBeVisible();
}
// The app looks every 30 seconds by its own timer.
async function untilShown(page: Page, check: () => Promise<void>) {
  await expect(async () => {
    await page.reload();
    await check();
  }).toPass({ timeout: 90_000, intervals: [2000] });
}

test.beforeAll(() => {
  process.env.CC_DB_PATH = path.resolve(process.env.CC_DB_PATH || ".e2e/cc.db");
  fs.rmSync(DIR, { recursive: true, force: true });
  m = new MessagesDb(path.join(DIR, "chat.db"));
  calls = new CallsDb(path.join(DIR, "calls.db"));
  mode("sent");
  const say = (key: string, text: string, hours: number, over = {}) => m.say(m.chat(`+1${key.slice(2)}`), { text, at: ago(hours), ...over });
  say(CLIENT, "Can you come look at the cabinets?", 3, { read: false });
  say(LEAD, "When can we meet at the house?", 26, { mine: true });
  say(SUB, "Tile is ordered.", 5, { mine: true });
  say(SUB, "ok thanks", 4);
  say(NEW, "Is this the contractor?", 6);
  say(FRIEND, "Dinner on Friday?", 7);
  group = m.group("chat901", "Sample crew", ["+15615550112", "+15615550113"]);
  m.say(group, { from: "+15615550113", text: "What time do we start?", at: ago(8) });
  calls.call(`+1${CLIENT.slice(2)}`, ago(2));
  calls.call(`+1${CALLER.slice(2)}`, ago(1));
});

// Leave everything off and empty again for the suites that follow.
test.afterAll(() => {
  const db = getDb();
  db.prepare("DELETE FROM app_settings WHERE key LIKE 'assistant_on_%' OR key LIKE 'texts_%' OR key = 'assistant_alert_hours'").run();
  for (const t of ["needs_you", "texts_threads", "texts_marks", "texts_people", "texts_jobs", "texts_alerts", "texts_sends", "texts_calls", "texts_calls_done"]) db.prepare(`DELETE FROM ${t}`).run();
  m.close();
  calls.close();
});

test("josh: switches, number, permission check and EZ Binder from Settings", async ({ page }) => {
  await signIn(page, "josh");
  await expect(nav(page).getByRole("link", { name: "Texts" })).toHaveCount(0);
  await expect(nav(page).getByRole("link", { name: "Missed calls" })).toHaveCount(0);
  await openSettings(page);
  // Alert hours all day, so the urgent alert does not depend on when the tests run.
  await page.getByTestId("alert-start").fill("00:00");
  await page.getByTestId("alert-end").fill("23:59");
  await page.getByTestId("alerts-save").click();
  await expect(page.getByRole("status").filter({ hasText: "Saved" }).first()).toBeVisible();
  await flip(page, "ez_connector", "On");
  await page.getByTestId("ez-connect").click();
  await expect(page.getByTestId("ez-state")).toHaveText("Connected");
  for (const k of ["needs_you", "texts", "missed_calls", "send_replies"]) await flip(page, k, "On");

  await page.getByTestId("my-number").fill("12");
  await page.getByTestId("texts-save").click();
  await expect(page.getByText("Enter your own mobile number with its area code.")).toBeVisible();
  await page.getByTestId("my-number").fill("561-555-0100");
  await page.getByTestId("texts-save").click();
  await expect(page.getByTestId("texts-settings").getByText("Saved", { exact: true })).toBeVisible();

  mode("notallowed");
  await page.getByTestId("texts-check").click();
  await expect(page.getByTestId("permission-automation")).toContainText("Privacy & Security, Automation");
  mode("sent");
  await page.getByTestId("texts-check").click();
  await expect(page.getByTestId("permission-automation")).toContainText("Ready");
  for (const k of ["disk", "calls", "signed-in"]) await expect(page.getByTestId(`permission-${k}`)).toContainText("Ready");
  expect(sentTo()).toEqual([]); // the check sends nothing
});

test("josh: Texts from the menu, waiting lists, marks, search and a group", async ({ page }) => {
  await signIn(page, "josh");
  await openTexts(page);
  // Matched to EZ Binder by number, with the job.
  await untilShown(page, async () => {
    await expect(page.getByTestId("waiting-you").getByTestId(`thread-${CLIENT}`)).toContainText("Sample Client", { timeout: 1000 });
    await expect(page.getByTestId("waiting-you").getByTestId(`thread-${CLIENT}`)).toContainText("Sample Kitchen", { timeout: 1000 });
  });
  await expect(page.getByTestId("waiting-you").getByTestId(`thread-${CLIENT}`).getByTestId("unread")).toHaveText("1 unread");
  await expect(page.getByTestId("waiting-them").getByTestId(`thread-${LEAD}`)).toContainText("Sample Lead");
  await page.getByTestId("handled").locator("summary").click();
  await expect(page.getByTestId("handled").getByTestId(`thread-${SUB}`)).toContainText("Sample Tile Co");
  await expect(page.getByTestId("nav-count-texts")).toHaveText("1");
  await expect(page.getByText("What time do we start?")).toHaveCount(0); // a group nobody picked

  // An unknown number shows no words until it is opened.
  const unknown = page.getByTestId("texts-unknown");
  await expect(unknown.getByTestId(`thread-${NEW}`)).toContainText("Unknown");
  await expect(unknown).not.toContainText("Dinner");
  await unknown.getByTestId(`thread-${FRIEND}`).getByTestId("do-personal").click();
  await expect(page.getByTestId(`thread-${FRIEND}`)).toHaveCount(0);
  await unknown.getByTestId(`thread-${NEW}`).getByTestId("do-work").click();
  await expect(page.getByTestId("waiting-you").getByTestId(`thread-${NEW}`)).toContainText("Is this the contractor?");

  await page.getByTestId("texts-search").fill("cabinets");
  await page.getByRole("button", { name: "Search", exact: true }).click();
  await expect(page.getByTestId("texts-all").getByTestId(`thread-${CLIENT}`)).toBeVisible();
  await expect(page.getByTestId(`thread-${SUB}`)).toHaveCount(0);

  await openTexts(page);
  await page.getByTestId("texts-groups").click();
  await page.getByTestId(`group-g:${group}`).getByTestId("do-group").click();
  await expect(page.getByTestId(`group-g:${group}`).getByTestId("do-unmark")).toBeVisible();
  await openTexts(page);
  await expect(page.getByTestId("texts-all").getByTestId(`thread-g:${group}`)).toContainText("What time do we start?");

  await page.getByTestId("waiting-them").getByTestId(`thread-${LEAD}`).getByTestId("do-no-reply").click();
  await expect(page.getByTestId("waiting-them").getByTestId(`thread-${LEAD}`)).toHaveCount(0);
});

test("josh: a reply shows Sending, then Sent, or Not sent with Open on iPhone", async ({ page }) => {
  await signIn(page, "josh");
  await openThread(page, SUB);
  await expect(page.getByTestId("thread-name")).toHaveText("Sample Tile Co");

  mode("slow");
  await page.getByTestId("reply").fill('See you at "8" 👍\nBring the grout');
  await page.getByTestId("reply-send").click();
  await expect(page.getByTestId("send-state")).toHaveText("Sending");
  await expect(page.getByTestId("send-state")).toHaveText("Sent");
  await expect(page.getByTestId("bubbles")).toContainText("Bring the grout");
  await expect(page.getByTestId("open-iphone")).toHaveCount(0);

  mode("error");
  await page.getByTestId("reply").fill("Second try");
  await page.getByTestId("reply-send").click();
  await expect(page.getByTestId("send-state")).toContainText("Not sent.");
  const link = page.getByTestId("open-iphone");
  await expect(link).toHaveAttribute("href", "sms:+15615550113?&body=Second%20try");
  await expect(page.getByTestId("reply")).toHaveValue("Second try"); // he gets the words back

  mode("norow"); // Messages never says whether it went out
  const before = sentTo().length;
  await page.getByTestId("reply").fill("Third try");
  await page.getByTestId("reply-send").click();
  await expect(page.getByTestId("send-state")).toHaveText("Sending");
  await expect(page.getByTestId("send-state")).toContainText("Not sent.", { timeout: 20_000 });
  expect(sentTo().length).toBe(before + 1); // tried once, never twice
  mode("sent");

  // The same words are still there after leaving and coming back, as on his phone.
  await openThread(page, SUB);
  await expect(page.getByTestId("open-iphone")).toHaveAttribute("href", /Third%20try/);
  await page.setViewportSize({ width: 390, height: 844 });
  await expect(page.getByTestId("thread-name")).toBeInViewport(); // on his phone the thread is not below the whole menu
  await nav(page).getByRole("link", { name: "Texts" }).click();
  await expect(page.getByTestId("waiting-you")).toBeVisible();
});

test("josh: a work number EZ Binder does not have is offered on Needs you and added when he approves", async ({ page }) => {
  await signIn(page, "josh");
  await nav(page).getByRole("link", { name: "Needs you" }).click();
  await page.waitForURL("**/needs-you");
  await untilShown(page, async () => {
    await expect(page.getByTestId("needs-open")).toContainText("is work but not in EZ Binder", { timeout: 1000 });
  });
  await page.getByTestId("needs-open").getByRole("link", { name: "Add them" }).click();
  await expect(page.getByTestId("add-person")).toBeVisible();
  await page.getByTestId("add-first").fill("Sample");
  await page.getByTestId("add-last").fill("Newcomer");
  await page.getByTestId("add-save").click();
  await expect(page.getByTestId("thread-name")).toHaveText("Sample Newcomer");
  await expect(page.getByTestId("add-person")).toHaveCount(0);
});

test("josh: Missed calls from the menu, and No call back needed", async ({ page }) => {
  await signIn(page, "josh");
  await nav(page).getByRole("link", { name: "Missed calls" }).click();
  await page.waitForURL("**/missed-calls");
  await expect(page.getByTestId(`call-${CLIENT}`)).toContainText("Sample Client");
  await expect(page.getByTestId(`call-${CLIENT}`)).toContainText("Last text: Can you come look at the cabinets?");
  await expect(page.getByTestId(`call-${CLIENT}`).getByRole("link", { name: "Call", exact: true })).toHaveAttribute("href", "tel:+15615550111");
  await expect(page.getByTestId(`call-${CALLER}`)).toContainText("Unknown");
  await expect(page.getByTestId(`call-${CALLER}`).getByRole("button", { name: "Look up" })).toBeVisible();
  await page.getByTestId(`call-${CALLER}`).getByTestId("do-no-call").click();
  await expect(page.getByTestId(`call-${CALLER}`)).toHaveCount(0);
  await expect(page.getByTestId("nav-count-missed-calls")).toHaveText("1");
  await page.getByTestId(`call-${CLIENT}`).getByRole("link", { name: "Text", exact: true }).click();
  await expect(page.getByTestId("thread-name")).toHaveText("Sample Client");
});

test("josh: the urgent alert reaches Needs you, the touch screen and only his own number, once", async ({ page }) => {
  const before = sentTo().length;
  await signIn(page, "josh");
  await openSettings(page);
  await flip(page, "urgent_texts", "On");
  await nav(page).getByRole("link", { name: "Needs you" }).click();
  await page.waitForURL("**/needs-you");
  await untilShown(page, async () => {
    await expect(page.getByTestId("needs-open")).toContainText("Sample Client has waited 2 hours for a reply", { timeout: 1000 });
  });
  await expect(page.getByTestId("needs-open")).toContainText("Can you come look at the cabinets?");
  await expect.poll(() => sentTo().length).toBe(before + 1);
  expect(sentTo()[before].slice(0, 2)).toEqual(["iMessage", "+15615550100"]);
  await nav(page).getByRole("link", { name: "Touch screen" }).click();
  await expect(page.getByTestId("touch-urgent")).toContainText("Sample Client");
});

test("christine: no menu item, both addresses refused, and nothing from his texts anywhere", async ({ page }) => {
  await signIn(page, "christine");
  await expect(nav(page).getByRole("link", { name: "Needs you" })).toBeVisible(); // the control
  await expect(nav(page).getByRole("link", { name: "Texts" })).toHaveCount(0);
  await expect(nav(page).getByRole("link", { name: "Missed calls" })).toHaveCount(0);
  await expect(page.locator("body")).not.toContainText("Sample Client has waited");
  await nav(page).getByRole("link", { name: "Needs you" }).click();
  await page.waitForURL("**/needs-you");
  await expect(page.locator("body")).not.toContainText("cabinets");
  await expect(page.locator("body")).not.toContainText("Sample Client has waited");
  await nav(page).getByRole("link", { name: "Touch screen" }).click();
  await expect(page.getByTestId("touch-today")).toBeVisible();
  await expect(page.locator("body")).not.toContainText("Sample Client");
  for (const p of ["/texts", `/texts?t=${encodeURIComponent(CLIENT)}`, "/texts?show=groups", "/missed-calls"]) {
    const r = await page.goto(p);
    expect(r!.status(), p).toBe(404);
    await expect(page.locator("body")).not.toContainText("Sample");
  }
});

test("signed out, both addresses lead only to the sign-in page", async ({ request }) => {
  for (const p of ["/texts", "/missed-calls"]) {
    const r = await request.get(p, { maxRedirects: 0 });
    expect(r.headers().location, p).toMatch(/\/signin$/);
  }
});

test("josh: with the switches off again both screens are gone from the menu", async ({ page }) => {
  await signIn(page, "josh");
  await openSettings(page);
  for (const k of ["urgent_texts", "send_replies", "missed_calls", "texts", "needs_you"]) await flip(page, k, "Off");
  await page.getByTestId("ez-disconnect").click();
  await expect(page.getByTestId("ez-state")).toHaveText("Not connected");
  await flip(page, "ez_connector", "Off");
  await expect(nav(page).getByRole("link", { name: "Texts" })).toHaveCount(0);
  await expect(nav(page).getByRole("link", { name: "Missed calls" })).toHaveCount(0);
  for (const p of ["/texts", "/missed-calls"]) {
    await page.goto(p);
    await expect(page).toHaveURL(/\/home$/);
  }
});
