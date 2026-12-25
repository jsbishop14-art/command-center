import { spawnSync } from "node:child_process";
import fs from "node:fs";
import path from "node:path";
import { test, expect, type Page } from "@playwright/test";
import { signIn } from "./util";
import { getDb } from "../../src/lib/db";
import { setSetting } from "../../src/lib/kanban/state";
import { CallsDb, MessagesDb, VoicemailDb } from "../fixtures/messages-db";

// CC19 checks 1 to 6 and 10 in the browser: as Josh, voicemail, the links and reporting spam are reached from
// the menu and used; as Christine none of it is there. Messages, calls, voicemail and the windows are invented.

test.describe.configure({ mode: "serial", timeout: 150_000 });

const DIR = path.resolve(".e2e/messages");
const GOOGLE = path.resolve(".e2e/google.json");
const SWEEP = path.resolve(".e2e/sweep.json");
const HOUR = 3_600_000;
const CLIENT = "+15615550111"; // Sample Client in the EZ Binder stand-in
const JUNK = "+15615550190";
const JUNK2 = "+15615550191";
const ALL = ["ez_connector", "needs_you", "texts", "missed_calls", "voicemail", "sweep_schedule", "text_email_sweep", "text_approvals", "spam"];

let m: MessagesDb;
let calls: CallsDb;
let v: VoicemailDb;
let voicemail = 0;
let saved: { table: string; rows: Record<string, unknown>[] }[];

