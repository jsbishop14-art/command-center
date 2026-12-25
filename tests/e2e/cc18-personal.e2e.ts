import fs from "node:fs";
import path from "node:path";
import { test, expect, type Browser, type Page } from "@playwright/test";
import { signIn } from "./util";
import { getDb } from "../../src/lib/db";
import { scopesFor, writeBundle } from "../../src/lib/feeds/google";
import { todayEastern } from "../../src/lib/kanban/time";

// CC18: reminders, shared lists, packages, trips, handing over and the old scheduled checks, reached from the
// menu as each login. Check 2 is here too: both logins on one list at once, 390 pixels wide and the touch
// screen. Every store, trip and email is invented.

test.describe.configure({ mode: "serial", timeout: 240_000 });

const GOOGLE = path.resolve(".e2e/google.json");
const SWEEP = path.resolve(".e2e/sweep.json");
const KANBAN = path.resolve(process.env.CC_KANBAN_DIR || ".e2e/kanban");
const KEEP = path.resolve(".e2e/kanban-before-cc18");
const UPS = "1Z999AA10123456784";
const today = todayEastern(new Date());
const plus = (n: number) => new Date(Date.parse(`${today}T12:00:00Z`) + n * 86_400_000).toISOString().slice(0, 10);
const long = (d: string) => new Date(`${d}T12:00:00Z`).toLocaleDateString("en-US", { month: "long", day: "numeric", year: "numeric", timeZone: "UTC" });

type Fields = Record<string, unknown>;
let saved: { table: string; rows: Fields[] }[];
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
  for (const f of [KEEP, GOOGLE, SWEEP]) fs.rmSync(f, { recursive: true, force: true });
}

const nav = (page: Page) => page.getByRole("navigation", { name: "Main" });
async function open(page: Page, name: string, url: string) {
  await nav(page).getByRole("link", { name: new RegExp(`^${name}\\s*\\d*$`) }).click({ timeout: 15_000 });
  await page.waitForURL(url);
}
async function untilShown(page: Page, check: () => Promise<void>) {
  await expect(async () => {
    await page.reload();
    await check();
  }).toPass({ timeout: 120_000, intervals: [2000] });
}
async function login(browser: Browser, who: "josh" | "christine", size?: { width: number; height: number }) {
  const ctx = await browser.newContext(size ? { viewport: size, hasTouch: true } : {});
  const page = await ctx.newPage();
  await signIn(page, who);
  return page;
}
const row = (page: Page, text: string) => page.getByTestId("list-rows").getByRole("button", { name: text, exact: true });
const add = async (page: Page, text: string) => {
  await page.getByTestId("list-text").fill(text);
  await page.getByTestId("list-add").click();
};
const NEW = ["Reminders", "Lists", "Packages", "Trips"];
const SWITCHES = ["needs_you", "reminders", "shared_lists", "hand_over", "packages", "text_email_sweep", "sweep_schedule", "trips"];

test.beforeAll(() => {
  process.env.CC_DB_PATH = path.resolve(process.env.CC_DB_PATH || ".e2e/cc.db");
  process.env.CC_SECRET_KEY ||= "0000000000000000000000000000000000000000000000000000000000000000"; // as in playwright.config.ts
  snapshot();
  writeBundle({ kind: "gmail" }, { accessToken: "stub", refreshToken: "stub", expiry: "2099-01-01T00:00:00Z", scope: scopesFor({ kind: "gmail" }).join(" "), account: "josh@work.example" }, "test");
  getDb().prepare("INSERT INTO app_settings (key, value) VALUES ('sweep_first_done_at', ?) ON CONFLICT(key) DO NOTHING").run(`${plus(-10)}T09:00:00-05:00`);
  const mail = (id: string, from: string, subject: string, body: string) => ({ id, threadId: `t-${id}`, at: Date.now() - 3_600_000, from, to: "josh@work.example", subject, body });
  fs.writeFileSync(GOOGLE, JSON.stringify({
    messages: [
      mail("ship", "Sample Tools <orders@tools.example>", "Your order ST-10441 has shipped", `UPS tracking number ${UPS}. Estimated delivery: ${long(plus(3))}`),
      mail("fly", "Sample Air <no-reply@air.example>", "Your flight confirmation SMPL12", `Josh Sample. Confirmation code SMPL12. Sample Air 410 West Palm Beach to Sample City ${long(plus(5))} 8:15 AM`),
      mail("bed", "Placeholder Inn <no-reply@inn.example>", "Hotel reservation confirmed", `Josh Sample, Placeholder Inn, 12 Invented Way, Sample City. Confirmation number H-778899. Check-in ${long(plus(5))}, check-out ${long(plus(8))}`),
      mail("not", "Sample Air <no-reply@air.example>", "Your flight confirmation OTHR34", `Pat Invented. Confirmation code OTHR34. Sample Air 77 to Elsewhere ${long(plus(30))}`),
    ],
  }));
  const b = (over: Fields) => ({ kind: "flight", status: "booked", code: "", name: "", from: "", to: "", address: "", traveler: "", start_date: "", start_time: null, end_date: "", end_time: null, ...over });
  fs.writeFileSync(SWEEP, JSON.stringify({ travel: {
    "code SMPL12": [b({ code: "SMPL12", name: "Sample Air 410", from: "West Palm Beach", to: "Sample City", traveler: "Josh Sample", start_date: plus(5), start_time: "08:15", end_date: plus(5) })],
    "H-778899": [b({ kind: "hotel", code: "H-778899", name: "Placeholder Inn", address: "12 Invented Way, Sample City", traveler: "Josh Sample", start_date: plus(5), end_date: plus(8) })],
    OTHR34: [b({ code: "OTHR34", name: "Sample Air 77", to: "Elsewhere", traveler: "Pat Invented", start_date: plus(30), end_date: plus(30) })],
  } }));
});
test.afterAll(() => restore());

