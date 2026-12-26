import { test, expect, type Page } from "@playwright/test";
import { FEATURES } from "../../src/lib/assistant/features";
import { getDb } from "../../src/lib/db";
import { SECRET_DEFS } from "../../src/lib/secrets";
import { plus, restoreHomeWeek, seedHomeWeek, switches, today } from "../fixtures/home-week";
import { at, hasScreen, nav, noScreen, openScreen, openSettings, signIn } from "./util";

// CC20: the new Home on the desktop and the phone, its panels, the one combined week, Settings by category
// and the menu, as each login and reached by clicking. The week is invented (tests/fixtures/home-week.ts).

test.describe.configure({ timeout: 120_000 });
test.beforeAll(() => {
  seedHomeWeek();
  switches(["day_plan", "shared_lists"], true);
});
test.afterAll(() => restoreHomeWeek());

const LOGINS = ["josh", "christine"] as const;
const PHONE = { width: 390, height: 844 };
const board = async (page: Page, name: string) => {
  const b = page.getByRole("group", { name: "Board" }).getByRole("button", { name, exact: true });
  await b.click();
  await expect(b).toHaveAttribute("aria-pressed", "true");
};
const sideways = (page: Page) => page.evaluate(() => document.documentElement.scrollWidth - document.documentElement.clientWidth);
const PILLS: Record<string, string> = { "pill-summary": "Last summary", "pill-inbox": "Inbox notes", "pill-brief": "Morning brief", "pill-awaiting": "Awaiting reply", "pill-calls": "Missed calls", "pill-lookup": "Look up a number" };
// Where each screen is, where that is not its name.
const URLS: Record<string, string> = { "Needs you": "needs-you", "Jobs and projects": "projects", "Statement audit": "audit", "Awaiting reply": "awaiting", "Phone lookup": "phone", "Handed over": "given", "Missed calls": "missed-calls", Problems: "kanban/problems" };
const url = (name: string) => `**/${URLS[name] ?? name.toLowerCase()}`;
const HIS = ["pill-summary", "pill-calls"];
// The words that come from Josh's messages in the invented week.
const PRIVATE = ["Dana Hollis has waited", "backsplash", "Tile supplier moved", "PRIVATEWORDS", "555-0193"];
const noneOf = async (page: Page) => {
  for (const w of PRIVATE) await expect(page.locator("body")).not.toContainText(w);
  for (const p of HIS) await expect(page.getByTestId(p)).toHaveCount(0);
};
const ids = (page: Page, within: string) =>
  page.locator(within).evaluateAll((roots) => {
    const out: string[] = [];
    for (const r of roots) for (const e of r.querySelectorAll<HTMLElement>("[data-week-entry], [data-week-ask], [data-week-nocrew]")) {
      const date = e.closest<HTMLElement>("[data-date]")?.dataset.date ?? "today";
      out.push(`${date} ${e.dataset.weekEntry ?? e.dataset.weekAsk ?? `nobody on ${e.dataset.weekNocrew}`}`);
    }
    return out;
  });