// Everything these tests change is put back for the suites that follow.
function snapshot() {
  const names = getDb().prepare("SELECT name FROM sqlite_master WHERE type = 'table' AND name NOT LIKE 'sqlite_%'").all() as { name: string }[];
  saved = names.map((t) => ({ table: t.name, rows: getDb().prepare(`SELECT * FROM "${t.name}"`).all() as Record<string, unknown>[] }));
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
// Asked from the page itself, so the login goes along.
const get = (page: Page, p: string) =>
  page.evaluate(async (url) => {
    const r = await fetch(url, { redirect: "manual" });
    return [r.status, r.headers.get("content-type"), await r.text()] as const;
  }, p);
const screen = (o: object) => fs.writeFileSync(path.join(DIR, "window.json"), JSON.stringify(o));
// What Josh does in Terminal, on the invented files.
const selftest = (flag: string, number: string) =>
  spawnSync(path.resolve("scripts/messages/selftest"), [flag, number], {
    input: "yes\n",
    encoding: "utf8",
    env: {
      ...process.env,
      CC_DB_PATH: process.env.CC_DB_PATH, CC_MESSAGES_DB: path.join(DIR, "chat.db"), CC_CALLS_DB: path.join(DIR, "calls.db"), CC_VOICEMAIL_DB: path.join(DIR, "voicemail.db"),
      CC_OSASCRIPT: path.resolve("tests/fixtures/fake_osascript.py"), CC_REPORT_WAIT_MS: "2000",
    },
  });

test.beforeAll(() => {
  process.env.CC_DB_PATH = path.resolve(process.env.CC_DB_PATH || ".e2e/cc.db");
  snapshot();
  setSetting("sweep_first_done_at", new Date(Date.now() - 10 * 24 * HOUR).toISOString());
  fs.rmSync(DIR, { recursive: true, force: true });
  m = new MessagesDb(path.join(DIR, "chat.db"));
  calls = new CallsDb(path.join(DIR, "calls.db"));
  v = new VoicemailDb(path.join(DIR, "voicemail.db"));
  fs.writeFileSync(SWEEP, JSON.stringify({
    SECRETWORD: { asks: "SECRETWORD question", needs_reply: true, reply_kind: "answer", draft: "Let me check" },
    JUNKTEXT: { spam: true, asks: "selling" },
    JUNKMAIL: { spam: true, asks: "selling" },
  }));
  calls.call(CLIENT, Date.now() - 2 * HOUR);
  voicemail = v.leave(CLIENT, "SECRETWORD, call me back", Date.now() - 2 * HOUR, { seconds: 75, type: "m4a", sound: Buffer.from("not really sound") });
  v.leave(JUNK2, "JUNKMAIL offer", Date.now() - HOUR);
  m.say(m.chat(JUNK), { text: "JUNKTEXT offer", at: Date.now() - HOUR });
  // For the self-tests only: two strangers Josh names.
  m.say(m.chat("+15615550195"), { text: "test message", at: Date.now() - 100 * 24 * HOUR });
  v.leave("+15615550196", "test voicemail", Date.now() - 100 * 24 * HOUR);
});
test.afterAll(() => {
  m.close();
  calls.close();
  v.close();
  restore();
});

test("josh: the two report switches turn on only after their self-test, which Settings shows", async ({ page }) => {
  await signIn(page, "josh");
  await openSettings(page);
  await page.getByTestId("switch-ez_connector").click();
  await expect(page.getByTestId("state-ez_connector")).toHaveText("On");
  await page.getByTestId("ez-connect").click();
  await expect(page.getByTestId("ez-state")).toHaveText("Connected");
  for (const k of ALL.slice(1)) await flip(page, k, "On");
  for (const [k, kind, flag, number] of [["report_junk", "text", "--report-junk", "561-555-0195"], ["report_voicemail", "voicemail", "--report-voicemail", "561-555-0196"]] as const) {
    await expect(page.getByTestId(`self-test-${kind}`)).toContainText("Not run yet");
    await page.getByTestId(`switch-${k}`).click();
    await expect(page.getByText("can be turned on after its self-test passed").first()).toBeVisible();
    await expect(page.getByTestId(`state-${k}`)).toHaveText("Off");
    const r = selftest(flag, number);
    expect(r.status, r.stdout + r.stderr).toBe(0);
    await page.reload();
    await expect(page.getByTestId(`self-test-${kind}`)).toContainText("Passed");
    if (kind === "voicemail") await flip(page, k, "On"); // the text one stays off for the next test
  }
});

test("josh: a voicemail beside its missed call, from the menu, with what was said and Play", async ({ page }) => {
  await signIn(page, "josh");
  await open(page, "Missed calls", "**/missed-calls");
  const call = page.getByTestId("call-p:5615550111");
  // The app looks every 30 seconds by its own timer, and asks EZ Binder who it is.
  await expect(async () => {
    await page.reload();
    await expect(call).toContainText("Sample Client", { timeout: 1000 });
  }).toPass({ timeout: 90_000, intervals: [2000] });
  await runSweep(page, "3 items found");
  await open(page, "Missed calls", "**/missed-calls");
  await expect(call).toContainText("1 min 15 sec");
  await expect(call).toContainText("SECRETWORD, call me back");
  await expect(page.locator("body")).not.toContainText("JUNKMAIL");
  const play = call.getByRole("link", { name: "Play" });
  expect(await get(page, (await play.getAttribute("href"))!)).toEqual([200, "audio/mp4", "not really sound"]);
  await open(page, "Touch screen", "**/touch**");
  await expect(page.locator(".touch-stats")).toContainText("Voicemails");
  await page.getByTestId("touch-dot-1").click();
  await expect(page.locator(".touch-stats")).toBeInViewport();
  expect(await page.locator(".touch-stats").evaluate((e) => e.scrollWidth - e.clientWidth)).toBeLessThanOrEqual(1);
  await page.screenshot({ path: ".e2e/shot-touch.png" });
});

test("josh: each item opens its own place, and spam is reported or handed to him with the link", async ({ page }) => {
  await signIn(page, "josh");
  await openNeeds(page);
  const [opened] = await Promise.all([page.waitForEvent("popup"), row(page, "SECRETWORD question").locator(`a[href="/go/voicemail/${voicemail}"]`).click()]);
  await expect(opened.getByRole("link", { name: "Open voicemail in Phone" })).toHaveAttribute("href", "vmshow:");
  await expect(opened.getByRole("link", { name: "Play it here" })).toHaveAttribute("href", `/api/voicemail/${voicemail}`);
  await opened.close();

  // The voicemail switch is on. The window does not close the first time.
  screen({ stuck: true, kept: true });
  await row(page, "Likely spam voicemail").getByTestId("needs-run-sweep-spam").click();
  const left = row(page, "Report it on your iPhone: ");
  await expect(left).toContainText("It is hidden, but not reported", { timeout: 30_000 });
  await expect(left.locator('a[href^="/go/voicemail/"]')).toHaveCount(1);
  screen({});
  await left.getByRole("button", { name: "Try the report again" }).click();
  await expect(left).toHaveCount(0, { timeout: 30_000 });

  // The Messages one is off: the step is his, with the thread's link.
  const spam = row(page, "Likely spam: ");
  await expect(spam).toContainText("Report it on your iPhone");
  const [thread] = await Promise.all([page.waitForEvent("popup"), spam.locator('a[href^="/go/text/"]').click()]);
  await expect(thread.getByRole("link", { name: "Open in Messages" })).toHaveAttribute("href", "sms:+15615550190");
  await expect(thread.locator("body")).toContainText("Report Spam");
  await thread.close();
  await spam.getByTestId("needs-run-sweep-spam").click();
  await expect(spam).toHaveCount(0);

  await open(page, "Summary", "**/summary");
  const list = page.getByTestId("spam-list");
  await expect(list.locator(".needs-row").filter({ hasText: "0191" })).toContainText("Reported to Apple");
  await expect(list.locator(".needs-row").filter({ hasText: "0190" }).getByRole("link", { name: "Report it on your iPhone" })).toHaveAttribute("href", "/go/text/p%3A5615550190");
  await openSettings(page);
  await page.getByTestId("self-test-text").scrollIntoViewIfNeeded();
  await page.screenshot({ path: ".e2e/shot-settings.png" });
});

test("josh, on a phone: Missed calls and Settings do not scroll sideways", async ({ page }) => {
  await page.setViewportSize({ width: 390, height: 844 });
  await signIn(page, "josh");
  for (const go of [() => open(page, "Missed calls", "**/missed-calls"), () => openSettings(page)]) {
    await go();
    expect(await page.evaluate(() => document.documentElement.scrollWidth - document.documentElement.clientWidth)).toBeLessThanOrEqual(1);
  }
});

test("christine: no voicemail, message link or caller anywhere, and a count on the touch screen", async ({ page }) => {
  await signIn(page, "christine");
  await expect(nav(page).getByRole("link", { name: "Needs you" })).toBeVisible(); // the control
  await expect(nav(page).getByRole("link", { name: "Missed calls" })).toHaveCount(0);
  const nothing = async () => {
    for (const w of ["SECRETWORD", "Sample Client", "555-01"]) await expect(page.locator("main, body").first()).not.toContainText(w);
    await expect(page.locator('a[href^="/go/voicemail"], a[href^="/go/text"], a[href^="/go/mail"], a[href^="/api/voicemail"]')).toHaveCount(0);
  };
  await nothing();
  await openNeeds(page);
  await nothing();
  await open(page, "Touch screen", "**/touch**");
  await expect(page.locator(".touch-stats")).toContainText("Voicemails");
  for (const w of ["SECRETWORD", "555-01"]) await expect(page.locator("body")).not.toContainText(w);
  await page.goBack();
  await openSettings(page);
  await page.getByTestId("switch-report_voicemail").click();
  await expect(page.getByText("Only Josh can change this.").first()).toBeVisible();
  await expect(page.getByTestId("state-report_voicemail")).toHaveText("On");
  for (const p of [`/api/voicemail/${voicemail}`, `/go/voicemail/${voicemail}`, "/go/text/p%3A5615550190", "/missed-calls"]) expect((await get(page, p))[0], p).toBe(404);
});

test("signed out, or with a Claude, Duet or Shortcut token: no recording and no link", async ({ request }) => {
  const tokens = JSON.parse(fs.readFileSync(path.resolve(".e2e/tokens.json"), "utf8")) as Record<string, string>;
  for (const [who, token] of [["signed out", ""], ...Object.entries(tokens)]) {
    const headers: Record<string, string> = token ? { Authorization: `Bearer ${token}` } : {};
    expect((await request.get(`/api/voicemail/${voicemail}`, { headers, maxRedirects: 0 })).status(), who).toBeGreaterThanOrEqual(300);
    expect((await request.get(`/go/voicemail/${voicemail}`, { headers, maxRedirects: 0 })).headers().location, who).toMatch(/\/signin$/);
  }
});

test("josh: switched off, voicemail is gone", async ({ page }) => {
  await signIn(page, "josh");
  await openSettings(page);
  for (const k of ["voicemail", "missed_calls"]) await flip(page, k, "Off");
  await expect(nav(page).getByRole("link", { name: "Missed calls" })).toHaveCount(0);
  expect((await get(page, `/api/voicemail/${voicemail}`))[0]).toBe(404);
});
