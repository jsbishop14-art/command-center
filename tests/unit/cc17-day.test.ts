import fs from "node:fs";
import path from "node:path";
import { afterEach, beforeEach, describe, expect, it } from "vitest";
import { getDb } from "../../src/lib/db";
import { setSwitch } from "../../src/lib/assistant/features";
import { listAssistantProblems } from "../../src/lib/assistant/problems";
import { setSweepSchedule } from "../../src/lib/assistant/settings";
import { gather, prepBrief, prepTick, PREP_SOURCE } from "../../src/lib/day/facts";
import { briefReady, briefWords, morningBrief, morningTick, recapLines, type Section } from "../../src/lib/day/briefs";
import { drivesTick } from "../../src/lib/day/drives";
import { askDrive } from "../../src/lib/day/maps";
import { dayPlan, driveWords } from "../../src/lib/day/plan";
import { setDay } from "../../src/lib/day/settings";
import { isAddress, setFlexible, stopsBetween, syncDay } from "../../src/lib/day/stops";
import { dayTick } from "../../src/lib/day/tick";
import { books, stub } from "../../src/lib/ezconnector/stub";
import { saveWeather, getZip } from "../../src/lib/feeds/store";
import { deleteBundle } from "../../src/lib/feeds/google";
import { addCard } from "../../src/lib/kanban/actions-layer";
import { setSetting } from "../../src/lib/kanban/state";
import { nowEastern } from "../../src/lib/kanban/time";
import { realAddress } from "../../src/lib/links";
import { stubMail } from "../../src/lib/mail/stub";
import { addNeedsYou, finishNeedsYou } from "../../src/lib/needs/store";
import { makeSummary } from "../../src/lib/sweep/summary";
import { touchView } from "../../src/lib/touch/view";
import { asked, BASE, drives, FAR, from, OAK, PINE, setUpDay, stopNamed } from "./day-kit";
import { asks, CALS, CLIENT, DAY, E, event, HOUR, kit, later, moveTo, MIN, now, rawMail, setAnswers, sweep, tearDown, text } from "./sweep-kit";

// CC17 checks 3, 4, 5 and the data side of 7. The maps helper is a stand-in: no test asks Apple.

const D = "2026-12-03";
const ev = (title: string, a: string, b: string, location?: string, cal = CALS.work, over = {}) => event(cal, title, `${D}T${a}`, `${D}T${b}`, { ...(location ? { location } : {}), ...over });
const at = async (t: string, d = D) => {
  moveTo(E(`${d}T${t}`));
  await syncDay(now());
};
const settle = async () => {
  for (let i = 0; i < 6; i++) await drivesTick(now());
};
const plan = (owner: "josh" | "christine" = "josh") => dayPlan(owner, D);
const words = (s: Section[], key?: string) => s.filter((x) => !key || x.key === key).flatMap((x) => x.lines.map((l) => l.text)).join("\n");

const owe = () => {
  setSwitch("overdue_invoices", true);
  setSetting("money_overdue_invoices", JSON.stringify([{ client: "Sample Alder", email: "", what: "Invoice 9", project: "Sample Oak Kitchen", cents: 123400, date: "2026-11-20", days: 13 }]));
};

beforeEach(() => setUpDay("day_plan", "prep_brief", "morning_brief"));
afterEach(tearDown);

