import fs from "node:fs";
import path from "node:path";
import { test, expect, type Page } from "@playwright/test";
import { signIn, LOGINS } from "./util";
import { getDb } from "../../src/lib/db";
import { addNeedsYou } from "../../src/lib/needs/store";
import { savePlanReading, recordCall } from "../../src/lib/claude/usage";
import { FEATURES } from "../../src/lib/assistant/features";

// CC13 check 3 and section 4: with every switch off the app is as it was; then, as Josh and as
// Christine, the Assistant settings and Needs you are reached from the menu and used. The test writes
// items into the same local test database the app reads, as cc9 does. No outside call.

const nav = (page: Page) => page.getByRole("navigation", { name: "Main" });
const needsRow = (page: Page, ref: string) => page.getByTestId(`needs-e2e-${ref}`);

async function openSettings(page: Page) {
  await nav(page).getByRole("link", { name: "Settings" }).click();
  await page.waitForURL("**/settings**");
  await expect(page.getByTestId("assistant-panel")).toBeVisible();
}
async function flip(page: Page, key: string, to: "On" | "Off") {
  await page.getByTestId(`switch-${key}`).click();
  await expect(page.getByTestId(`state-${key}`)).toHaveText(to);
}
const add = (ref: string, over = {}) =>
  addNeedsYou({ source: "e2e", sourceLabel: "Test source", ref, title: `Item ${ref}`, ...over });

test.beforeAll(() => {
  process.env.CC_DB_PATH = path.resolve(process.env.CC_DB_PATH || ".e2e/cc.db");
});
// Leave everything off again for the suites that follow.
test.afterAll(() => {
  getDb().prepare("DELETE FROM app_settings WHERE key LIKE 'assistant_on_%' OR key IN ('claude_weekly_cap', 'claude_cap_override_until')").run();
  for (const t of ["needs_you", "claude_calls", "claude_plan_usage"]) getDb().prepare(`DELETE FROM ${t}`).run();
});

