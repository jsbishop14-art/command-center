import { afterEach, beforeEach, describe, expect, it } from "vitest";
import { setSwitch } from "../../src/lib/assistant/features";
import { getDb } from "../../src/lib/db";
import { syncDay } from "../../src/lib/day/stops";
import { books, stub } from "../../src/lib/ezconnector/stub";
import { runRefresh } from "../../src/lib/feeds/refresh";
import { deleteBundle } from "../../src/lib/feeds/google";
import { stubMail } from "../../src/lib/mail/stub";
import { moment, readEzWeek, resetWeekForTest, scheduleRows, weekTick } from "../../src/lib/week/ez";
import { idsOf, joinWeek, type Entry } from "../../src/lib/week/join";
import { answerWeek, forgetAnswer, pruneAnswers, weekRows, weekView, WeekError } from "../../src/lib/week/view";
import { setUpDay } from "./day-kit";
import { setDeliveryPerson } from "../../src/lib/sweep/land";
import { ago, CALS, CLIENT, count, DAY, event, HOUR, kit, later, moveTo, now, setAnswers, START, sweep, tearDown, text, time } from "./sweep-kit";

// The combined week and its one rule for repeats (CC20 spec section 2). Every job, name and visit is invented.
// The clock stands at Wednesday 2026-12-02, 3:00 PM.

const D = "2026-12-03";
let n = 0;
const entry = (over: Partial<Entry>): Entry => ({ id: `x${++n}@${over.date ?? D}`, source: "ez", label: "", date: D, start: "09:00", end: "10:00", title: "Tile delivery", place: "", jobId: "oak", jobName: "Sample Oak Kitchen", jobWords: "Sample Oak Kitchen Sample Alder", who: [], made: null, kind: "", ...over });
const work = (over: Partial<Entry> = {}) => entry({ source: "josh_work", ...over });
const shape = (e: Entry[], answers = [] as Parameters<typeof joinWeek>[1]) => {
  const j = joinWeek(e, answers);
  expect(idsOf(j)).toEqual(e.map((x) => x.id).sort()); // nothing is ever lost
  return [j.items.map((i) => i.entries.length), j.asks.length];
};

