import fs from "node:fs";
import path from "node:path";
import { test, expect, type Page } from "@playwright/test";
import { signIn, at, flip, noScreen, openScreen, openSettings, said } from "./util";
import { getDb } from "../../src/lib/db";
import { scopesFor, writeBundle, type Target } from "../../src/lib/feeds/google";
import { nowEastern, todayEastern } from "../../src/lib/kanban/time";
import { addNeedsYou } from "../../src/lib/needs/store";
import { MessagesDb } from "../fixtures/messages-db";

// CC17 check 7: the day, the prep brief, the permits, the punch item, the briefs and the build settings,
// reached from the menu as each login. Calendars, the tracker, the city, EZ Binder, Messages and the maps
// helper are invented files and stand-ins.

test.describe.configure({ mode: "serial", timeout: 240_000 });

const DIR = path.resolve(".e2e/messages");
const GOOGLE = path.resolve(".e2e/google.json");
const EZB = path.resolve(".e2e/ezb.json");
const CITY = path.resolve(".e2e/city.json");
const KANBAN = path.resolve(process.env.CC_KANBAN_DIR || ".e2e/kanban");
const KEEP = path.resolve(".e2e/kanban-before-cc17");
const CLIENT = "+15615550111";
const OAK = "14 Sample Oak St, Sample Town";
const SHEET = "sheet-tracker-0000000001";
const PAGE = "https://permits.sampletown.example/view?id=B-1";
const SHUT = "https://permits.closedcity.example/view?id=C-2";

const today = todayEastern(new Date());
const plus = (n: number) => new Date(Date.parse(`${today}T12:00:00Z`) + n * 86_400_000).toISOString().slice(0, 10);
const tomorrow = plus(1);
const wall = (d: string, t: string) => nowEastern(new Date(`${d}T${t}:00${nowEastern(new Date(`${d}T12:00:00Z`)).slice(-6)}`));
const us = (d: string) => `${d.slice(5, 7)}/${d.slice(8, 10)}/${d.slice(0, 4)}`;

type Fields = Record<string, unknown>;
const called = (name: string) => (JSON.parse(fs.readFileSync(EZB, "utf8")) as { log: { name: string; args: Fields }[] }).log.filter((c) => c.name === name);

let m: MessagesDb;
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
  fs.rmSync(KEEP, { recursive: true, force: true });
  for (const f of [GOOGLE, EZB, CITY]) fs.rmSync(f, { force: true });
}

async function open(page: Page, name: string, url: string) {
  await openScreen(page, name); // a count may follow the name
  await page.waitForURL(url);
}
async function untilShown(page: Page, check: () => Promise<void>) {
  await expect(async () => {
    await page.reload();
    await check();
  }).toPass({ timeout: 120_000, intervals: [2000] });
}
const SWITCHES = ["needs_you", "ez_connector", "texts", "crew_check", "missing_logs", "punch_items", "permits", "day_plan", "prep_brief", "morning_brief", "weekly_preview", "build_status"];