for (const who of ["josh", "christine"] as const) {
  test(`${who}: with every switch off none of it is there`, async ({ page }) => {
    await signIn(page, who);
    for (const name of NEW) await expect(nav(page).getByRole("link", { name, exact: true })).toHaveCount(0);
    for (const id of ["home-trips", "home-given"]) await expect(page.getByTestId(id)).toHaveCount(0);
    await open(page, "Kanban", "**/kanban**");
    await page.locator('a[href*="card="]').first().click();
    await expect(page.getByLabel("Card detail")).toBeVisible();
    await expect(page.getByRole("button", { name: /^Give to/ })).toHaveCount(0);
    await nav(page).getByRole("link", { name: "Touch screen" }).click();
    await expect(page.getByTestId("touch-screen-1")).toBeVisible();
    await expect(page.getByTestId("touch-open-lists")).toHaveCount(0);
  });
}

test("josh: turns them on in Settings, and the menu has them", async ({ page }) => {
  await signIn(page, "josh");
  await open(page, "Settings", "**/settings**");
  await expect(page.getByTestId("setup-reminders")).toContainText("Turn on the Needs you list");
  for (const key of SWITCHES) {
    await page.getByTestId(`switch-${key}`).click();
    await expect(page.getByTestId(`state-${key}`)).toHaveText("On");
  }
  for (const name of NEW) await expect(nav(page).getByRole("link", { name, exact: true })).toHaveCount(1);
});