describe("drive times (check 3)", () => {
  it("normal: the time asked for is the departure time, and Leave by has the cushion", async () => {
    drives({ "": { ok: true, minutes: 35 } });
    ev("Site visit", "09:00", "10:00", OAK);
    await at("06:00");
    await settle();
    const [a] = asked();
    expect([a.from, a.to]).toEqual([BASE, OAK]);
    expect(a.depart * 1000).toBe(E(`${D}T08:20`).getTime()); // 9:00 less a first guess of 30 minutes and the cushion
    expect(driveWords(plan().stops[0])).toBe("about 35 min at 8:20 AM, leave by 8:15 AM");
    setDay({ cushion: 20 });
    expect(driveWords(plan().stops[0])).toContain("leave by 8:05 AM");
  });
  it("asked when set, that morning and 90 minutes before, and never in between", async () => {
    ev("Site visit", "09:00", "10:00", OAK);
    await at("15:00", "2026-12-02");
    const n: number[] = [];
    for (const [t, d] of [["15:00", "2026-12-02"], ["18:00", "2026-12-02"], ["05:44", D], ["05:45", D], ["07:00", D], ["07:30", D], ["08:40", D], ["09:30", D]]) {
      moveTo(E(`${d}T${t}`));
      await settle();
      n.push(asked().length);
    }
    expect(n).toEqual([1, 1, 1, 2, 2, 3, 3, 3]);
  });
  it("limited: nothing at all is asked for 15 minutes, then 30, then it works", async () => {
    drives({ "": { ok: false, why: "limited" } });
    ev("A", "15:00", "16:00", OAK);
    ev("B", "17:00", "18:00", PINE);
    await at("08:00");
    await settle();
    expect(asked().length).toBe(1);
    expect(driveWords(plan().stops[0])).toBe("drive time not in yet");
    later(16 * MIN);
    await settle();
    expect(asked().length).toBe(2);
    later(16 * MIN);
    await settle();
    expect(asked().length).toBe(2);
    drives({});
    later(15 * MIN);
    await settle();
    expect(asked().length).toBe(4);
    expect(driveWords(plan().stops[0])).toContain("about 20 min");
  });
  it("no route and an address Maps does not know: said once with a map link, no guess, not asked again", async () => {
    drives({ [`> ${OAK}`]: { ok: false, why: "no_route" }, [`> ${PINE}`]: { ok: false, why: "bad_address" } });
    ev("A", "15:00", "16:00", OAK);
    ev("B", "17:00", "18:00", PINE);
    await at("08:00");
    await settle();
    later(HOUR);
    await settle();
    expect(asked().length).toBe(2);
    const [a, b] = plan().stops;
    expect([driveWords(a), driveWords(b)]).toEqual(["no drive time: Maps found no way to drive there", "no drive time: Maps does not know this address"]);
    expect([a.leaveBy, b.leaveBy]).toEqual([null, null]);
    expect(realAddress({ to: "map", id: a.ref })).toBe(`https://maps.apple.com/?daddr=${encodeURIComponent(OAK)}&dirflg=d`);
  });
  it("slow or broken: tried three times, and an earlier answer still stands", async () => {
    process.env.CC_DRIVE_WAIT_MS = "300";
    ev("A", "15:00", "16:00", OAK);
    await at("08:00", "2026-12-02");
    process.env.CC_DRIVE_WAIT_MS = "5000";
    await settle();
    expect(asked().length).toBe(1);
    drives({ "": { raw: "not json" } });
    moveTo(E(`${D}T08:00`));
    for (let i = 0; i < 8; i++) {
      await settle();
      later(11 * MIN);
    }
    expect(asked().length).toBe(4);
    expect(driveWords(plan().stops[0])).toContain("about 20 min");
    process.env.CC_DRIVE_WAIT_MS = "300";
    drives({ "": { ok: true, minutes: 9, sleep: 3 } });
    expect(await askDrive(BASE, OAK, now())).toEqual({ ok: false, why: "slow" });
    delete process.env.CC_DRIVE_WAIT_MS;
  });
  it("without the stand-in named, a test or build session starts no helper", async () => {
    delete process.env.CC_DRIVE_HELPER;
    expect(await askDrive(BASE, OAK, now())).toEqual({ ok: false, why: "failed" });
  });
  it("switched off nothing is asked; a call, a room and a passed stop are not driven", async () => {
    ev("Call about tile", "15:00", "15:30", "Zoom https://zoom.example/1");
    ev("Team", "16:00", "16:30", "Meeting room");
    ev("Early", "07:00", "07:30", OAK);
    await at("08:00");
    await settle();
    expect(asked()).toEqual([]);
    ev("Site", "17:00", "17:30", PINE);
    await at("08:01");
    setSwitch("day_plan", false);
    await settle();
    expect(asked()).toEqual([]);
    expect(["14 Sample Oak St", "City Hall, Sample Town", "Room 4", "zoom.us/j/1", "Office"].map(isAddress)).toEqual([true, true, false, false, false]);
  });
});