for (const who of ["josh", "christine"] as const) {
  test(`${who}: with every switch off there is no Needs you and the old usage tiles stay`, async ({ page }) => {
    add(`off-${who}`, { board: who });
    await signIn(page, who);
    await expect(nav(page).getByRole("link", { name: "Needs you" })).toHaveCount(0);
    await expect(page.getByTestId("home-needs")).toHaveCount(0);
    await page.getByTestId("sync-open").click();
    await expect(page.getByTestId("sync-tile-week")).toBeVisible();
    await expect(page.getByTestId("meters")).toHaveCount(0);
    await page.getByRole("button", { name: "Close" }).click();
    await openSettings(page);
    for (const f of FEATURES) await expect(page.getByTestId(`state-${f.key}`)).toHaveText("Off");
    await nav(page).getByRole("link", { name: "Touch screen" }).click();
    await expect(page.getByTestId("touch-stat-Needs you")).toHaveCount(0);
    await expect(page.getByTestId("touch-usage-dashboard")).toHaveCount(1);
    getDb().prepare("DELETE FROM needs_you").run();
  });

  test(`${who}: turns on Needs you, then finishes, skips and snoozes from the menu`, async ({ page }) => {
    await signIn(page, who);
    await openSettings(page);
    await flip(page, "needs_you", "On");

    for (const ref of ["a", "b", "c"]) add(ref, { board: who, job: "Sample Kitchen" });
    add("pin", { board: who, pinned: true });
    expect(add("a", { board: who }).created).toBe(false); // the same source adds nothing

    await nav(page).getByRole("link", { name: "Home" }).click();
    await expect(page.getByTestId("home-needs")).toContainText("Needs you · 4");
    await nav(page).getByRole("link", { name: "Needs you" }).click();
    await page.waitForURL("**/needs-you");
    await expect(page.getByTestId("nav-count-needs-you")).toHaveText("4");
    await expect(needsRow(page, "a")).toHaveCount(1);
    await expect(needsRow(page, "a")).toContainText("Test source · Sample Kitchen");

    await expect(needsRow(page, "pin").getByTestId("needs-snooze")).toHaveCount(0);
    await needsRow(page, "a").getByTestId("needs-finish").click();
    await expect(needsRow(page, "a")).toHaveCount(0);
    await needsRow(page, "b").getByTestId("needs-skip").click();
    await expect(needsRow(page, "b")).toHaveCount(0);

    const row = needsRow(page, "c");
    await row.getByTestId("needs-snooze").click();
    await row.getByTestId("needs-until").fill("2020-01-01T08:00");
    await row.getByTestId("needs-snooze-save").click();
    await expect(row.getByRole("alert")).toContainText("later than now");
    await row.getByTestId("needs-until").fill("2099-01-01T08:00");
    await row.getByTestId("needs-snooze-save").click();
    await expect(page.getByTestId("needs-snoozed")).toContainText("Item c");
    await expect(page.getByTestId("needs-snoozed")).toContainText("Jan 1, 8:00 AM");
    await expect(page.getByTestId("nav-count-needs-you")).toHaveText("1");

    await expect(page.getByTestId("needs-history")).toContainText("Item b");
    await page.getByTestId("needs-search").fill("item a");
    await page.getByRole("button", { name: "Search", exact: true }).click();
    await expect(page.getByTestId("needs-history")).toContainText(`finished`);
    await expect(page.getByTestId("needs-history")).not.toContainText("Item b");
    await expect(page.getByTestId("needs-history")).toContainText(`by ${LOGINS[who].username}`);

    await nav(page).getByRole("link", { name: "Touch screen" }).click();
    if (who === "christine") await page.getByTestId("touch-toggle-christine").last().click({ force: true });
    await expect(page.getByTestId("touch-stat-Needs you")).toHaveText("1");

    await page.goBack();
    await openSettings(page);
    await flip(page, "needs_you", "Off");
    await expect(nav(page).getByRole("link", { name: "Needs you" })).toHaveCount(0);
    getDb().prepare("DELETE FROM needs_you").run();
  });

  test(`${who}: sweep times, alert hours, people and the outage address save from Settings`, async ({ page }) => {
    await signIn(page, who);
    await openSettings(page);
    await expect(page.getByTestId("sweep-next")).toContainText("Not scheduled");
    await flip(page, "sweep_schedule", "On");
    const time = who === "josh" ? "23:57" : "23:58"; // the only time, so it is next at any hour of the day
    for (let d = 0; d < 7; d++) await page.getByTestId(`day-${d}`).check();
    await page.getByTestId("sweep-time-0").fill(time);
    if (await page.getByTestId("sweep-time-1").count()) await page.getByTestId("sweep-time-1").fill(""); // the other login may have saved first
    await page.getByTestId("sweep-save").click();
    await expect(page.getByTestId("sweep-next")).toContainText(`11:5${who === "josh" ? 7 : 8} PM`); // no restart
    await page.getByTestId("sweep-now").click();
    await expect(page.getByTestId("sweep-last")).toContainText("Nothing to do");
    await flip(page, "sweep_schedule", "Off");

    await page.getByTestId("alert-end").fill("06:00");
    await page.getByTestId("alerts-save").click();
    await expect(page.getByText("Alert hours must end later than they start.")).toBeVisible();
    await page.getByTestId("people-cardEndings").fill("4111111111111111");
    await page.getByTestId("people-save").click();
    await expect(page.getByText("Enter only the last 4 digits")).toBeVisible();
    await page.getByTestId("heartbeat-address").fill("http://monitor.example/x");
    await page.getByTestId("heartbeat-save").click();
    await expect(page.getByText("The address must start with https://")).toBeVisible();
  });

  test(`${who}: the two meters show apart on Settings, the Sync popup and the touch screen, and the cap can be lifted`, async ({ page }) => {
    getDb().prepare("DELETE FROM claude_calls").run();
    recordCall({ at: new Date().toISOString().slice(0, 19) + "+00:00", feature: "sync_inbox", startedBy: "sync", model: "haiku", outcome: "ok", tokens: { input: 1000, output: 200, cacheCreation: 30, cacheRead: 4, total: 1234 }, durationMs: 5 });
    savePlanReading({ pct: 37.4, resetsAt: null });
    await signIn(page, who);
    await openSettings(page);
    await expect(page.getByTestId("meter-own-tokens")).toHaveText("1,234 tokens");
    await expect(page.getByTestId("meter-feature-sync_inbox")).toContainText("1,234");
    await expect(page.getByTestId("meter-own-cap")).toHaveText("No weekly cap");
    await expect(page.getByTestId("meter-plan-pct")).toHaveText("37.4% of the week");
    await expect(page.getByTestId("meter-plan-reset")).toHaveText("Reset time not read");

    await page.getByTestId("weekly-cap").fill("1,000");
    await page.getByTestId("weekly-cap-save").click();
    await expect(page.getByTestId("cap-reached")).toBeVisible();
    await page.getByTestId("cap-override").click();
    await expect(page.getByTestId("meter-own-cap")).toContainText("Cap lifted until Mon");
    await page.getByTestId("weekly-cap").fill("");
    await page.getByTestId("weekly-cap-save").click();
    await expect(page.getByTestId("meter-own-cap")).toHaveText("No weekly cap");
    getDb().prepare("DELETE FROM app_settings WHERE key = 'claude_cap_override_until'").run();

    await flip(page, "token_meters", "On");
    await page.getByTestId("sync-open").click();
    const popup = page.getByTestId("sync-dialog");
    await expect(popup.getByTestId("meter-own-tokens")).toHaveText("1,234 tokens");
    await expect(popup.getByTestId("meter-plan-pct")).toHaveText("37.4% of the week");
    await expect(popup.getByTestId("sync-tile-week")).toHaveCount(0);
    await page.getByRole("button", { name: "Close" }).click();
    await nav(page).getByRole("link", { name: "Touch screen" }).click();
    await expect(page.getByTestId("touch-usage-own")).toContainText("1k tok");
    await expect(page.getByTestId("touch-usage-all")).toContainText("37.4%");
    getDb().prepare("DELETE FROM app_settings WHERE key = 'assistant_on_token_meters'").run();
  });

  test(`${who}: EZ Binder connects, tests and disconnects from Settings (stand-in)`, async ({ page }) => {
    await signIn(page, who);
    await openSettings(page);
    await expect(page.getByTestId("ez-connect")).toHaveCount(0); // its switch is off
    await flip(page, "ez_connector", "On");
    await expect(page.getByTestId("ez-practice")).toBeVisible();
    await page.getByTestId("ez-connect").click();
    await page.waitForURL("**/settings**");
    await expect(page.getByTestId("ez-state")).toHaveText("Connected");
    await page.getByTestId("ez-test").click();
    await expect(page.getByText("EZ Binder lists 2 jobs.")).toBeVisible();
    await page.getByTestId("ez-disconnect").click();
    await expect(page.getByTestId("ez-state")).toHaveText("Not connected");
    await flip(page, "ez_connector", "Off");
  });

  test(`${who}: Settings shows the updater waiting for the other build, and Pause says what it did`, async ({ page }) => {
    const file = path.resolve(process.env.CC_UPDATER_STATE || ".e2e/updater-state.json");
    const before = fs.existsSync(file) ? fs.readFileSync(file, "utf8") : null;
    fs.mkdirSync(path.dirname(file), { recursive: true });
    fs.writeFileSync(file, JSON.stringify({ liveMerge: null, waiting: { holder: "Other build", since: new Date().toISOString(), pid: process.pid } }));
    try {
      await signIn(page, who);
      await openSettings(page);
      await expect(page.getByTestId("updates-waiting")).toContainText("Waiting for the other build (Other build)");
      await page.getByTestId("pause").click();
      await expect(page.getByText("This is not the installed copy, so nothing was paused.")).toBeVisible();
    } finally {
      if (before === null) fs.rmSync(file);
      else fs.writeFileSync(file, before);
    }
  });
}

test("signed out, the EZ Binder sign-in addresses lead only to the sign-in page", async ({ request }) => {
  for (const p of ["start", "callback?code=x&state=y", "stub-consent"]) {
    const r = await request.get(`/api/auth/ezbinder/${p}`, { maxRedirects: 0 });
    expect(r.status()).toBe(307);
    expect(r.headers().location).toMatch(/\/signin$/);
  }
  const page = await request.get("/needs-you", { maxRedirects: 0 });
  expect(page.headers().location).toMatch(/\/signin$/);
});