test.beforeAll(() => {
  process.env.CC_DB_PATH = path.resolve(process.env.CC_DB_PATH || ".e2e/cc.db");
  process.env.CC_SECRET_KEY ||= "0000000000000000000000000000000000000000000000000000000000000000"; // as in playwright.config.ts
  snapshot();
  for (const slug of ["josh_work", "christine"]) {
    const t: Target = { kind: "calendar", slug };
    writeBundle(t, { accessToken: "stub", refreshToken: "stub", expiry: "2099-01-01T00:00:00Z", scope: scopesFor(t).join(" "), account: "x@work.example" }, "test");
  }
  const soon = new Date(Date.now() + 45 * 60_000);
  const ev = (id: string, summary: string, start: object, end: object, over = {}) => ({ id, summary, start, end, ...over });
  const at = (iso: string) => ({ dateTime: iso });
  const head = ["Client", "Address", "Permit #", "Stage", "Hold", "Waiting on", "Next action", "Due", "Expires", "Portal password"];
  fs.writeFileSync(GOOGLE, JSON.stringify({
    events: {
      "cal:josh_work": [
        ev("a", "Sample all day", { date: today }, { date: tomorrow }),
        ev("b", "Meeting at Sample Oak Kitchen", at(nowEastern(soon)), at(nowEastern(new Date(soon.getTime() + 30 * 60_000))), { location: OAK, attendees: [{ email: "guest@client.example" }] }),
        ev("c", "First stop", at(wall(tomorrow, "09:00")), at(wall(tomorrow, "10:00")), { location: "77 Placeholder Ln, Sample Town" }),
        ev("d", "Second stop", at(wall(tomorrow, "10:10")), at(wall(tomorrow, "11:00")), { location: "900 Faraway Ave, Sample City" }),
      ],
      "cal:christine": [ev("h", "Hers all day", { date: today }, { date: tomorrow })],
    },
    sheets: { [SHEET]: { Tracker: [
      head,
      ["Sample Alder", OAK, `=HYPERLINK("${PAGE}","B-1")`, "In review", "Survey missing", "City", "Call the city", us(plus(3)), us(plus(30)), "hunter2-secret"],
      ["Sample Cedar", "77 Placeholder Ln", `=HYPERLINK("${SHUT}","C-2")`, "Submitted", "", "", "", "", "", "hunter2-secret"],
      ["Sample Closed", "1 Done St", "D-3", "Closed", "", "", "", "", "", "hunter2-secret"],
    ] } },
  }));
  fs.writeFileSync(CITY, JSON.stringify({ [PAGE]: { status: 200, body: "<tr><td>Permit Status:</td><td>Under Review</td></tr>" }, [SHUT]: { status: 403 } }));
  fs.writeFileSync(EZB, JSON.stringify({
    projects: [
      { id: "job-oak", name: "Sample Oak Kitchen", project_number: "S-101", status: "active", client: { id: "c1", name: "Sample Alder", mobile: "(561) 555-0111" }, address: OAK, line_items: [] },
      { id: "job-pine", name: "Pinewood Sample", project_number: "S-104", status: "active", client: "Sample Cedar", address: "77 Placeholder Ln, Sample Town", line_items: [] },
    ],
    missingLogs: [{ project_id: "job-oak", project_name: "Sample Oak Kitchen", date: plus(-1) }],
    logs: [{ project_id: "job-oak", date: plus(-2), summary: "Set the sample tile" }],
    punch: [{ project_id: "job-oak", title: "Sample trim is loose", status: "open" }],
  }));
  fs.rmSync(DIR, { recursive: true, force: true });
  m = new MessagesDb(path.join(DIR, "chat.db"));
  m.say(m.chat(CLIENT), { text: "PRIVATEWORDS the kitchen faucet is dripping", at: Date.now() - 3_600_000 });
});
test.afterAll(() => {
  m.close();
  restore();
});