describe("the day plan (check 4)", () => {
  it("two calendars in one order, the same event on both once, and hers apart", async () => {
    ev("Second", "13:00", "14:00", PINE, CALS.personal);
    ev("First", "09:00", "10:00", OAK);
    ev("Both", "15:00", "15:30");
    ev("Both", "15:00", "15:30", undefined, CALS.personal);
    ev("Hers", "11:00", "12:00", FAR, CALS.hers);
    await at("06:00");
    await settle();
    expect(plan().stops.map((s) => s.title)).toEqual(["First", "Second", "Both"]);
    expect(plan("christine").stops.map((s) => s.title)).toEqual(["Hers"]);
    expect(asked().map((a) => [a.from, a.to])).toContainEqual([OAK, PINE]); // from the stop before, not from home
    expect(driveWords(plan().stops[2])).toBe("no address");
  });
  it("tight, impossible and overlapping gaps are each said", async () => {
    drives({ [`${OAK} > ${PINE}`]: { ok: true, minutes: 25 }, [`${PINE} > ${FAR}`]: { ok: true, minutes: 50 } });
    ev("One", "09:00", "10:00", OAK);
    ev("Two", "10:30", "11:00", PINE);
    ev("Three", "11:30", "12:00", FAR);
    ev("Four", "11:45", "12:30");
    ev("Five", "14:00", "15:00", FAR);
    await at("06:00");
    await settle();
    expect(plan().stops.map((s) => [s.gap, s.note])).toEqual([
      [null, ""],
      ["tight", "Tight: 30 min after One for a drive of about 25 min"],
      ["impossible", "Only 30 min after Two, and the drive is about 50 min"],
      ["impossible", "Overlaps Three"],
      [null, ""],
    ]);
  });
  it("a job named in the title gives its address", async () => {
    ev("Walkthrough at Pinewood Sample with the owner", "09:00", "10:00");
    await at("06:00");
    expect(plan().stops[0]).toMatchObject({ jobId: "job-pine", address: PINE });
  });
  it("an order that drives less is suggested only when a time can move, and nothing is moved", async () => {
    drives({ [`${BASE} > ${PINE}`]: { ok: true, minutes: 10 }, [`${BASE} > ${FAR}`]: { ok: true, minutes: 60 }, [`${PINE} > ${FAR}`]: { ok: true, minutes: 55 }, [`${FAR} > ${PINE}`]: { ok: true, minutes: 55 }, [`${PINE} > ${OAK}`]: { ok: true, minutes: 10 }, [`${OAK} > ${PINE}`]: { ok: true, minutes: 10 }, [`${FAR} > ${OAK}`]: { ok: true, minutes: 60 }, [`${OAK} > ${FAR}`]: { ok: true, minutes: 60 } });
    ev("Near one", "09:00", "10:00", PINE);
    ev("Far one", "11:30", "12:00", FAR);
    ev("Near two", "14:00", "14:30", OAK);
    await at("06:00");
    await settle();
    expect(plan().better).toBeNull();
    const before = JSON.stringify(stubMail().events);
    setFlexible(plan().stops[2].ref, true, now());
    await settle();
    expect(plan().better).toEqual({ order: ["Near two", "Near one", "Far one"], saves: 40 }); // after Near one it would make him late for Far one
    expect(JSON.stringify(stubMail().events)).toBe(before);
    expect(stubMail().requests.filter((r) => /^(POST|PATCH|PUT|DELETE)/.test(r))).toEqual([]);
    setFlexible(plan().stops[2].ref, false, now());
    expect(plan().better).toBeNull();
    expect(setFlexible("nothing", true)).toBe(false);
  });
  it("Google not answering keeps what was read", async () => {
    ev("One", "09:00", "10:00", OAK);
    await at("06:00");
    stubMail().fail = "calendars";
    await at("07:00");
    expect(plan().stops.length).toBe(1);
  });
});