test("josh: a reminder from a starter, changed, given to Christine; she does it and he is told", async ({ page, browser }) => {
  await signIn(page, "josh");
  await open(page, "Reminders", "**/reminders");
  await page.getByTestId("starter-month-end").click();
  await expect(page.getByTestId("reminder-title")).toHaveValue("Month end paperwork");
  await page.getByRole("link", { name: "Cancel" }).click();
  await expect(page.getByText("No reminders yet")).toBeVisible(); // picking one added nothing

  await page.getByTestId("reminder-new").click();
  await page.getByTestId("reminder-title").fill("Sample water bill");
  await page.getByTestId("reminder-notes").fill("Account 123456789");
  await page.getByTestId("reminder-amount").fill("$84.10");
  await page.getByTestId("reminder-save").click();
  await expect(page.getByRole("alert").filter({ hasText: "Leave account and card numbers out" })).toBeVisible();
  await page.getByTestId("reminder-title").fill("Sample water bill"); // the form starts over after a refusal
  await page.getByTestId("reminder-notes").fill("Ending 6789");
  await page.getByTestId("reminder-amount").fill("$84.10");
  await page.getByTestId("reminder-link").fill("https://pay.example/water");
  await page.getByTestId("reminder-save").click();
  await page.waitForURL("**/reminders");
  await expect(page.getByText("Due today")).toBeVisible();
  await expect(page.getByText("$84.10")).toBeVisible();
  const id = (getDb().prepare("SELECT max(id) AS id FROM reminders").get() as { id: number }).id;
  await page.getByTestId(`reminder-edit-${id}`).click();
  await page.getByTestId("reminder-title").fill("Sample power bill");
  await page.getByTestId("reminder-save").click();
  await expect(page.getByText("Sample power bill")).toBeVisible();
  await page.getByTestId(`give-reminder-${id}`).click();
  await expect(page.getByTestId(`given-reminder-${id}`)).toContainText("Given to Christine");

  const hers = await login(browser, "christine");
  await open(hers, "Needs you", "**/needs-you");
  const item = hers.getByTestId(new RegExp(`^needs-reminder-${id}:`));
  await expect(item).toContainText("given by Josh");
  await expect(item.getByRole("link", { name: "Open the link" })).toHaveAttribute("href", `/go/reminder/${id}`);
  await item.getByTestId("needs-finish").click();
  await expect(item).toHaveCount(0);
  await open(hers, "Reminders", "**/reminders");
  await expect(hers.getByTestId(`reminder-due-${id}`)).toHaveText(/^Due \w{3} /); // its next date
  await hers.getByTestId(`reminder-skip-${id}`).click();
  await expect(hers.getByTestId(`reminder-${id}`)).toContainText("last done");
  await hers.context().close();

  await open(page, "Home", "**/home");
  await expect(page.getByTestId(`home-given-reminder-${id}`)).toContainText("Done");
  await page.getByTestId(`home-given-reminder-${id}`).getByRole("button", { name: "OK" }).click();
  await expect(page.getByTestId("home-given")).toHaveCount(0);
  await open(page, "Reminders", "**/reminders");
  await page.getByTestId(`reminder-done-${id}`).click();
  await page.getByTestId(`reminder-remove-${id}`).click();
  await page.getByTestId(`reminder-remove-${id}-sure`).click();
  await expect(page.getByTestId(`reminder-${id}`)).toHaveCount(0);
});

test("both logins on one list at once: nothing is lost, and each sees the other's change within 5 seconds", async ({ browser }) => {
  const his = await login(browser, "josh");
  const hers = await login(browser, "christine", { width: 390, height: 844 });
  for (const p of [his, hers]) await open(p, "Lists", "**/lists");
  await add(his, "Sample milk");
  const t0 = Date.now();
  await expect(row(hers, "Sample milk")).toBeVisible({ timeout: 5000 });
  const seen = Date.now() - t0;
  console.log(`a change showed for the other login after ${seen} ms`);
  expect(seen).toBeLessThan(5000);

  await Promise.all([his, hers].map(async (p, n) => {
    for (let i = 0; i < 10; i++) await add(p, `${n ? "Hers" : "His"} ${i}`);
  }));
  for (const p of [his, hers]) await expect(p.getByTestId("list-rows").getByRole("listitem")).toHaveCount(21, { timeout: 10_000 });
  await Promise.all([row(his, "Sample milk").click(), row(hers, "His 3").click(), row(hers, "Hers 4").click()]);
  for (const p of [his, hers]) await expect(p.getByTestId("list-rows").locator("li.done")).toHaveCount(3, { timeout: 5000 });

  // One hand on a phone: nothing runs off the side, and what is pressed is large.
  expect(await hers.evaluate(() => document.documentElement.scrollWidth)).toBeLessThanOrEqual(390);
  expect((await row(hers, "Hers 5").boundingBox())!.height).toBeGreaterThanOrEqual(44);
  const box = (await hers.getByTestId("list-text").boundingBox())!;
  expect(box.y + box.height).toBeLessThanOrEqual(844);
  expect(box.y).toBeGreaterThan(700); // under the thumb

  await hers.getByTestId("list-reorder").click();
  const names = (p: Page) => p.getByTestId("list-rows").locator("li:not(.done) .words").allTextContents();
  const [first, second] = await names(hers);
  await hers.getByRole("button", { name: `Move ${second} up`, exact: true }).click();
  await expect.poll(async () => (await names(his)).slice(0, 2), { timeout: 5000 }).toEqual([second, first]);
  await hers.getByRole("button", { name: `Remove ${second}`, exact: true }).click();
  await expect(row(his, second)).toHaveCount(0, { timeout: 5000 });

  await his.getByTestId("list-clear").click();
  for (const p of [his, hers]) await expect(p.getByTestId("list-rows").getByRole("listitem")).toHaveCount(17, { timeout: 5000 });

  // No signal in the store: it waits, and is saved when it is back.
  await hers.context().setOffline(true);
  await add(hers, "Added with no signal");
  await expect(hers.getByTestId("list-waiting")).toBeVisible();
  await hers.context().setOffline(false);
  await expect(row(his, "Added with no signal")).toBeVisible({ timeout: 15_000 });
  await expect(hers.getByTestId("list-waiting")).toHaveCount(0);

  await hers.getByTestId("list-new").click();
  await hers.getByTestId("list-name").fill("Sample hardware");
  await hers.getByTestId("list-name-save").click();
  await expect(hers.getByRole("tab", { name: /Sample hardware/ })).toHaveAttribute("aria-selected", "true");
  await add(hers, "Sample screws");
  await his.getByRole("tab", { name: /Sample hardware/ }).click();
  await expect(row(his, "Sample screws")).toBeVisible({ timeout: 5000 });
  await his.context().close();
  await hers.context().close();
});

