import { afterEach, beforeEach, describe, expect, it } from "vitest";
import { getDb } from "../../src/lib/db";
import { setSwitch } from "../../src/lib/assistant/features";
import { setAlertHours } from "../../src/lib/assistant/settings";
import { setDay, getDay, DAY_DEFAULTS } from "../../src/lib/day/settings";
import { jobsTick } from "../../src/lib/day/tick";
import { books, stub } from "../../src/lib/ezconnector/stub";
import { crewIn, crewTick, CREW_SOURCE } from "../../src/lib/jobs/crew";
import { logsTick, LOGS_SOURCE, missingIn } from "../../src/lib/jobs/logs";
import { addPunch, openPunchIn, punchCounts, punchForm, punchFrom, punchTick, PUNCH_SOURCE } from "../../src/lib/jobs/punch";
import { finishNeedsYou } from "../../src/lib/needs/store";
import { called, from, setUpDay } from "./day-kit";
import { E, later, MIN, HOUR, moveTo, now, tearDown, toSelf } from "./sweep-kit";

// CC17 checks 1 and the rest of section 1's job checks: tomorrow's crew, missing logs, punch items.

beforeEach(() => setUpDay("crew_check", "missing_logs", "punch_items"));
afterEach(tearDown);
const sched = (entries: object[], tasks: object[] = [], company_holidays: object[] = []) => (books().schedule = { entries, tasks, company_holidays } as never);
const at = async (time: string, date = "2026-12-02") => {
  moveTo(E(`${date}T${time}`));
  await crewTick(now());
};
const TASK = { id: "t", name: "Tile", start_date: "2026-12-03", end_date: "2026-12-04" };
const CREW = { id: "e", date: "2026-12-03", person: "Sample Helper" };

describe("tomorrow's crew schedule (check 1)", () => {
  it("nothing before 3:30 PM, an item at 3:30, one text at 4:30, and no second text", async () => {
    await at("15:29");
    expect([from(CREW_SOURCE), called("get_schedule")]).toEqual([[], []]);
    await at("15:30");
    const [item] = from(CREW_SOURCE);
    expect(item.title).toBe("Nobody is on the crew schedule for tomorrow, Thu Dec 3");
    expect(item.actions).toEqual([{ kind: "link", label: "Open EZ Binder", href: "/go/ezbinder/open" }]);
    expect(called("get_schedule")[0].args).toEqual({ from: "2026-12-03", to: "2026-12-03" });
    await at("16:25");
    expect(toSelf()).toEqual([]);
    await at("16:30");
    await at("16:40");
    await at("18:00");
    expect(toSelf()).toEqual(["Command Center: nobody is on the crew schedule for tomorrow, Thu Dec 3. Checked at 4:30 PM.\nhttps://ezcontractorbinder.com"]);
    expect(from(CREW_SOURCE).length).toBe(1);
  });
  it("with entries there is no item, and EZ Binder is not asked again that day", async () => {
    sched([CREW]);
    await at("15:30");
    await at("16:30");
    expect([from(CREW_SOURCE), toSelf(), called("get_schedule").length]).toEqual([[], [], 1]);
  });
  it("dated tasks alone do not count", async () => {
    sched([], [TASK]);
    await at("15:30");
    expect(from(CREW_SOURCE).length).toBe(1);
  });
  it("a company holiday means no item and no text", async () => {
    sched([], [TASK], [{ name: "Sample Day", date: "2026-12-03" }]);
    await at("15:30");
    await at("16:30");
    expect([from(CREW_SOURCE), toSelf()]).toEqual([[], []]);
  });
  it("setting it after the item clears the item, and no text goes", async () => {
    await at("15:30");
    expect(from(CREW_SOURCE).length).toBe(1);
    sched([CREW]);
    await at("15:36");
    await at("16:30");
    expect([from(CREW_SOURCE), toSelf()]).toEqual([[], []]);
  });
  it("EZ Binder unreachable is said once, sends no text, and clears when it answers", async () => {
    stub().down = true;
    await at("15:30");
    await at("15:36");
    await at("16:31");
    expect(from(CREW_SOURCE).map((i) => i.title)).toEqual(["Tomorrow's crew schedule could not be checked"]);
    expect(toSelf()).toEqual([]);
    stub().down = false;
    await at("16:40");
    expect(from(CREW_SOURCE).map((i) => i.title)).toEqual(["Nobody is on the crew schedule for tomorrow, Thu Dec 3"]);
  });
  it("Friday and Saturday are left alone; Sunday is not", async () => {
    await at("15:30", "2026-12-04");
    await at("15:30", "2026-12-05");
    expect(called("get_schedule")).toEqual([]);
    await at("15:30", "2026-12-06");
    expect(from(CREW_SOURCE)[0].title).toContain("Mon Dec 7");
  });
  it("an item he closed is not made again and sends no text; the day itself clears an open one", async () => {
    await at("15:30");
    finishNeedsYou(from(CREW_SOURCE)[0].id, "josh");
    await at("16:30");
    expect([from(CREW_SOURCE), toSelf()]).toEqual([[], []]);
    await at("15:30", "2026-12-03");
    expect(from(CREW_SOURCE).length).toBe(1);
    await at("00:05", "2026-12-04");
    expect(from(CREW_SOURCE)).toEqual([]);
  });
  it("outside his alert hours no text goes, and the times are his to change", async () => {
    setDay({ crewAt: "19:00", crewTextAt: "20:30" });
    await at("16:30");
    expect(from(CREW_SOURCE)).toEqual([]);
    await at("20:31");
    expect(from(CREW_SOURCE).length).toBe(1);
    expect(toSelf()).toEqual([]);
    setAlertHours({ start: "07:00", end: "22:00", quietDays: [] });
    await at("20:40");
    expect(toSelf().length).toBe(1);
    expect(() => setDay({ crewTextAt: "18:00" })).toThrow("later than the item");
  });
  it("cancelled entries and other days do not count, and an answer without the list is not nobody", () => {
    expect(crewIn({ entries: [{ ...CREW, status: "cancelled" }] }, "2026-12-03")).toBe("none");
    expect(crewIn({ entries: [{ ...CREW, date: "2026-12-09" }] }, "2026-12-03")).toBe("none");
    expect(crewIn({ entries: [{ start_date: "2026-12-01", end_date: "2026-12-05" }] }, "2026-12-03")).toBe("set");
    expect(() => crewIn({ ok: true }, "2026-12-03")).toThrow("could not be read");
  });
  it("switched off it asks nothing", async () => {
    setSwitch("crew_check", false);
    await at("16:30");
    expect([called("get_schedule"), from(CREW_SOURCE)]).toEqual([[], []]);
  });
});

