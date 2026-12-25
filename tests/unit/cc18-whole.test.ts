import fs from "node:fs";
import path from "node:path";
import { afterEach, beforeEach, expect, it, vi } from "vitest";
import { FEATURES, setSwitch, switchOn } from "../../src/lib/assistant/features";
import { listAssistantProblems } from "../../src/lib/assistant/problems";
import { tick } from "../../src/lib/assistant/ticker";
import { assistantView } from "../../src/lib/assistant/view";
import { addAccount } from "../../src/lib/audit/store";
import { ensureBuildsStub } from "../../src/lib/builds/stub";
import { getDb } from "../../src/lib/db";
import { setDay } from "../../src/lib/day/settings";
import { resetDailyCheckForTest } from "../../src/lib/ezconnector/client";
import { books, stub } from "../../src/lib/ezconnector/stub";
import { setSetting } from "../../src/lib/kanban/state";
import { nowEastern } from "../../src/lib/kanban/time";
import { stubMail } from "../../src/lib/mail/stub";
import { resetFollowupsForTest } from "../../src/lib/money/followups";
import { runNeedsAction } from "../../src/lib/needs/actions";
import { PERMIT_SHEET, setSheet } from "../../src/lib/permits/sheet";
import { oldChecks } from "../../src/lib/personal/checks";
import { applyListOp, sharedLists } from "../../src/lib/personal/lists";
import { listPackages, resetPackagesForTest } from "../../src/lib/personal/packages";
import { saveReminder } from "../../src/lib/personal/reminders";
import { setDeliveryPerson } from "../../src/lib/sweep/land";
import { scriptRuns } from "../../src/lib/texts/script";
import { touchView } from "../../src/lib/touch/view";
import { CallsDb } from "../fixtures/messages-db";
import { cities, setUpDay } from "./day-kit";
import { all as receipts, JOBS, paper, setUpReceipts } from "./receipts-kit";
import { CALS, CLIENT, connectGoogle, DAY, E, event, kit, mail, moveTo, needs, now, prompts, START, tearDown, text, time, toOthers, toSelf, workEvents } from "./sweep-kit";

// CC18 checks 4 and 5: one invented day from 5 AM to 10 PM with every feature on, and the same day with every
// switch off. The app's own timer does everything; nothing is called by hand but the buttons.

const D = "2026-12-02"; // a Wednesday
const TRACKER = "sheet-tracker-0000000001";
const SELF_TESTED = ["selftest_report_junk", "selftest_report_voicemail"];
let web: ReturnType<typeof vi.fn>;
let calls_: CallsDb;
let arrivals: Record<string, () => unknown>;
const calls = () => getDb().prepare("SELECT feature, started_by, outcome FROM claude_calls ORDER BY id").all() as { feature: string; started_by: string; outcome: string }[];
const items = (source: string) => needs().filter((i) => i.source === source);
// Its own folder, since the maps stand-in and Claude's would share one answers file.
const asked = (): string[] => {
  const f = path.join(process.env.CC_DRIVE_FIXTURE!, "calls.jsonl");
  return fs.existsSync(f) ? fs.readFileSync(f, "utf8").trim().split("\n") : [];
};
const switchAll = (on: boolean) => FEATURES.forEach((f) => setSwitch(f.key, on));