test("josh: a list and a card given to Christine come back as done", async ({ page, browser }) => {
  await signIn(page, "josh");
  await open(page, "Lists", "**/lists");
  await page.getByRole("tab", { name: /Household/ }).click();
  await add(page, "Sample bulbs");
  await expect(row(page, "Sample bulbs")).toBeVisible();
  await page.getByRole("button", { name: "Give to Christine" }).click();
  await expect(page.getByText("Given to Christine")).toBeVisible();
  await open(page, "Kanban", "**/kanban**");
  await page.locator('a[href*="card="]').first().click();
  const title = (await page.getByLabel("Card detail").locator("div").nth(1).textContent())!.trim();
  await page.getByLabel("Card detail").getByRole("button", { name: "Give to Christine" }).click();
  await expect(page.getByLabel("Card detail")).toContainText("Given to Christine");

  const hers = await login(browser, "christine");
  await open(hers, "Needs you", "**/needs-you");
  await expect(hers.getByTestId(/^needs-hand-/)).toHaveCount(2);
  const card = hers.getByTestId(/^needs-hand-/).filter({ hasText: `From Josh: ${title}` });
  await card.getByTestId("needs-finish").click();
  await expect(card).toHaveCount(0);
  await hers.getByRole("link", { name: "Open the list" }).click();
  await hers.waitForURL("**/lists?l=*");
  await row(hers, "Sample bulbs").click();
  await expect(hers.getByTestId("list-rows").locator("li.done")).toHaveCount(1);
  await hers.context().close();

  await open(page, "Home", "**/home");
  await untilShown(page, async () => await expect(page.getByTestId("home-given").getByText(/^Done /)).toHaveCount(2, { timeout: 3000 }));
});

for (const who of ["josh", "christine"] as const) {
  test(`${who}: adds to a list on the touch screen, which closes by itself`, async ({ page }) => {
    await page.setViewportSize({ width: 1920, height: 1080 });
    await signIn(page, who);
    await nav(page).getByRole("link", { name: "Touch screen" }).click();
    await page.getByTestId("touch-dot-1").click(); // a build alert opens it on screen 2
    await page.getByTestId("touch-open-lists").click();
    const lists = page.getByTestId("touch-lists");
    await lists.getByRole("button", { name: "Errands" }).click();
    const word = who === "josh" ? "nails" : "stamps";
    for (const c of word) await lists.getByRole("button", { name: c, exact: true }).click();
    await expect(page.getByTestId("touch-list-text")).toHaveText(word[0].toUpperCase() + word.slice(1));
    await page.getByTestId("touch-list-add").click();
    await expect(page.getByTestId("touch-list-rows")).toContainText(word.slice(1));
    expect((await lists.getByRole("button", { name: "q", exact: true }).boundingBox())!.height).toBeGreaterThanOrEqual(56);
    await page.getByTestId("touch-lists-close").click();
    await expect(page.getByTestId("touch-screen-1")).toBeVisible();
    await page.goto("/touch?idle=2"); // the preview's short idle time
    await page.getByTestId("touch-dot-1").click();
    await page.getByTestId("touch-open-lists").click();
    await expect(lists).toBeVisible();
    await expect(lists).toHaveCount(0, { timeout: 8000 });
  });
}

test("packages: from the shipping email, for both logins", async ({ page, browser }) => {
  await signIn(page, "josh");
  await open(page, "Packages", "**/packages");
  await untilShown(page, async () => await expect(page.getByText("Sample Tools")).toBeVisible({ timeout: 3000 }));
  const line = page.getByTestId(/^package-\d+$/);
  await expect(line).toContainText("On its way, expected");
  await expect(line).toContainText("as of the email of");
  await expect(line.getByRole("link", { name: "Track it" })).toHaveAttribute("href", /^\/go\/package\/\d+$/);
  const hers = await login(browser, "christine");
  await open(hers, "Packages", "**/packages");
  await expect(hers.getByText("Sample Tools")).toBeVisible();
  await hers.getByRole("button", { name: "Take off the list" }).click();
  await expect(hers.getByTestId("packages-none")).toBeVisible();
  await hers.context().close();
});