describe("missing daily logs", () => {
  const rows = (...d: string[]) => d.map((date) => ({ project_id: "job-oak", project_name: "Sample Oak Kitchen", date }));
  const morning = async (date: string, time = "07:00") => {
    moveTo(E(`${date}T${time}`));
    await logsTick(now());
  };
  it("one item for each job with its days, the last 14 only, asked once each morning", async () => {
    books().missingLogs = [...rows("2026-12-01", "2026-12-02", "2026-11-01"), { project_id: "job-pine", project_name: "Pinewood Sample", dates: ["2026-11-30"] }];
    await morning("2026-12-03", "06:59");
    expect(from(LOGS_SOURCE)).toEqual([]);
    await morning("2026-12-03");
    expect(called("find_missing_daily_logs")[0].args).toEqual({ from: "2026-11-19", to: "2026-12-02" });
    expect(from(LOGS_SOURCE).map((i) => [i.title, i.detail]).sort()).toEqual([
      ["Pinewood Sample: 1 daily log missing", "Time was clocked and no log was filed: Mon Nov 30"],
      ["Sample Oak Kitchen: 2 daily logs missing", "Time was clocked and no log was filed: Tue Dec 1, Wed Dec 2"],
    ]);
    expect(from(LOGS_SOURCE).find((i) => i.job === "Sample Oak Kitchen")!.actions[0]).toMatchObject({ href: "/go/job/job-oak" });
  });
  it("clears when filed, and says fewer days while some are left", async () => {
    books().missingLogs = rows("2026-12-01", "2026-12-02");
    await morning("2026-12-03");
    books().missingLogs = rows("2026-12-02");
    await morning("2026-12-03", "08:05");
    expect(from(LOGS_SOURCE).map((i) => i.title)).toEqual(["Sample Oak Kitchen: 1 daily log missing"]);
    books().missingLogs = [];
    await morning("2026-12-03", "09:10");
    expect(from(LOGS_SOURCE)).toEqual([]);
  });
  it("one he closed comes back only for a newer day", async () => {
    books().missingLogs = rows("2026-12-02");
    await morning("2026-12-03");
    finishNeedsYou(from(LOGS_SOURCE)[0].id, "josh");
    await morning("2026-12-04");
    expect(from(LOGS_SOURCE)).toEqual([]);
    books().missingLogs = rows("2026-12-02", "2026-12-04");
    await morning("2026-12-05");
    expect(from(LOGS_SOURCE).length).toBe(1);
  });
  it("EZ Binder unreachable leaves what is open and asks again", async () => {
    books().missingLogs = rows("2026-12-02");
    await morning("2026-12-03");
    stub().down = true;
    await morning("2026-12-04");
    expect(from(LOGS_SOURCE).length).toBe(1);
    stub().down = false;
    books().missingLogs = [];
    await morning("2026-12-04", "07:31");
    expect(from(LOGS_SOURCE)).toEqual([]);
  });
  it("reads the shapes EZ Binder may use", () => {
    expect(missingIn({ missing: [{ project: { id: "a", name: "A" }, log_date: "2026-12-01T00:00:00Z" }] }, "2026-11-20", "2026-12-02")).toEqual([{ projectId: "a", job: "A", days: ["2026-12-01"] }]);
  });
});