describe("the prep brief", () => {
  const WHEN = async () => {
    ev("Meeting at Sample Oak Kitchen", "14:00", "15:00", OAK, CALS.work, { attendees: [{ email: "a@b.example" }] });
    books().punch = [{ project_id: "job-oak", title: "Faucet drips", location: "Kitchen", status: "open" }];
    books().logs = [{ project_id: "job-oak", date: "2026-12-01", summary: "Set tile" }, { project_id: "job-oak", date: "2026-11-30", summary: "Older" }];
  };
  it("is ready an hour before, once, and gone when the meeting starts", async () => {
    await WHEN();
    await at("12:59");
    await prepTick(now());
    expect(from(PREP_SOURCE)).toEqual([]);
    await at("13:00");
    await prepTick(now());
    await prepTick(now());
    expect(from(PREP_SOURCE).map((i) => i.title)).toEqual(["2:00 PM Meeting at Sample Oak Kitchen: the prep brief is ready"]);
    await at("14:00");
    await prepTick(now());
    expect(from(PREP_SOURCE)).toEqual([]);
  });
  it("Josh sees everything; Christine sees no messages, money or promises", async () => {
    setAnswers({ "PRIVATEWORDS": { promises: [{ what: "send the PRIVATEPROMISE sheet", date: "2026-12-05" }] } });
    text(CLIENT, "PRIVATEWORDS about the tile, I'll send it", { mine: true });
    await sweep();
    await WHEN();
    const s = await stopNamed("Meeting at Sample Oak Kitchen");
    owe();
    const his = (await prepBrief(s.ref, "josh", now()))!;
    expect(his).toMatchObject({ who: ["Sample Alder"], punch: ["Faucet drips, Kitchen"], log: { date: "2026-12-01", words: "Set tile" }, owed: ["Invoice 9: $1,234.00, due Fri Nov 20"] });
    expect(JSON.stringify(his.messages)).toContain("PRIVATEWORDS");
    expect(JSON.stringify(his.promises)).toContain("PRIVATEPROMISE");
    const hers = (await prepBrief(s.ref, "christine", now()))!;
    expect([hers.messages, hers.owed, hers.promises]).toEqual([null, null, null]);
    expect(JSON.stringify(hers)).not.toMatch(/PRIVATE|1,234/);
    expect(hers.punch).toEqual(["Faucet drips, Kitchen"]);
    expect(JSON.stringify(getDb().prepare("SELECT * FROM day_briefs").all())).not.toMatch(/PRIVATE|1,234/); // never kept
  });
  it.each(["EZ Binder", "Messages", "a job", "everything on the calendar"])("builds with %s missing", async (gone) => {
    await WHEN();
    if (gone === "a job") ev("Plain meeting", "16:00", "17:00", undefined, CALS.work, { attendees: [{ email: "a@b.example" }] });
    const s = await stopNamed(gone === "a job" ? "Plain meeting" : "Meeting at Sample Oak Kitchen");
    if (gone === "EZ Binder") stub().down = true;
    if (gone === "Messages") process.env.CC_MESSAGES_DB = path.join(kit.dir, "none.db");
    if (gone === "everything on the calendar") getDb().prepare("DELETE FROM day_events").run();
    const p = await prepBrief(s.ref, "josh", now());
    if (gone === "everything on the calendar") return expect(p).toBeNull();
    expect(p!.stop.title).toBe(s.title);
    if (gone === "EZ Binder") expect([p!.punch, p!.logRead]).toEqual([null, false]);
    if (gone === "a job") expect([p!.job, p!.who]).toEqual([null, []]);
  });
  it("a card number in a daily log is masked before it is kept", async () => {
    await WHEN();
    books().logs = [{ project_id: "job-oak", date: "2026-12-01", summary: "Paid with 4111 1111 1111 1111" }];
    expect(JSON.stringify(await gather(await stopNamed("Meeting at Sample Oak Kitchen"), now()))).not.toContain("4111 1111");
  });
});