test("josh: everything is set from Settings, and nothing is in the menu before", async ({ page }) => {
  await signIn(page, "josh");
  for (const name of ["Day", "Permits"]) await noScreen(page, name);
  await expect(page.getByTestId("pill-brief")).toHaveCount(0);
  await openSettings(page);
  await expect(page.getByTestId("setup-permits")).toContainText("Connect the permit tracker here");
  await flip(page, "ez_connector", "On");
  await (await at(page, "ez-connect")).click();
  await expect(page.getByTestId("ez-state")).toHaveText("Connected");

  await (await at(page, "permits-connect")).click(); // Google's own sign-in, the stand-in's
  await expect(page.getByTestId("permits-connection")).toContainText("Connected");
  await (await at(page, "permits-link")).fill("https://evil.example/sheet");
  await (await at(page, "permits-tab")).fill("Tracker");
  await (await at(page, "permits-save")).click();
  await expect(page.locator("form").filter({ has: page.getByTestId("permits-tab") }).getByRole("alert")).toContainText("Paste the link of the permit tracker");
  await (await at(page, "permits-link")).fill(`https://docs.google.com/spreadsheets/d/${SHEET}/edit#gid=0`);
  await (await at(page, "permits-tab")).fill("Tracker");
  await (await at(page, "permits-save")).click();
  await expect(said(page, "permits-tab")).toHaveText("Saved");

  // Each card has its own Save, there once something on it is changed, and saves nothing of another card.
  await expect(page.getByTestId("brief-save")).toHaveCount(0);
  await (await at(page, "day-morning")).fill("00:00");
  await (await at(page, "brief-save")).click();
  await expect(said(page, "day-morning")).toHaveText("Saved");
  await (await at(page, "day-weekly")).selectOption(String(new Date(`${today}T12:00:00Z`).getUTCDay()));
  await (await at(page, "weekly-save")).click();
  await expect(said(page, "day-weekly")).toHaveText("Saved");
  await (await at(page, "day-logs")).fill("00:00");
  await (await at(page, "logs-save")).click();
  await expect(said(page, "day-logs")).toHaveText("Saved");
  await (await at(page, "day-base")).fill("1 Sample Base Rd, Sample Town");
  await (await at(page, "plan-save")).click();
  await expect(said(page, "day-base")).toHaveText("Saved");
  await expect(page.getByTestId("day-morning")).toHaveValue("00:00");
  for (const k of SWITCHES.filter((x) => x !== "ez_connector")) await flip(page, k, "On");
  await expect(page.getByTestId("setup-permits")).toHaveText("Ready");
  await expect(page.getByTestId("setup-day_plan")).toHaveText("Ready");
});