for (const who of LOGINS) {
  test(`${who}: every pill opens over Home and closes each of three ways`, async ({ page }) => {
    await signIn(page, who);
    await board(page, "Josh");
    const mine = Object.keys(PILLS).filter((p) => who === "josh" || !HIS.includes(p));
    expect(await page.locator('[data-testid^="pill-"]:is(button)').evaluateAll((b) => b.map((x) => x.getAttribute("data-testid")))).toEqual(mine);
    for (const id of mine) {
      const panel = page.getByTestId(`${id}-panel`);
      const close: [string, () => Promise<void>][] = [
        ["the X", () => panel.getByRole("button", { name: "Close" }).click()],
        ["Escape", () => page.keyboard.press("Escape")],
        ["the dimmed page", () => page.mouse.click(8, 500)],
      ];
      for (const [way, shut] of close) {
        await page.getByTestId(id).click();
        await expect(panel, id).toBeVisible();
        await expect(panel.getByRole("heading", { name: PILLS[id] })).toBeVisible();
        await shut();
        await expect(panel, `${id} by ${way}`).toBeHidden();
        await expect(page).toHaveURL(/\/home$/);
        await expect(page.getByTestId("today-card")).toBeVisible();
      }
    }
    if (who === "christine") await noneOf(page);
    // The keyboard: Enter opens it, Escape closes it, and it is back on the button.
    await page.getByTestId("pill-inbox").focus();
    await page.keyboard.press("Enter");
    await expect(page.getByTestId("pill-inbox-panel")).toBeVisible();
    for (let i = 0; i < 12; i++) await page.keyboard.press("Tab");
    expect(await page.evaluate(() => document.activeElement === document.body || !!document.activeElement?.closest("dialog"))).toBe(true);
    await page.keyboard.press("Escape");
    await expect(page.getByTestId("pill-inbox")).toBeFocused();
  });

  test(`${who}: the week on the desktop and on the phone has the same entries for the same 7 days`, async ({ page }) => {
    await signIn(page, who);
    await board(page, "Josh");
    const desk = (await ids(page, '[data-testid="week-desktop"]')).map((x) => x.replace(today, "today"));
    await page.setViewportSize(PHONE);
    await expect(page.getByTestId("week-phone")).toBeVisible();
    await expect(page.getByTestId("week-desktop")).toBeHidden();
    const phone = await ids(page, '[data-testid="today-card"], [data-testid="week-phone"]');
    expect(desk.length).toBeGreaterThan(12);
    expect([...phone].sort()).toEqual([...desk].sort());
    expect(new Set(desk).size).toBe(desk.length); // nothing twice
    expect(await page.getByTestId("week-phone").locator("[data-date]").evaluateAll((d) => d.map((x) => (x as HTMLElement).dataset.date))).toEqual([1, 2, 3, 4, 5, 6].map(plus));
    // School concert is on two calendars and is one line, naming both.
    await page.getByTestId("strip-all").click();
    const concert = page.getByTestId("week-phone").getByTestId("week-line").filter({ hasText: "School concert" });
    await expect(concert).toHaveCount(1);
    await expect(concert).toContainText("Personal");
    await expect(concert).toContainText("Christine");
    expect(await sideways(page)).toBeLessThanOrEqual(0);
  });

  test(`${who}: every screen is in the new menu, or not there where it is not theirs`, async ({ page }) => {
    await signIn(page, who);
    const both = ["Home", "Needs you", "Day", "Jobs and projects", "Schedule", "Permits", "Deals", "Contacts", "Money", "Receipts", "Statement audit", "Inbox", "Awaiting reply", "Phone lookup", "Lists", "Reminders", "Packages", "Trips", "Handed over", "Kanban", "Builds", "Problems", "Settings"];
    const his = ["Texts", "Missed calls", "Summary"];
    for (const name of who === "josh" ? [...both, ...his] : both) {
      await openScreen(page, name);
      await page.waitForURL(url(name));
      await expect(page.getByRole("heading", { level: 1 }), name).toBeVisible();
      await expect(nav(page).locator('a[aria-current="page"]'), name).toHaveCount(1);
    }
    await openScreen(page, "Home");
    await page.waitForURL("**/home");
    for (const name of his) await (who === "josh" ? hasScreen : noScreen)(page, name);
    for (const p of ["/texts", "/missed-calls", "/summary"]) expect(await page.evaluate(async (u) => (await fetch(u)).status, p), p).toBe(who === "josh" ? 200 : 404);
    await openScreen(page, "Touch screen");
    await expect(page.locator(".touch-root")).toBeVisible();
  });

  test(`${who}: at 390 pixels nothing scrolls sideways, and the menu opens and closes`, async ({ page }) => {
    await page.setViewportSize(PHONE);
    await signIn(page, who);
    await expect(nav(page)).toBeHidden();
    await expect(page.getByRole("heading", { level: 1 })).not.toContainText("need you", { useInnerText: true }); // the greeting alone, as drawn
    for (const name of ["Home", "Needs you", "Day", "Jobs and projects", "Schedule", "Permits", "Deals", "Contacts", "Money", "Receipts", "Statement audit", "Inbox", "Awaiting reply", "Phone lookup", "Lists", "Reminders", "Packages", "Trips", "Handed over", "Kanban", "Builds", "Problems", "Settings", ...(who === "josh" ? ["Texts", "Missed calls", "Summary"] : [])]) {
      if (name !== "Home") await openScreen(page, name);
      await page.waitForURL(url(name));
      await expect(page.getByRole("heading", { level: 1 }).first()).toBeVisible();
      await expect(nav(page)).toBeHidden();
      expect(await sideways(page), name).toBeLessThanOrEqual(0);
    }
    await page.getByTestId("phone-menu").click();
    await expect(nav(page)).toBeVisible();
    await page.keyboard.press("Escape");
    await expect(nav(page)).toBeHidden();
  });

  test(`${who}: every switch and key is on Settings, in one category, with a search over all of them`, async ({ page }) => {
    await signIn(page, who);
    await openSettings(page);
    let seen = 0;
    for (const id of [...FEATURES.map((f) => `switch-${f.key}`), ...SECRET_DEFS.map((s) => `replace-${s.name}`)]) {
      await expect(page.getByTestId(id), id).toHaveCount(1);
      await expect(await at(page, id), id).toBeVisible();
      await expect(page.locator(".settings-cat[data-cat]:visible")).toHaveCount(1);
      seen++;
    }
    expect(seen).toBe(51); // 40 switches and 11 keys
    await expect(page.getByTestId("switch-made_up_switch")).toHaveCount(0); // the control
    await page.getByTestId("settings-search").fill("twilio token");
    await expect(page.getByTestId("replace-twilio_token")).toBeVisible();
    await expect(page.locator(".set-card:visible")).toHaveCount(1);
    await page.getByTestId("settings-search").fill("zebra crossing");
    await expect(page.getByTestId("settings-none")).toBeVisible();
    // The addresses older items and problems still carry.
    for (const [hash, cat] of [["assistant", "claude"], ["texts", "messages"], ["jobs-day", "jobs"], ["audit-accounts", "money"]]) {
      await page.goto("/home");
      await page.goto(`/settings#${hash}`);
      await expect(page.getByTestId(`settings-${cat}`), hash).toBeVisible();
      await expect(page.locator(".settings-cat[data-cat]:visible")).toHaveCount(1);
    }
  });
}