beforeEach(async () => {
  await setUpReceipts();
  await setUpDay();
  books().projects = structuredClone(JOBS).map((p, i) => ({ ...p, client: i ? p.client : { id: "c1", name: "Sample Alder", mobile: "(561) 555-0111" } }));
  resetFollowupsForTest();
  resetPackagesForTest();
  resetDailyCheckForTest();
  process.env.CC_DRIVE_FIXTURE = fs.mkdtempSync(path.join(kit.dir, "maps-"));
  cities({});
  ensureBuildsStub();
  web = vi.fn(() => Promise.reject(new Error("no outside call in a test")));
  vi.stubGlobal("fetch", web);
  for (const k of SELF_TESTED) setSetting(k, JSON.stringify({ at: nowEastern(), ok: true, why: "", macos: "27.0" }));
  setDeliveryPerson("Sample Helper");
  connectGoogle(PERMIT_SHEET);
  setSheet(`https://docs.google.com/spreadsheets/d/${TRACKER}/edit`, "Tracker");
  stubMail().sheets[TRACKER] = { Tracker: [["Client", "Address", "Permit #", "Stage", "Next action", "Due"], ["Sample Alder", "14 Sample Oak St", "B-1", "In review", "Call the city", "2026-12-04"]] };
  addAccount({ name: "Sample card", kind: "card", last4: "1111", cards: "" });
  event(CALS.work, "Sample visit", `${D}T10:00`, `${D}T11:00`, { location: "14 Sample Oak St, Sample Town" });

  // What comes in, each at its own time.
  calls_ = new CallsDb(process.env.CC_CALLS_DB!);
  arrivals = {
    "07:30": () => text(CLIENT, "Is the vanity still coming at 9?", { mine: true, at: Date.now() }),
    "08:00": () => text(CLIENT, "Vanity comes Friday at 9", { at: Date.now() }),
    "09:00": () => mail({ subject: "Price", body: "Can you add a shelf in the pantry?", at: Date.now() }),
    "09:30": () => mail({ from: "Sample Tile Supply <no-reply@store.example>", subject: "Your receipt", body: paper({ po: "S-101", date: "12/02/2026" }), at: Date.now() }),
    "10:10": () => mail({ from: "Sample Tools <orders@tools.example>", subject: "Your order ST-10441 has shipped", body: "UPS tracking number 1Z999AA10123456784. Estimated delivery: December 4, 2026", at: Date.now() }),
    "13:10": () => {
      calls_.call(CLIENT, Date.now());
      kit.v.leave(CLIENT, "Please call me about the paint", Date.now());
    },
    "14:00": () => mail({ from: "Sample Air <no-reply@air.example>", subject: "Your flight confirmation SMPL12", body: "Josh Sample. Confirmation code SMPL12. Sample Air 410 to Sample City December 18, 2026 8:15 AM", at: Date.now() }),
  };
  books().receivables = [{ client_name: "Sample Birch", invoice_number: "INV-3", due_date: "2026-10-15", balance_due: 2500, project_name: "Harbor Test North" }];
  books().estimates = [];
  books().missingLogs = [{ project_id: "job-pine", project_name: "Pinewood Sample", dates: ["2026-12-01"] }];
  const flight = { kind: "flight", status: "booked", code: "SMPL12", name: "Sample Air 410", from: "", to: "Sample City", address: "", traveler: "Josh Sample", start_date: "2026-12-18", start_time: "08:15", end_date: "2026-12-18", end_time: null };
  fs.writeFileSync(path.join(kit.dir, "answers.json"), JSON.stringify({
    conversations: {
      Vanity: { times: [time({ what: "Vanity delivery", kind: "delivery", start: "09:00", end: "11:00" })] },
      shelf: { asks: "Wants a shelf in the pantry", needs_reply: true, reply_kind: "answer", draft: "I will price it", extra_work: "change_order" },
      paint: { asks: "Wants a call about the paint", needs_reply: true, reply_kind: "answer", draft: "I will call you" },
    },
    travel: { SMPL12: [flight] },
    text: "Sample words",
  }));
  saveReminder(null, { title: "Sample water bill", area: "personal", board: "josh", who: "josh", repeat: { kind: "every", n: 1, unit: "month" }, due: D, lead: 0, notes: "", link: "", cents: null }, "josh");
  applyListOp({ op: "add", list: sharedLists()[0].id, key: "key-000001", text: "Sample milk" } as never, "josh");
  stub().requests = [];
  stub().calls = [];
  books().log = [];
  stubMail().requests = [];
  scriptRuns().length = 0;
});
afterEach(() => {
  calls_.close();
  vi.unstubAllGlobals();
  tearDown();
});

// The timer runs every 30 seconds in the app; every 10 minutes is as often as anything here looks.
async function wholeDay(): Promise<void> {
  for (let m = 5 * 60; m <= 22 * 60; m += 10) {
    const hhmm = `${String(Math.floor(m / 60)).padStart(2, "0")}:${String(m % 60).padStart(2, "0")}`;
    moveTo(E(`${D}T${hhmm}`));
    arrivals[hhmm]?.();
    await tick(now());
  }
}