describe("the table, row by row", () => {
  it("made by the app for the same item: one entry", () => {
    expect(shape([entry({ made: "a1", jobId: null }), work({ made: "a1", jobId: null, title: "Something else" })])).toEqual([[2], 0]);
  });
  it("Google calendars: the same title, start and end is one entry, anything else is two", () => {
    const g = (over: Partial<Entry>) => entry({ jobId: null, title: "School concert", start: "18:00", end: "19:00", ...over });
    expect(shape([g({ source: "josh_personal" }), g({ source: "christine", title: "school concert " })])).toEqual([[2], 0]);
    expect(shape([g({ source: "josh_personal" }), g({ source: "christine", title: "Concert" })])).toEqual([[1, 1], 0]);
    expect(shape([g({ source: "josh_personal" }), g({ source: "christine", end: "20:00" })])).toEqual([[1, 1], 0]);
    expect(shape([g({ source: "josh_personal" }), g({ source: "christine", start: null, end: null })])).toEqual([[1, 1], 0]);
  });
  it("EZ Binder and a calendar: same day, job, within 15 minutes, a shared word: one entry", () => {
    expect(shape([entry({}), work({ start: "09:15", title: "Oak kitchen tile" })])).toEqual([[2], 0]);
    expect(shape([entry({}), work({ start: "08:45", title: "Tile drop off" }), entry({ source: "christine", start: "08:45", title: "Tile drop off" })])).toEqual([[3], 0]);
    expect(shape([entry({ title: "Site visit" }), work({ title: "Site visit with Dana" })])).toEqual([[2], 0]);
  });
  it("same day and job, but the time or the words do not match, or one has no time: asked", () => {
    expect(shape([entry({}), work({ start: "09:16" })])).toEqual([[], 1]);
    expect(shape([entry({}), work({ title: "Cabinet measure" })])).toEqual([[], 1]);
    expect(shape([entry({}), work({ title: "Sample Oak Kitchen" })])).toEqual([[], 1]); // the job's own name is not a word for the work
    expect(shape([entry({ start: null, end: null }), work()])).toEqual([[], 1]);
    expect(shape([entry({}), work({ start: null, end: null })])).toEqual([[], 1]);
  });
  it("different days or two different jobs: both, never asked", () => {
    expect(shape([entry({}), work({ date: "2026-12-04" })])).toEqual([[1, 1], 0]);
    expect(shape([entry({}), work({ jobId: "pine" })])).toEqual([[1, 1], 0]);
    expect(shape([entry({}), work({ jobId: null })])).toEqual([[1, 1], 0]);
    expect(shape([entry({ made: "a1" }), work({ made: "a1", jobId: "pine", start: "14:00" })])).toEqual([[1, 1], 0]);
  });
  it("two visits to one job on one day are joined one to one, by the closest time", () => {
    const j = joinWeek([entry({ title: "Site visit" }), entry({ title: "Site visit", start: "14:00" }), work({ title: "Site visit", start: "14:10" }), work({ title: "Site visit", start: "09:05" })]);
    expect(j.items.map((i) => i.entries.map((e) => e.start))).toEqual([["09:00", "09:05"], ["14:00", "14:10"]]);
    expect(j.asks).toEqual([]);
    expect(shape([entry({ title: "Site visit" }), entry({ title: "Site visit", start: "14:00" }), work({ title: "Site visit" })])).toEqual([[2, 1], 0]);
  });
  it("control: with the rule off the repeats show", () => {
    const e = [entry({}), work({ start: "09:10" }), entry({ jobId: null, source: "josh_personal", title: "Dentist" }), entry({ jobId: null, source: "christine", title: "Dentist" })];
    expect(joinWeek(e).items).toHaveLength(2);
    expect(joinWeek(e, [], { rule: false }).items).toHaveLength(4);
  });
});

describe("reading EZ Binder's schedule", () => {
  it("reads a time written any of these ways, and a missing one is all day", () => {
    expect([moment("2026-12-07T13:30:00Z"), moment("2026-07-07T13:30:00+00:00"), moment("2026-12-07 08:30"), moment("8:30 PM"), moment("08:30:00"), moment("12:05 am")]).toEqual([
      { date: "2026-12-07", time: "08:30" }, { date: "2026-07-07", time: "09:30" }, { date: "2026-12-07", time: "08:30" }, { date: null, time: "20:30" }, { date: null, time: "08:30" }, { date: null, time: "00:05" },
    ]);
    expect([moment("2026-12-07"), moment("2026-12-07T00:00:00.000Z"), moment("soon"), moment("")]).toEqual([{ date: "2026-12-07", time: null }, { date: "2026-12-07", time: null }, { date: null, time: null }, { date: null, time: null }]);
  });
  it("finds the fields under other names, leaves out what was cancelled, and refuses an answer with no list", () => {
    const rows = scheduleRows({ schedule: { entries: [{ work_date: D, project: { id: "job-oak", name: "Sample Oak Kitchen" }, members: [{ name: "Sample Helper" }, "Sample Mason"], start_time: "07:00" }] }, dated_tasks: [{ id: "t1", starts_on: D, ends_on: "2026-12-04", name: "Framing inspection", job: { id: "job-oak" } }, { id: "t2", date: D, title: "Gone", status: "cancelled" }, { id: "t3", title: "No day" }], company_holidays: ["2026-12-25"] });
    expect(rows.map((r) => [r.kind, r.job_id, r.title, r.who, r.from_date, r.to_date, r.start_time])).toEqual([
      ["crew", "job-oak", "", "Sample Helper\nSample Mason", D, D, "07:00"],
      ["inspection", "job-oak", "Framing inspection", "", D, "2026-12-04", null],
      ["holiday", null, "Company holiday", "", "2026-12-25", "2026-12-25", null],
    ]);
    expect(() => scheduleRows({ ok: true })).toThrow("could not be read");
  });
});