test("the count beside a category is what is on and not finished, and goes when it is", async ({ page }) => {
  await signIn(page, "josh");
  await openSettings(page);
  const before = Number(await page.getByTestId("left-money").textContent());
  await (await at(page, "people-cardEndings")).fill("1111");
  await page.getByTestId("cards-save").click();
  await (await at(page, "switch-receipts")).click(); // off: nothing waits on it
  await expect(page.getByTestId("state-receipts")).toHaveText("Off");
  if (before > 1) await expect(page.getByTestId("left-money")).toHaveText(String(before - 1));
  else await expect(page.getByTestId("left-money")).toHaveCount(0);
  await page.getByTestId("switch-receipts").click();
  await expect(page.getByTestId("state-receipts")).toHaveText("On");
});

test("josh: Home puts the urgent text first and the due items next, and its buttons work", async ({ page }) => {
  await signIn(page, "josh");
  await board(page, "Josh");
  await expect(page.getByTestId("home-first")).toContainText("Dana Hollis has waited 2 hours");
  await expect(page.getByTestId("home-tiles").locator("form strong")).toHaveText(["Furnace filter is due", "Nobody is on the crew schedule for tomorrow", "Confirm a receipt", /^Permit Marsh bath expires/]);
  await expect(page.getByTestId("home-needs-more")).toBeVisible();
  await page.getByTestId("home-tiles").locator("form").filter({ hasText: "Furnace filter" }).getByTestId("tile-do").click();
  await expect(page.getByTestId("home-tiles")).not.toContainText("Furnace filter");
  await page.getByTestId("home-tiles").locator("form").filter({ hasText: "Confirm a receipt" }).getByTestId("tile-later").click();
  await expect(page.getByTestId("home-tiles")).not.toContainText("Confirm a receipt");
  const put = getDb().prepare("SELECT title, status, snoozed_until FROM needs_you WHERE title IN ('Furnace filter is due', 'Confirm a receipt') ORDER BY title").all();
  expect(put).toEqual([expect.objectContaining({ title: "Confirm a receipt", snoozed_until: expect.stringContaining(`${plus(1)}T08:00`) }), expect.objectContaining({ title: "Furnace filter is due", status: "finished" })]);
});

test("josh: each panel is used from Home: a call, a lookup, an answer and a note", async ({ page }) => {
  await signIn(page, "josh");
  await board(page, "Josh");
  await page.getByTestId("pill-summary").click();
  await expect(page.getByTestId("pill-summary-panel")).toContainText("Tile supplier moved the delivery to 11:30");
  await expect(page.getByTestId("pill-summary-panel")).toContainText("Added the framing inspection to your work calendar");
  await page.getByTestId("pill-summary-panel").getByTestId("needs-finish").click();
  await expect(page.getByTestId("pill-summary-panel")).not.toContainText("Tile supplier moved");
  await page.keyboard.press("Escape");
  await page.getByTestId("pill-calls").click();
  await page.getByTestId("pill-calls-panel").getByTestId("do-no-call").first().click();
  await expect(page.getByTestId("pill-calls-panel").getByTestId("do-no-call")).toHaveCount(0);
  await page.keyboard.press("Escape");
  await page.getByTestId("pill-brief").click();
  await expect(page.getByTestId("pill-brief-panel")).toContainText(/Hollis cabinet walk|It is ready at/);
  await page.keyboard.press("Escape");
  await page.getByTestId("pill-lookup").click();
  await page.getByTestId("pill-lookup-panel").getByLabel("Phone number").fill("5615550142");
  await page.getByTestId("pill-lookup-panel").getByRole("button", { name: "Look up" }).click();
  await page.waitForURL("**/phone?sel=*");
});