it("a whole day with every feature on: 2 Claude calls from the sweeps, and 1 more when he presses Prepare it", async () => {
  moveTo(new Date(START.getTime() - DAY)); // switched on the day before
  switchAll(true);
  expect(FEATURES.filter((f) => !switchOn(f.key))).toEqual([]);
  await wholeDay();

  const swept = calls();
  console.log(`Claude calls in the day: ${swept.length}. Real outside calls: ${web.mock.calls.length}. Texts to clients: ${toOthers().length}.`);
  expect(swept.length).toBeLessThanOrEqual(2);
  expect(swept.map((c) => c.outcome)).toEqual(swept.map(() => "ok"));
  expect(prompts().length).toBe(swept.length);
  expect(web).not.toHaveBeenCalled();
  expect(listAssistantProblems()).toEqual([]);

  // Each thing that came in was dealt with.
  const made = stub().calls.filter((c) => c.name === "create_appointment");
  expect(made.map((c) => c.args.title)).toEqual(["Vanity delivery"]);
  expect(workEvents().filter((e) => e.summary.includes("Vanity delivery")).length).toBe(1);
  expect(receipts().length).toBe(1);
  expect(listPackages(now()).map((p) => p.store)).toEqual(["Sample Tools"]);
  for (const source of ["overdue_invoices", "crew_check", "missing_logs", "permits", "reminder", "trip"]) expect(items(source).length, source).toBeGreaterThan(0);
  expect(needs().some((i) => i.title.includes("shelf") || i.detail.includes("shelf"))).toBe(true);
  expect(toSelf().filter((t) => t.includes("crew schedule")).length).toBe(1);
  expect(asked().length).toBeGreaterThan(0); // the drive to the 10:00 visit
  expect(toOthers()).toEqual([]); // nothing to a client without his yes
  expect(books().expenses).toEqual([]); // and no money record
  expect(stubMail().sent.every((raw) => /^To: josh@work\.example$/m.test(raw.replace(/\r/g, "")))).toBe(true);
  expect(stubMail().drafts).toEqual([]);
  const crew = oldChecks().filter((c) => c.state === "counting" && c.days === 1).map((c) => c.key);
  expect(crew).toEqual(["receipts", "calendar", "waiting", "morning", "weekly", "crew", "builds"]);

  // The buttons. Prepare it asks Claude once; an invoice reminder is written by code.
  const prepare = needs().find((i) => i.actions.some((a) => "run" in a && a.run === "sweep-prepare"))!;
  await runNeedsAction(prepare.id, "sweep-prepare", "josh");
  await runNeedsAction(items("overdue_invoices")[0].id, "money-draft", "josh");
  expect(calls().length).toBe(swept.length + 1);
  expect(stubMail().drafts.length).toBe(0); // EZ Binder has no address for that client, so the words are on the item
  expect(web).not.toHaveBeenCalled();
}, 300_000);

it("the same day with every switch off: nothing is asked of anybody and nothing is written", async () => {
  switchAll(false);
  const dump = () => Object.fromEntries((getDb().prepare("SELECT name FROM sqlite_master WHERE type = 'table'").all() as { name: string }[]).map((t) => [t.name, getDb().prepare(`SELECT * FROM "${t.name}"`).all()]));
  const before = dump();
  await wholeDay();
  const quiet = () => ({ web: web.mock.calls.length, claude: prompts().length, messages: scriptRuns().length, google: stubMail().requests.length, ezb: stub().requests.length, maps: asked().length });
  expect(quiet()).toEqual({ web: 0, claude: 0, messages: 0, google: 0, ezb: 0, maps: 0 });
  // The one exception: message words 30 days old are deleted whatever is on, and the day of it is noted.
  getDb().prepare("DELETE FROM app_settings WHERE key = 'sweep_tidied'").run();
  expect(dump()).toEqual(before);
  // Looking at the screens starts nothing either.
  assistantView(now());
  expect(touchView(now(), 3, "josh").lists).toBe(false);
  expect(quiet()).toEqual({ web: 0, claude: 0, messages: 0, google: 0, ezb: 0, maps: 0 });

  // The control: the counters do count.
  switchAll(true);
  event(CALS.work, "Another visit", "2026-12-03T14:00", "2026-12-03T15:00", { location: "14 Sample Oak St, Sample Town" });
  moveTo(E("2026-12-03T12:00"));
  await tick(now());
  const loud = quiet();
  for (const k of ["claude", "messages", "google", "ezb", "maps"] as const) expect(loud[k], k).toBeGreaterThan(0);
}, 300_000);