describe("the morning brief, the weekly preview and the recap (check 5)", () => {
  const full = async () => {
    ev("Site visit", "09:00", "10:00", OAK);
    event(CALS.work, "Next day", "2026-12-04T10:00", "2026-12-04T11:00");
    addCard("josh", { title: "Order tile", stage: "next", boards: ["josh"], area: "business", due: D }, { at: nowEastern(now()) });
    addNeedsYou({ source: "manual", sourceLabel: "Test", ref: "1", title: "Older thing", at: "2026-11-20T09:00:00-05:00" });
    saveWeather({ zip: getZip(), tempF: 70, hiF: 80, loF: 60, rainPct: 10, conditions: "Sunny", requestUrl: "", fetchedAt: `${D}T06:00:00-05:00` });
    owe();
    getDb().prepare("INSERT INTO permits (key, client, address, number, stage, hold, waiting_on, next_action, due, expires, link, at) VALUES ('k', 'Sample Alder', '', 'B-1', 'Review', '', '', 'Call', '2026-12-05', NULL, '', ?)").run(nowEastern(now()));
    setSwitch("permits", true);
  };
  it("at 6:30 AM, on Home, by email once, with every section", async () => {
    await full();
    moveTo(E(`${D}T06:29`));
    expect(briefReady(now())).toBe(false);
    await morningTick(now());
    expect(stubMail().sent).toEqual([]);
    moveTo(E(`${D}T06:30`));
    await syncDay(now());
    await settle();
    await morningTick(now());
    await morningTick(now());
    expect(stubMail().sent.length).toBe(1);
    const mail = rawMail(stubMail().sent[0]);
    expect(mail.head).toContain("To: josh@work.example");
    for (const w of ["9:00 AM Site visit, " + OAK + ": about 20 min", "Next day", "Order tile", "Older thing (13 days)", "$1,234.00 past due on 1 invoice", "Sample Alder, B-1: Call due Sat Dec 5", "Sunny"]) expect(mail.body).toContain(w);
    expect(morningBrief("josh", "josh", now()).map((s) => s.key)).toEqual(["today", "tomorrow", "due", "needs", "money", "permits", "weather"]);
  });
  const SOURCES: [string, () => void, string][] = [
    ["the calendars", () => getDb().prepare("DELETE FROM day_events").run(), "today"],
    ["Needs you", () => setSwitch("needs_you", false), "needs"],
    ["the cards", () => fs.rmSync(process.env.CC_KANBAN_DIR!, { recursive: true, force: true }), "due"],
    ["the money", () => setSetting("money_overdue_invoices", "not json"), "money"],
    ["the permits", () => getDb().prepare("DELETE FROM permits").run(), "permits"],
    ["the weather", () => getDb().exec("DELETE FROM weather_readings"), "weather"],
    ["the drive times", () => getDb().exec("DROP TABLE drive_times"), "tomorrow"],
  ];
  it.each(SOURCES)("still builds without %s, and leaves only what needs it out", async (_n, remove, key) => {
    await full();
    moveTo(E(`${D}T07:00`));
    await syncDay(now());
    const before = morningBrief("josh", "josh", now()).map((s) => s.key);
    expect(before).toContain(key);
    remove();
    const after = morningBrief("josh", "josh", now()).map((s) => s.key);
    expect(after.length).toBeGreaterThan(0);
    if (key !== "tomorrow") expect(after).not.toContain(key);
    for (const k of ["needs", "weather"].filter((k) => k !== key)) expect(after).toContain(k);
    expect(briefWords(morningBrief("josh", "josh", now()))).not.toMatch(/undefined|null|NaN/);
  });
  it("with nothing at all there is no email", async () => {
    getDb().exec("DELETE FROM weather_readings");
    for (const slug of ["josh_work", "josh_personal", "christine"]) deleteBundle({ kind: "calendar", slug });
    setSwitch("needs_you", false);
    expect(morningBrief("josh", "josh", now())).toEqual([]);
  });
  it("without permission to send, a Problem says so; after noon none goes; Gmail failing is not repeated", async () => {
    await full();
    moveTo(E(`${D}T12:01`));
    await morningTick(now());
    expect([stubMail().sent.length, listAssistantProblems().length]).toEqual([0, 0]);
    moveTo(E("2026-12-04T06:31"));
    stubMail().fail = "messages/send";
    await morningTick(now());
    stubMail().fail = null;
    await morningTick(now());
    expect(stubMail().sent).toEqual([]);
    expect(listAssistantProblems().find((p) => p.key === "day:mail")!.reason).toContain("was not emailed");
    later(DAY);
    await morningTick(now());
    expect(stubMail().sent.length).toBe(1);
    expect(listAssistantProblems().some((p) => p.key === "day:mail")).toBe(false);
  });
  it("the weekly preview is in Monday's brief only: the week, overlaps, the oldest items", async () => {
    setSwitch("weekly_preview", true);
    event(CALS.work, "Mon job", "2026-12-07T09:00", "2026-12-07T11:00");
    event(CALS.work, "Clash", "2026-12-07T10:00", "2026-12-07T12:00");
    event(CALS.work, "Thu job", "2026-12-10T09:00", "2026-12-10T10:00");
    addNeedsYou({ source: "manual", sourceLabel: "Test", ref: "1", title: "Older thing", at: "2026-11-20T09:00:00-05:00" });
    await at("07:00", "2026-12-06");
    expect(morningBrief("josh", "josh", now()).some((s) => s.key === "week")).toBe(false);
    await at("07:00", "2026-12-07");
    const b = morningBrief("josh", "josh", now());
    expect(words(b, "week").split("\n")).toEqual(["Mon Dec 7: 9:00 AM Mon job; 10:00 AM Clash", "Thu Dec 10: 9:00 AM Thu job", "Overlap on Mon Dec 7: 9:00 AM Mon job and 10:00 AM Clash"]);
    expect(words(b, "oldest")).toBe("Older thing (17 days)");
    setSwitch("weekly_preview", false);
    expect(morningBrief("josh", "josh", now()).some((s) => s.key === "week")).toBe(false);
  });
  it("Christine's brief has her items and the shared ones, never his, his messages or money; the touch screen the same", async () => {
    await full();
    setAnswers({ PRIVATEWORDS: asks("PRIVATEWORDS question") });
    text(CLIENT, "PRIVATEWORDS?");
    await sweep();
    addNeedsYou({ source: "manual", sourceLabel: "Test", ref: "2", board: "christine", title: "Hers to do", at: nowEastern(now()) });
    addNeedsYou({ source: "manual", sourceLabel: "Test", ref: "3", board: "bishops", title: "Shared to do", at: nowEastern(now()) });
    ev("Her thing", "11:00", "12:00", undefined, CALS.hers);
    await at("07:00");
    expect(words(morningBrief("josh", "josh", now()))).toContain("PRIVATEWORDS"); // the control
    const hers = words(morningBrief("christine", "christine", now()));
    expect(hers).toMatch(/Her thing[\s\S]*Hers to do[\s\S]*Shared to do/);
    expect(hers).not.toMatch(/PRIVATE|1,234|Site visit|Older thing|B-1/);
    expect(words(morningBrief("josh", "christine", now()))).not.toMatch(/PRIVATE|1,234/);
    const wall = touchView(now(), 3, "josh").boards;
    expect(JSON.stringify([wall.josh.brief, wall.christine.brief])).not.toMatch(/PRIVATE|1,234/);
    expect(words(wall.josh.brief)).toContain("Site visit");
    expect(wall.bishops.brief).toEqual([]);
  });
  it("the recap is in the last summary of the day only: handled, still open, tomorrow", async () => {
    for (const f of ["daily_recap", "sweep_schedule"]) setSwitch(f, true);
    setSweepSchedule({ days: [0, 1, 2, 3, 4, 5, 6], times: ["08:00", "17:00"] });
    addNeedsYou({ source: "manual", sourceLabel: "Test", ref: "1", title: "Done thing", at: nowEastern(now()) });
    finishNeedsYou(from("manual")[0].id, "josh");
    addNeedsYou({ source: "manual", sourceLabel: "Test", ref: "2", title: "Open thing", at: nowEastern(now()) });
    ev("Tomorrow first", "09:00", "10:00");
    await syncDay(now());
    expect(recapLines(now())).toEqual(["Handled today: 1", "- Done thing", "Still open: 1", "- Open thing (today)", "Tomorrow", "- 9:00 AM Tomorrow first"]);
    const recaps = () => (getDb().prepare("SELECT count(*) AS n FROM sweep_summaries WHERE recap = 1").get() as { n: number }).n;
    moveTo(E("2026-12-02T16:00"));
    makeSummary(now());
    expect(recaps()).toBe(0);
    moveTo(E("2026-12-02T17:01"));
    makeSummary(now());
    makeSummary(now());
    expect(recaps()).toBe(1);
  });
});