test("christine: she uses the panels that are hers, and nothing from his messages is on any board", async ({ page }) => {
  await signIn(page, "christine");
  await page.getByTestId("pill-awaiting").click();
  const awaiting = page.getByTestId("pill-awaiting-panel");
  const n = await awaiting.locator('[data-testid^="noreply-"]').count();
  expect(n).toBeGreaterThan(0);
  await awaiting.locator('[data-testid^="noreply-"]').first().click();
  await expect(awaiting.locator('[data-testid^="noreply-"]')).toHaveCount(n - 1);
  await page.keyboard.press("Escape");
  await page.getByTestId("pill-inbox").click();
  const inbox = page.getByTestId("pill-inbox-panel");
  const notes = await inbox.locator('[data-testid^="dismiss-"]').count();
  expect(notes).toBeGreaterThan(0);
  await inbox.locator('[data-testid^="dismiss-"]').first().click();
  await expect(inbox.locator('[data-testid^="dismiss-"]')).toHaveCount(notes - 1);
  await page.keyboard.press("Escape");
  await page.getByTestId("pill-brief").click();
  await noneOf(page);
  await page.keyboard.press("Escape");
  for (const b of ["Josh", "Christine", "Bishops"]) {
    await board(page, b);
    await noneOf(page);
  }
});

test("josh: on Bishops nothing from his messages shows either", async ({ page }) => {
  await signIn(page, "josh");
  await board(page, "Josh");
  await expect(page.locator("body")).toContainText("Dana Hollis has waited"); // the control
  await board(page, "Bishops");
  await noneOf(page);
  await page.getByTestId("pill-brief").click();
  await noneOf(page);
  await page.keyboard.press("Escape");
  await board(page, "Josh");
});

test("one week, answered from either layout: Same joins it, Not the same shows both, Undo asks again", async ({ page }) => {
  await signIn(page, "josh");
  const desk = page.getByTestId("week-desktop");
  const before = await desk.locator("[data-week-ask]").count();
  expect(before).toBeGreaterThan(0);
  await desk.locator("[data-week-ask]").first().click();
  const ask = page.getByRole("dialog", { name: "Same thing?" });
  await expect(ask).toContainText("Cabinets");
  await expect(ask).toContainText("Hollis cabinet walk");
  await ask.getByTestId("week-same").click();
  await expect(desk.locator("[data-week-ask]")).toHaveCount(before - 1);

  await page.setViewportSize(PHONE); // the answer holds on the phone, and is changed there
  const line = page.getByTestId("today-card").getByTestId("week-line").filter({ hasText: "Cabinets" });
  await expect(line).toHaveCount(1);
  await line.locator("summary").click();
  await expect(line.getByTestId("entry-own")).toHaveCount(2); // each calendar in its own words
  await line.getByTestId("week-different").click();
  await expect(page.getByTestId("today-card").getByTestId("week-line").filter({ hasText: /Cabinets|Hollis cabinet walk/ })).toHaveCount(2);
  const apart = page.getByTestId("today-card").getByTestId("week-line").filter({ hasText: "Hollis cabinet walk" }).last();
  if (!(await apart.getByTestId("week-forget").isVisible())) await apart.locator("summary").click();
  await apart.getByTestId("week-forget").click();
  await expect(page.getByTestId("today-card").getByTestId("week-ask")).toHaveCount(1);
});

test("no request leaves this Mac for a font or anything else", async ({ page, baseURL }) => {
  const asked: string[] = [];
  page.on("request", (r) => asked.push(r.url()));
  await signIn(page, "josh");
  await openSettings(page);
  await openScreen(page, "Lists");
  await openScreen(page, "Touch screen");
  await page.waitForLoadState("networkidle");
  const out = asked.filter((u) => !u.startsWith(baseURL!) && !u.startsWith("data:") && !u.startsWith("blob:"));
  expect(out).toEqual([]);
  const fonts = asked.filter((u) => /\.woff2?(\?|$)/.test(u));
  expect(fonts.length).toBeGreaterThan(0); // the control: the font did load, from the app
  await page.goBack();
  expect(await page.evaluate(() => getComputedStyle(document.body).fontFamily)).toMatch(/outfit/i);
});