test("trips: a question for Josh only, then on both screens; Not mine is gone", async ({ page, browser }) => {
  await signIn(page, "josh");
  await open(page, "Settings", "**/settings**");
  await page.getByTestId("sweep-now").click();
  await expect(page.getByTestId("sweep-last")).toContainText("3 travel emails read", { timeout: 30_000 });
  const hers = await login(browser, "christine");
  await open(hers, "Trips", "**/trips");
  await expect(hers.getByTestId("trips-none")).toBeVisible();
  await open(hers, "Needs you", "**/needs-you");
  await expect(hers.getByTestId(/^needs-trip-/)).toHaveCount(0);

  await open(page, "Needs you", "**/needs-you");
  await page.getByTestId(/^needs-trip-/).filter({ hasText: "Sample City" }).getByRole("button", { name: "It is mine" }).click();
  await expect(page.getByTestId(/^needs-trip-/)).toHaveCount(1);
  await open(page, "Trips", "**/trips");
  await page.getByTestId(/^trip-asked-/).getByRole("button", { name: "Not mine" }).click();
  await expect(page.getByTestId(/^trip-asked-/)).toHaveCount(0);
  const trip = page.getByTestId(/^trip-\d+$/);
  await expect(trip).toContainText("SMPL12");
  await expect(trip.getByRole("link", { name: "Open the email" })).toHaveCount(2);
  await expect(trip.getByRole("link", { name: "12 Invented Way, Sample City" })).toHaveAttribute("href", /^\/go\/place\/\d+$/);
  await trip.getByRole("button", { name: "Beach" }).click();
  await trip.getByRole("link", { name: "Open the packing list" }).click();
  await expect(row(page, "Sunscreen")).toBeVisible();

  await open(hers, "Home", "**/home");
  await expect(hers.getByTestId("home-trips")).toContainText("Sample City");
  await open(hers, "Trips", "**/trips");
  await expect(hers.getByTestId(/^trip-\d+$/)).toContainText("H-778899");
  for (const name of ["Open the email"]) await expect(hers.getByRole("link", { name })).toHaveCount(0);
  for (const name of ["Not mine", "Not part of this trip"]) await expect(hers.getByRole("button", { name })).toHaveCount(0);
  await nav(hers).getByRole("link", { name: "Touch screen" }).click();
  await expect(hers.getByTestId("touch-screen-1")).toContainText("Sample City");
  await hers.context().close();
});

test("old scheduled checks: counted, stopped by Josh only", async ({ page, browser }) => {
  const put = getDb().prepare("INSERT INTO old_check_days (key, day, clean) VALUES ('waiting', ?, 1)");
  for (let i = 1; i <= 5; i++) put.run(plus(-i));
  getDb().prepare("INSERT INTO app_settings (key, value) VALUES ('assistant_on_texts', '1') ON CONFLICT(key) DO UPDATE SET value = '1'").run();
  const hers = await login(browser, "christine");
  await open(hers, "Settings", "**/settings**");
  await hers.getByTestId("old-stop-waiting").click();
  await expect(hers.getByTestId("old-waiting")).toContainText("Only Josh can change this.");
  await hers.context().close();
  await signIn(page, "josh");
  await open(page, "Settings", "**/settings**");
  await expect(page.getByTestId("old-state-permits")).toHaveText("Keep it");
  await expect(page.getByTestId("old-state-morning")).toHaveText("Not yet");
  await expect(page.getByTestId("old-state-waiting")).toHaveText("Ready to stop");
  await page.getByTestId("old-stop-waiting").click();
  await expect(page.getByTestId("old-state-waiting")).toHaveText("Stopped");
  await page.getByTestId("old-stop-waiting").click();
  await expect(page.getByTestId("old-state-waiting")).toHaveText("Ready to stop");
  await page.getByTestId("old-wrong-waiting").click();
  await expect(page.getByTestId("old-state-waiting")).toHaveText("Counting: 0 of 5");
  getDb().prepare("UPDATE app_settings SET value = '0' WHERE key = 'assistant_on_texts'").run();
});