describe("the week as it is shown", () => {
  beforeEach(async () => {
    await setUpDay();
    resetWeekForTest();
    stubMail().events = {};
  });
  afterEach(tearDown);

  const schedule = (tasks: object[], entries: object[] = [], company_holidays: object[] = []) => void (books().schedule = { entries, tasks, company_holidays } as never);
  const read = async () => {
    await syncDay(now());
    await readEzWeek(now());
    pruneAnswers(now());
    return weekView(now());
  };
  const oak = (over: object) => ({ id: "t1", project_id: "job-oak", project_name: "Sample Oak Kitchen", ...over });
  const on = (v: ReturnType<typeof weekView>, d = D) => v.days.find((x) => x.date === d)!;

  it("7 days from today, all four sources, each saying where it came from", async () => {
    schedule([oak({ title: "Tile delivery", date: D, start_time: "11:30" })]);
    event(CALS.work, "Tile at Sample Oak Kitchen", `${D}T11:30`, `${D}T12:00`);
    event(CALS.work, "Permit office call", `${D}T14:00`, `${D}T14:30`);
    event(CALS.personal, "School concert", `${D}T18:00`, `${D}T19:00`);
    event(CALS.hers, "School concert", `${D}T18:00`, `${D}T19:00`);
    const v = await read();
    expect(v.days.map((d) => d.date)).toEqual(["2026-12-02", D, "2026-12-04", "2026-12-05", "2026-12-06", "2026-12-07", "2026-12-08"]);
    expect(v.notices).toEqual([]);
    expect(on(v).items.map((i) => [i.start, i.title, i.entries.map((e) => e.label)])).toEqual([
      ["11:30", "Tile delivery", ["EZ Binder", "Josh work"]],
      ["14:00", "Permit office call", ["Josh work"]],
      ["18:00", "School concert", ["Josh personal", "Christine personal"]],
    ]);
    expect(weekRows(v).map((r) => [r.title, r.cells[1].items.length])).toEqual([["Sample Oak Kitchen", 1], ["Work", 1], ["Personal", 1], ["Christine", 0]]);
  });

  it("an all-day EZ Binder task beside a timed work event is asked about; Same joins it, Not the same splits it, and he can go back", async () => {
    schedule([oak({ title: "Tile", date: D })]);
    event(CALS.work, "Tile, Sample Oak Kitchen", `${D}T09:00`, `${D}T10:00`);
    const [q] = on(await read()).asks;
    expect([q.a.start, q.b.start]).toEqual([null, "09:00"]);
    answerWeek([q.a.key, q.b.key], "same", "josh", now());
    const [i] = on(weekView(now())).items;
    expect([i.start, i.entries.length, on(weekView(now())).asks.length]).toEqual(["09:00", 2, 0]);
    answerWeek([i.key], "different", "josh", now());
    const v = weekView(now());
    expect([on(v).items.length, on(v).asks.length]).toEqual([2, 0]);
    const [a] = v.apart[on(v).items[0].entries[0].id];
    expect(forgetAnswer(a.b, a.a)).toBe(true);
    expect(on(weekView(now())).asks).toHaveLength(1);
    expect(() => answerWeek(["gone"], "different", "josh", now())).toThrow(WeekError);
    expect(() => answerWeek([q.a.key], "same", "josh", now())).toThrow(WeekError);
  });

  it("an answer is over when one of them moves, and does not come back when it moves back", async () => {
    schedule([oak({ title: "Tile", date: D })]);
    event(CALS.work, "Tile, Sample Oak Kitchen", `${D}T09:00`, `${D}T10:00`);
    const [q] = on(await read()).asks;
    answerWeek([q.a.key, q.b.key], "different", "josh", now());
    expect(on(await read()).asks).toHaveLength(0);
    const e = stubMail().events[CALS.work][0];
    const was = structuredClone(e);
    for (const change of [{ start: { dateTime: `${D}T08:00:00-05:00` } }, { start: { dateTime: "2026-12-04T09:00:00-05:00" }, end: { dateTime: "2026-12-04T10:00:00-05:00" } }, { summary: "Tile work, Sample Oak Kitchen" }]) {
      Object.assign(e, change);
      await read();
      expect(count("week_answers")).toBe(0);
      Object.assign(e, was);
      const [again] = on(await read()).asks;
      answerWeek([again.a.key, again.b.key], "different", "josh", now());
    }
    e.location = "Bring the samples"; // nothing about the day, time or title
    expect(on(await read()).asks).toHaveLength(0);
  });

  it("a joined pair that stops matching shows both", async () => {
    schedule([oak({ title: "Tile delivery", date: D, start_time: "11:30" })]);
    event(CALS.work, "Tile at Sample Oak Kitchen", `${D}T11:30`, `${D}T12:00`);
    expect(on(await read()).items).toHaveLength(1);
    schedule([oak({ title: "Tile delivery", date: "2026-12-04", start_time: "11:30" })]);
    const v = await read();
    expect([on(v).items.length, on(v, "2026-12-04").items.length]).toEqual([1, 1]);
  });

  it("what the app put in both places for one delivery is one entry", async () => {
    setDeliveryPerson("Sample Helper");
    setAnswers({ Vanity: { times: [time({ what: "Vanity delivery", kind: "delivery", start: "09:00", end: "11:00" })] } });
    kit.m.say(kit.m.chat(CLIENT), { mine: true, text: "Is the vanity still coming at 9?", at: ago(2 * HOUR) });
    text(CLIENT, "Vanity comes Friday at 9");
    await sweep();
    const { id } = getDb().prepare("SELECT json_extract(data, '$.appointment.id') AS id FROM sweep_items").get() as { id: string };
    expect(id).toBeTruthy();
    expect(stubMail().events[CALS.work]).toHaveLength(1);
    schedule([{ id, title: "Material drop", date: "2026-12-04", start_time: "09:00" }]); // no job and no shared word
    expect(on(await read(), "2026-12-04").items.map((i) => i.entries.length)).toEqual([2]);
  });

  it("the crew goes on its task, a task day with nobody says No crew, and a holiday or a weekend does not", async () => {
    schedule(
      [oak({ title: "Tile", start_date: D, end_date: "2026-12-08" })],
      [{ id: "c1", project_id: "job-oak", date: D, member_name: "Sample Helper" }, { id: "c2", project_id: "job-oak", date: D, member_name: "Sample Mason" }],
      [{ date: "2026-12-07", name: "Sample Day" }],
    );
    const v = await read();
    expect(v.days.map((d) => [d.items.filter((i) => i.title === "Tile").map((i) => i.who.join(", ")), d.noCrew.map((c) => c.jobName)])).toEqual([
      [[], []], [["Sample Helper, Sample Mason"], []], [[""], ["Sample Oak Kitchen"]], [[], []], [[], []], [[""], []], [[""], ["Sample Oak Kitchen"]],
    ]);
    schedule([oak({ title: "Tile", date: D })]); // the crew schedule is not in use: silence, not an alarm every day
    expect(on(await read()).noCrew).toEqual([]);
  });

  it("names what is not connected or was last read over 2 hours ago, and works without EZ Binder", async () => {
    event(CALS.work, "Permit office call", `${D}T14:00`, `${D}T14:30`);
    await syncDay(now());
    expect(weekView(now()).notices).toEqual(["EZ Binder is not connected"]);
    expect(on(weekView(now())).items).toHaveLength(1);
    await readEzWeek(now());
    later(2 * HOUR);
    expect(weekView(now()).notices).toEqual([]);
    later(60_000);
    expect(weekView(now()).notices.map((s) => s.split(" was last read ")[0])).toEqual(["EZ Binder", "Josh work", "Josh personal", "Christine personal"]);
    deleteBundle({ kind: "calendar", slug: "josh_personal" });
    expect(weekView(now()).notices).toContain("Josh personal is not connected");
  });

  it("EZ Binder not answering leaves what was read, and its switch off makes no call", async () => {
    schedule([oak({ title: "Tile", date: D })]);
    await read();
    stub().down = true;
    expect(await readEzWeek(now())).toBe(false);
    stub().down = false;
    expect(on(weekView(now())).items).toHaveLength(1);
    const calls = () => books().log.filter((c) => c.name === "get_schedule");
    const before = calls().length;
    later(HOUR);
    await weekTick(now());
    await weekTick(now());
    expect(calls().slice(before).map((c) => c.args)).toEqual([{ from: "2026-12-02", to: "2026-12-09" }]);
    setSwitch("ez_connector", false);
    later(HOUR);
    await weekTick(now());
    expect(calls()).toHaveLength(before + 1);
  });

  it("events of several days, and midnight on the days the clocks change", async () => {
    moveTo(new Date("2027-03-12T15:00:00-05:00")); // the clocks go forward on Sunday the 14th
    stubMail().events[CALS.work] = [
      { id: "m1", summary: "Midnight pour", start: { dateTime: "2027-03-14T00:00:00-05:00" }, end: { dateTime: "2027-03-14T01:00:00-05:00" } },
      { id: "m2", summary: "Late", start: { dateTime: "2027-03-14T22:00:00-04:00" }, end: { dateTime: "2027-03-15T00:00:00-04:00" } },
      { id: "m3", summary: "Trade show", start: { date: "2027-03-13" }, end: { date: "2027-03-15" } },
    ];
    stubMail().events[CALS.hers] = [{ id: "h1", summary: "Midnight pour", start: { dateTime: "2027-03-14T05:00:00Z" }, end: { dateTime: "2027-03-14T06:00:00Z" } }];
    const titles = (v: ReturnType<typeof weekView>) => v.days.filter((d) => d.items.length).map((d) => [d.date.slice(5), ...d.items.map((i) => `${i.start ?? "all day"} ${i.title} ${i.entries.length}`)]);
    expect(titles(await read())).toEqual([["03-13", "all day Trade show 1"], ["03-14", "all day Trade show 1", "00:00 Midnight pour 2", "22:00 Late 1"]]);

    moveTo(new Date("2026-10-30T15:00:00-04:00")); // and back on Sunday November 1
    stubMail().events[CALS.work] = [{ id: "n1", summary: "Midnight pour", start: { dateTime: "2026-11-01T00:00:00-04:00" }, end: { dateTime: "2026-11-01T01:30:00-05:00" } }, { id: "n2", summary: "First of the day", start: { dateTime: "2026-11-02T00:00:00-05:00" }, end: { dateTime: "2026-11-02T00:30:00-05:00" } }];
    stubMail().events[CALS.hers] = [];
    schedule([{ id: "z", project_id: null, title: "Midnight pour", date: "2026-11-01", start_time: "00:00" }]);
    expect(titles(await read()).map((t) => t[0])).toEqual(["11-01", "11-02"]);
    moveTo(START);
  });

  it("Refresh reads the whole week, and it was all within the old list of calls", async () => {
    event(CALS.work, "Next week", "2026-12-08T09:00", "2026-12-08T10:00");
    schedule([oak({ title: "Tile", date: "2026-12-07" })]);
    stubMail().requests = [];
    await runRefresh();
    expect(weekView(now()).days.flatMap((d) => d.items.map((i) => i.title))).toEqual(expect.arrayContaining(["Next week", "Tile"]));
    expect(stubMail().requests.every((r) => r.startsWith("GET"))).toBe(true);
    later(DAY);
  });
});