it("every switch off: the timer reads no calendar, asks no maps and sends nothing", async () => {
  for (const f of ["day_plan", "prep_brief", "morning_brief"]) setSwitch(f, false);
  ev("Site", "09:00", "10:00", OAK);
  stubMail().requests = [];
  moveTo(E(`${D}T07:00`));
  await dayTick(now());
  expect([stubMail().requests, asked(), stubMail().sent]).toEqual([[], [], []]);
  setSwitch("day_plan", true); // the control
  await dayTick(now());
  expect(asked().length).toBe(1);
  expect(stopsBetween("josh", D, D).length).toBe(1);
});

describe("nothing here asks Claude (check 5)", () => {
  const REPO = path.resolve(__dirname, "../..");
  const mine = ["src/lib/day", "src/lib/jobs", "src/lib/permits"].flatMap((d) => fs.readdirSync(path.join(REPO, d)).map((f) => `${d}/${f}`)).concat("src/lib/builds/live.ts", "src/lib/builds/stalled.ts");
  const claude = /@\/lib\/claude\/(?!models|usage)|claude\/run|anthropic|CC_CLAUDE_BIN|sweep\/claude/i;
  it.each(mine)("%s", (f) => expect(fs.readFileSync(path.join(REPO, f), "utf8")).not.toMatch(claude));
  it("the control: the file that does ask is caught", () => expect(fs.readFileSync(path.join(REPO, "src/lib/sweep/claude.ts"), "utf8")).toMatch(claude));
  it("and a whole day of the timers starts no Claude run", async () => {
    ev("Site", "09:00", "10:00", OAK);
    for (const t of ["05:45", "06:30", "08:05", "13:00"]) {
      moveTo(E(`${D}T${t}`));
      await dayTick(now());
    }
    expect(fs.readdirSync(kit.dir).filter((f) => f.startsWith("prompt-"))).toEqual([]);
  });
});