describe("punch items", () => {
  it.each([
    ["Hi Josh, the kitchen faucet is dripping again.", "The kitchen faucet is dripping again", "Kitchen"],
    ["Thanks! Can you fix the upstairs bathroom door? It sticks.", "Fix the upstairs bathroom door", "Upstairs bathroom"],
    ["The paint is chipped", "The paint is chipped", ""],
    ["", "", ""],
  ])("the form is filled from the words by code: %s", (words, title, location) => expect(punchFrom(words)).toEqual({ title, location }));
  it("the job is the client's only job, or the one named, or left for him to pick", () => {
    expect(punchForm("the faucet drips", ["Sample Oak Kitchen"]).job).toBe("job-oak");
    expect(punchForm("the faucet at Pinewood Sample drips", []).job).toBe("job-pine");
    expect(punchForm("the faucet drips", []).job).toBe("");
  });

  const P = { projectId: "job-oak", title: "Fix the faucet", location: "Kitchen", note: "", formId: "form-0001", by: "josh" };
  it("confirming adds it once, tied to an item, and the count on the job goes up", async () => {
    expect(await addPunch(P, now())).toBe("Added to Sample Oak Kitchen.");
    expect(await addPunch(P, now())).toBe("Already added.");
    expect(called("add_punch_item").map((c) => c.args)).toEqual([{ project_id: "job-oak", title: "Fix the faucet", location: "Kitchen" }]);
    expect(punchCounts()).toEqual([{ id: "job-oak", name: "Sample Oak Kitchen", open: 1 }]);
    expect(from(PUNCH_SOURCE)).toEqual([]);
  });
  it("nobody but Josh, no job, no words, or the switch off: nothing is written", async () => {
    await expect(addPunch({ ...P, by: "christine" })).rejects.toThrow("Only Josh");
    await expect(addPunch({ ...P, projectId: "job-none" })).rejects.toThrow("Pick the job");
    await expect(addPunch({ ...P, title: " " })).rejects.toThrow("Enter what");
    await expect(addPunch({ ...P, title: "x".repeat(201) })).rejects.toThrow("shorter");
    setSwitch("punch_items", false);
    await expect(addPunch(P)).rejects.toThrow("Turn on Punch items");
    expect(called("add_punch_item")).toEqual([]);
  });
  it("refused leaves nothing open; no answer leaves one item saying to look first", async () => {
    books().refuse = { add_punch_item: "Project is closed." };
    await expect(addPunch(P)).rejects.toThrow("Not added. ");
    expect(from(PUNCH_SOURCE)).toEqual([]);
    books().refuse = {};
    books().lose = ["add_punch_item"];
    await expect(addPunch({ ...P, formId: "form-0002" })).rejects.toThrow("did not confirm");
    expect(from(PUNCH_SOURCE).map((i) => [i.title, i.locked])).toEqual([["Check whether this punch item is in EZ Binder: Fix the faucet", false]]);
  });
  it("open counts are read once a day, and closed ones are not counted", async () => {
    books().punch = [{ project_id: "job-oak", title: "A", status: "open" }, { project_id: "job-oak", title: "B", status: "completed" }, { project_id: "job-pine", title: "C", completed_at: "2026-12-01" }];
    await punchTick(now());
    later(HOUR);
    await punchTick(now());
    expect(punchCounts().map((j) => [j.id, j.open])).toEqual([["job-pine", 0], ["job-oak", 1]]);
    expect(called("list_punch_items").length).toBe(2);
    expect(openPunchIn({ punch_items: [{ title: "A", location: "Hall" }] })).toEqual(["A, Hall"]);
  });
});

it("with the three switches off the timer asks EZ Binder nothing", async () => {
  for (const f of ["crew_check", "missing_logs", "punch_items"]) setSwitch(f, false);
  books().log = [];
  moveTo(E("2026-12-03T17:00"));
  await jobsTick(now());
  later(40 * MIN);
  await jobsTick(now());
  expect(books().log).toEqual([]);
});

it("the settings fall back one by one and refuse what makes no sense", () => {
  getDb().prepare("INSERT INTO app_settings (key, value) VALUES ('assistant_day', ?) ON CONFLICT(key) DO UPDATE SET value = excluded.value").run(JSON.stringify({ crewAt: "25:00", cushion: 15 }));
  expect(getDay()).toEqual({ ...DAY_DEFAULTS, cushion: 15 });
  for (const bad of [{ crewAt: "9" }, { cushion: -1 }, { prepMinutes: NaN }, { stalledHours: 0 }, { weeklyDay: 7 }, { base: "x".repeat(201) }]) expect(() => setDay(bad), JSON.stringify(bad)).toThrow();
  expect(getDay().cushion).toBe(15);
});