test("josh: the permits, what the city says, and a site that cannot be read", async ({ page }) => {
  await signIn(page, "josh");
  await open(page, "Permits", "**/permits");
  await page.getByTestId("permits-read").click(); // the timer reads it only from 6 in the morning to 8 at night
  await expect(page.getByTestId("permits-count")).toHaveText("2");
  await expect(page.getByText("Tracker read")).toBeVisible();
  await expect(page.getByText("hunter2")).toHaveCount(0);
  await expect(page.getByText("Sample Closed")).toHaveCount(0);
  const alder = page.locator(".stop").filter({ hasText: "Sample Alder" });
  await expect(alder).toContainText("Hold: Survey missing");
  await expect(alder.getByTestId("permit-city")).toHaveAttribute("href", /^\/go\/permit\//);
  // The city is read from 7 in the morning to 8 at night; outside that it has simply not been read yet.
  const hour = Number(nowEastern(new Date()).slice(11, 13));
  if (hour >= 7 && hour < 19) {
    await untilShown(page, async () => await expect(alder.getByTestId("city-says")).toContainText("Under Review", { timeout: 1000 }));
    await expect(page.getByTestId("cities-blocked")).toContainText("the city's site turned the read down");
    fs.writeFileSync(CITY, JSON.stringify({ [PAGE]: { status: 200, body: "Status: Under Review" }, [SHUT]: { status: 200, body: "<p>Status: Issued</p>" } }));
    await page.getByTestId("city-again-permits.closedcity.example").click();
    await expect(page.locator(".stop").filter({ hasText: "Sample Cedar" }).getByTestId("city-says")).toContainText("Issued");
  } else {
    await expect(alder.getByTestId("city-says")).toContainText("not read yet");
    getDb().prepare("INSERT INTO city_sites (host, why, at) VALUES ('permits.closedcity.example', 'the city''s site turned the read down', ?)").run(nowEastern(new Date()));
    await page.reload();
    await expect(page.getByTestId("cities-blocked")).toContainText("the city's site turned the read down");
    await page.getByTestId("city-again-permits.closedcity.example").click();
    await expect(page.getByTestId("cities-blocked")).toHaveCount(0);
  }
  await open(page, "Needs you", "**/needs-you");
  await expect(page.getByText("Permit Sample Alder, B-1 has a hold: Survey missing")).toBeVisible();
});

test("josh: the day plan, the drives, a stop that can move, and the prep brief from Needs you", async ({ page }) => {
  await signIn(page, "josh");
  await open(page, "Day", "**/day");
  await untilShown(page, async () => await expect(page.getByText("All day: Sample all day")).toBeVisible({ timeout: 1000 }));
  await page.getByTestId("day-after").click();
  await page.waitForURL(`**/day?d=${tomorrow}`);
  await expect(page.getByTestId("day-before")).toBeVisible();
  const second = page.getByTestId("stop").filter({ hasText: "Second stop" });
  await untilShown(page, async () => await expect(second.getByTestId("stop-drive")).toContainText("About 20 min at", { timeout: 1000 }));
  await expect(second.getByTestId("gap-impossible")).toHaveText("Only 10 min after First stop, and the drive is about 20 min");
  await expect(second.getByTestId("stop-map")).toHaveAttribute("href", /^\/go\/map\/[a-f0-9]{16}$/);
  await second.getByTestId("stop-flexible").click();
  await expect(second.getByText("Its time can move")).toBeVisible();

  await open(page, "Needs you", "**/needs-you");
  const ready = page.locator("form").filter({ hasText: "the prep brief is ready" }).first();
  await untilShown(page, async () => await expect(ready).toBeVisible({ timeout: 1000 }));
  await expect(page.getByText("Sample Oak Kitchen: 1 daily log missing")).toBeVisible();
  await page.getByRole("link", { name: "Open the brief" }).click();
  await expect(page.getByRole("heading", { name: "Meeting at Sample Oak Kitchen" })).toBeVisible();
  await expect(page.getByTestId("prep-who")).toContainText("Sample Alder");
  await expect(page.getByTestId("prep-where")).toContainText(OAK);
  await expect(page.getByTestId("prep-punch")).toContainText("Sample trim is loose");
  await expect(page.getByTestId("prep-log")).toContainText("Set the sample tile");
  await expect(page.getByTestId("prep-messages")).toContainText("PRIVATEWORDS");
  await expect(page.getByTestId("prep-permits")).toContainText("B-1");
  await page.getByRole("link", { name: "Back to the day" }).click();
  await page.waitForURL("**/day?d=*");
});

test("josh: a punch item from the client's text, and the count on the job", async ({ page }) => {
  await signIn(page, "josh");
  await open(page, "Texts", "**/texts");
  const thread = page.getByTestId("texts-all").getByTestId("thread-p:5615550111");
  await untilShown(page, async () => await expect(thread).toBeVisible({ timeout: 1000 }));
  await thread.getByRole("link").first().click();
  await page.getByTestId("punch-open").click();
  await expect(page.getByTestId("punch-title")).toHaveValue("PRIVATEWORDS the kitchen faucet is dripping");
  await expect(page.getByTestId("punch-location")).toHaveValue("Kitchen");
  await expect(page.getByTestId("punch-job")).toHaveValue("job-oak");
  expect(called("add_punch_item")).toEqual([]); // nothing before he presses
  await page.getByTestId("punch-title").fill("Kitchen faucet drips");
  await page.getByTestId("punch-save").click();
  await expect(page.getByText("Added to Sample Oak Kitchen.")).toBeVisible();
  expect(called("add_punch_item").map((c) => c.args)).toEqual([{ project_id: "job-oak", title: "Kitchen faucet drips", location: "Kitchen" }]);
  await open(page, "Schedule", "**/schedule");
  await expect(page.getByTestId("punch-job-oak")).toHaveText("2 open");
});

test("josh: the morning brief on Home and the touch screen", async ({ page }) => {
  await signIn(page, "josh");
  await page.getByTestId("pill-brief").click();
  const brief = page.getByTestId("pill-brief-panel");
  await expect(brief.getByTestId("brief-today")).toContainText("Sample all day");
  await expect(brief.getByTestId("brief-tomorrow")).toContainText("about 20 min at");
  await expect(brief.getByTestId("brief-permits")).toContainText("hold: Survey missing");
  await expect(brief.getByTestId("brief-week")).toContainText("Second stop");
  await brief.getByTestId("brief-permits").getByRole("link").first().click();
  await page.waitForURL("**/permits");
  await open(page, "Touch screen", "**/touch");
  await expect(page.getByTestId("touch-brief-today")).toContainText("Sample all day");
  await expect(page.getByTestId("touch-brief-permits")).toContainText("B-1");
});

test("josh: a project's branch and quiet setting are saved, and a paused project says Paused", async ({ page }) => {
  await signIn(page, "josh");
  await openSettings(page);
  const last = page.locator(".builds-proj-row").last();
  await (await at(page, "proj-add")).click();
  await last.getByPlaceholder("Project name").fill("Sample paused");
  await last.getByPlaceholder("owner/repo").fill("sample-paused");
  await last.getByLabel("Main working branch").fill("develop");
  await last.getByLabel("When it goes quiet").selectOption("no");
  await (await at(page, "proj-save")).click();
  await expect(async () => {
    const list = JSON.parse((getDb().prepare("SELECT value FROM app_settings WHERE key = 'builds_projects'").get() as { value: string }).value) as Fields[];
    expect(list.at(-1)).toEqual({ name: "Sample paused", repo: "sample-paused", branch: "develop", watch: false });
  }).toPass({ timeout: 10_000 });
  getDb().prepare("INSERT INTO builds_files (repo, branch, path, content, updated_at) VALUES ('sample-paused', 'develop', 'STATE.md', 'Status: Paused', ?)").run(nowEastern(new Date()));
  await open(page, "Builds", "**/builds");
  await expect(page.getByTestId("build-paused-sample-paused")).toHaveText("Paused");
  await open(page, "Touch screen", "**/touch");
  await expect(page.getByTestId("touch-build-state-sample-paused")).toHaveText("Paused");
});

test("christine: her brief, the day, the permits and Josh's prep brief, without his messages or money", async ({ page }) => {
  addNeedsYou({ source: "manual", sourceLabel: "Test", ref: "cc17-hers", board: "christine", title: "Sample item of hers", at: nowEastern(new Date()) });
  await signIn(page, "christine");
  const board = page.getByRole("group", { name: "Board" });
  await board.getByRole("button", { name: "Christine" }).click();
  await page.getByTestId("pill-brief").click();
  const brief = page.getByTestId("pill-brief-panel");
  await expect(brief.getByTestId("brief-today")).toContainText("Hers all day");
  await expect(brief.getByTestId("brief-needs")).toContainText("Sample item of hers");
  await expect(brief).not.toContainText(/Sample all day|PRIVATEWORDS|past due|B-1/);
  await page.keyboard.press("Escape");
  await noScreen(page, "Texts"); // so no Add punch item
  await open(page, "Permits", "**/permits");
  await expect(page.getByTestId("permits-count")).toHaveText("2");
  await open(page, "Day", "**/day");
  await expect(page.getByText("All day: Hers all day")).toBeVisible();

  await board.getByRole("button", { name: "Josh" }).click();
  await open(page, "Home", "**/home");
  await page.getByTestId("pill-brief").click();
  await expect(brief.getByTestId("brief-today")).toContainText("Sample all day");
  await expect(brief).not.toContainText(/PRIVATEWORDS|past due/);
  await page.keyboard.press("Escape");
  await open(page, "Needs you", "**/needs-you");
  await page.getByRole("link", { name: "Open the brief" }).click();
  await expect(page.getByTestId("prep-punch")).toContainText("Kitchen faucet drips");
  for (const part of ["prep-messages", "prep-owed", "prep-promises"]) await expect(page.getByTestId(part)).toHaveCount(0);
  await expect(page.locator("body")).not.toContainText("PRIVATEWORDS");

  await openSettings(page);
  await (await at(page, "permits-tab")).fill("Another tab");
  await (await at(page, "permits-save")).click();
  await expect(page.locator("form").filter({ has: page.getByTestId("permits-tab") }).getByRole("alert")).toHaveText("Only Josh can change this.");
});

test("josh: switched off, the screens leave the menu", async ({ page }) => {
  await signIn(page, "josh");
  await openSettings(page);
  for (const k of [...SWITCHES].reverse()) await flip(page, k, "Off");
  for (const name of ["Day", "Permits"]) await noScreen(page, name);
  await open(page, "Home", "**/home");
  await expect(page.getByTestId("pill-brief")).toHaveCount(0);
});
