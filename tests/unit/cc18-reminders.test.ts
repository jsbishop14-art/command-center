import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { setSwitch } from "../../src/lib/assistant/features";
import { getDb } from "../../src/lib/db";
import { nowEastern } from "../../src/lib/kanban/time";
import { realAddress, toPlace } from "../../src/lib/links";
import { runMigrations } from "../../src/lib/migrations";
import { finishNeedsYou, listNeedsYou, skipNeedsYou } from "../../src/lib/needs/store";
import { closeReminder, getReminder, listReminders, remindersTick, removeReminder, saveReminder, settleReminders, TEMPLATES, type ReminderInput } from "../../src/lib/personal/reminders";
import { firstDue, isDate, isRepeat, nextDue, repeatLabel, type Repeat, type Unit } from "../../src/lib/personal/repeat";
import { useTempDb } from "./helpers";

// CC18 check 1: repeats at month ends, the leap day, both clock changes, after it was last done, skipped, done late.

const every = (n: number, unit: Unit): Repeat => ({ kind: "every", n, unit });
const after = (n: number, unit: Unit): Repeat => ({ kind: "after", n, unit });
// The next so many dates, each one done on its own day.
function run(r: Repeat, start: string, count: number): string[] {
  const out = [firstDue(r, start)];
  while (out.length < count) out.push(nextDue(r, start, out.at(-1)!, out.at(-1)!));
  return out;
}

describe("dates", () => {
  it("the 31st goes to each month's last day and comes back to the 31st", () => {
    expect(run(every(1, "month"), "2027-01-31", 6)).toEqual(["2027-01-31", "2027-02-28", "2027-03-31", "2027-04-30", "2027-05-31", "2027-06-30"]);
    expect(run(every(3, "month"), "2026-11-30", 3)).toEqual(["2026-11-30", "2027-02-28", "2027-05-30"]);
  });
  it("the last day of the month, in a leap year and not", () => {
    expect(run({ kind: "last_day" }, "2028-01-10", 4)).toEqual(["2028-01-31", "2028-02-29", "2028-03-31", "2028-04-30"]);
    expect(run({ kind: "last_day" }, "2027-02-28", 2)).toEqual(["2027-02-28", "2027-03-31"]);
  });
  it("February 29 every year is the 28th, and the 29th again in a leap year", () => {
    expect(run(every(1, "year"), "2028-02-29", 5)).toEqual(["2028-02-29", "2029-02-28", "2030-02-28", "2031-02-28", "2032-02-29"]);
  });
  it("both daylight saving changes move nothing", () => {
    expect(run(every(1, "day"), "2027-03-13", 3)).toEqual(["2027-03-13", "2027-03-14", "2027-03-15"]);
    expect(run(every(1, "day"), "2026-10-31", 3)).toEqual(["2026-10-31", "2026-11-01", "2026-11-02"]);
    expect(run(every(2, "week"), "2027-03-07", 3)).toEqual(["2027-03-07", "2027-03-21", "2027-04-04"]);
  });
  it("a weekday, starting on that day or before it", () => {
    expect(run({ kind: "weekday", day: 1 }, "2026-12-24", 3)).toEqual(["2026-12-28", "2027-01-04", "2027-01-11"]);
    expect(firstDue({ kind: "weekday", day: 4 }, "2026-12-24")).toBe("2026-12-24");
  });
  it("after it was last done counts from that day, early or late", () => {
    expect(nextDue(after(2, "month"), "2026-12-01", "2026-12-01", "2026-12-31")).toBe("2027-02-28");
    expect(nextDue(after(90, "day"), "2026-12-01", "2026-12-20", "2026-12-10")).toBe("2027-03-10");
    expect(nextDue(after(1, "year"), "2028-02-29", "2028-02-29", "2028-02-29")).toBe("2029-02-28");
  });
  it("done late keeps the schedule, passes over missed dates, and keeps one that falls today", () => {
    expect(nextDue(every(1, "month"), "2026-10-01", "2026-10-01", "2026-10-09")).toBe("2026-11-01");
    expect(nextDue(every(1, "month"), "2026-10-01", "2026-10-01", "2026-12-15")).toBe("2027-01-01");
    expect(nextDue(every(1, "week"), "2026-12-07", "2026-12-07", "2026-12-21")).toBe("2026-12-21");
  });
  it("done early moves on by one", () => expect(nextDue(every(1, "month"), "2027-01-31", "2027-01-31", "2027-01-20")).toBe("2027-02-28"));
  it("what is not a repeat or a date is refused", () => {
    for (const bad of [null, {}, { kind: "every", n: 0, unit: "day" }, { kind: "every", n: 1.5, unit: "day" }, { kind: "every", n: 1, unit: "hour" }, { kind: "weekday", day: 7 }]) expect(isRepeat(bad)).toBe(false);
    for (const bad of ["2027-02-29", "2027-13-01", "", null, "12/24/2026"]) expect(isDate(bad)).toBe(false);
  });
  it("reads plainly", () => {
    expect([every(1, "month"), every(2, "week"), after(1, "year"), after(3, "month"), { kind: "weekday", day: 5 } as Repeat, { kind: "last_day" } as Repeat].map(repeatLabel)).toEqual(["Every month", "Every 2 weeks", "1 year after it was last done", "3 months after it was last done", "Every Friday", "Last day of every month"]);
  });
});

const at = (s: string) => new Date(`${s}T15:00:00Z`); // 10 or 11 in the morning, Eastern
const base: ReminderInput = { title: "Sample bill", area: "personal", board: "christine", who: "christine", repeat: every(1, "month"), due: "2027-01-31", lead: 0, notes: "", link: "", cents: 12050 };
const items = (board: "josh" | "christine" | "bishops" = "christine") => listNeedsYou(board, new Date(), "josh").filter((i) => i.source === "reminder");

describe("reminders", () => {
  beforeEach(() => {
    vi.useFakeTimers({ toFake: ["Date"] });
    vi.setSystemTime(at("2027-01-20"));
    useTempDb();
    runMigrations(getDb());
    setSwitch("needs_you", true);
    setSwitch("reminders", true);
  });
  afterEach(() => void vi.useRealTimers());
  const day = (d: string) => (vi.setSystemTime(at(d)), remindersTick());

  it("shows on its board on the day, once, and Done sets the next date", () => {
    const r = saveReminder(null, base, "josh");
    day("2027-01-30");
    expect(items()).toEqual([]);
    day("2027-01-31");
    remindersTick();
    expect(items().map((i) => [i.title, i.detail])).toEqual([["Sample bill", "Due Sun Jan 31. Every month. $120.50. Who: Christine."]]);
    expect(items("josh")).toEqual([]);
    finishNeedsYou(items()[0].id, "christine");
    settleReminders();
    settleReminders();
    expect(getReminder(r.id)).toMatchObject({ due: "2027-02-28", lastDone: "2027-01-31", needsId: null });
    expect(getDb().prepare("SELECT due, what, by FROM reminder_log").all()).toEqual([{ due: "2027-01-31", what: "done", by: "christine" }]);
    day("2027-02-28");
    expect(items()).toHaveLength(1);
  });

  it("lead time shows it early", () => {
    saveReminder(null, { ...base, lead: 5 }, "josh");
    day("2027-01-25");
    expect(items()).toEqual([]);
    day("2027-01-26");
    expect(items()).toHaveLength(1);
  });

  it("skipped goes to the next date and is not counted as done", () => {
    const r = saveReminder(null, base, "josh");
    day("2027-01-31");
    skipNeedsYou(items()[0].id, "josh");
    remindersTick();
    expect(getReminder(r.id)).toMatchObject({ due: "2027-02-28", lastDone: null });
  });

  it("the day it was pressed counts, not when the timer saw it", () => {
    const r = saveReminder(null, { ...base, repeat: after(1, "month") }, "josh");
    day("2027-01-31");
    finishNeedsYou(items()[0].id, "josh", nowEastern(at("2027-02-03")));
    day("2027-02-09");
    expect(getReminder(r.id)!.due).toBe("2027-03-03");
  });

  it("done from its own page, early and with its item open", () => {
    const r = saveReminder(null, base, "josh");
    expect(closeReminder(r.id, "done", "josh").due).toBe("2027-02-28");
    day("2027-02-28");
    expect(closeReminder(r.id, "done", "josh").due).toBe("2027-03-31");
    expect(items()).toEqual([]);
    expect(getDb().prepare("SELECT count(*) AS n FROM reminder_log").get()).toEqual({ n: 2 });
  });

  it("editing keeps the 31st, changes its open item, and removing takes it away", () => {
    const r = saveReminder(null, base, "josh");
    day("2027-01-31");
    closeReminder(r.id, "done", "josh");
    day("2027-02-28");
    saveReminder(r.id, { ...base, due: "2027-02-28", title: "Renamed" }, "josh");
    expect(items().map((i) => i.title)).toEqual(["Renamed"]);
    expect(closeReminder(r.id, "done", "josh").due).toBe("2027-03-31");
    day("2027-03-31");
    removeReminder(r.id);
    expect([items(), listReminders()]).toEqual([[], []]);
  });

  it("refuses account, card and Social Security numbers, and keeps phone numbers", () => {
    for (const notes of ["acct 4012888888881881", "Account 123456789", "123-45-6789", "4012 8888 8888 1881"]) expect(() => saveReminder(null, { ...base, notes }, "josh"), notes).toThrow("Leave account and card numbers out");
    expect(listReminders()).toEqual([]);
    expect(saveReminder(null, { ...base, notes: "Call 561-555-0111 or 5615550111, card ending 4242" }, "josh").notes).toContain("0111");
  });

  it("refuses what makes no sense", () => {
    const bad: [Partial<ReminderInput>, string][] = [[{ title: " " }, "title"], [{ due: "2027-02-30" }, "next date"], [{ lead: 28 }, "Days ahead"], [{ link: "http://bank.example" }, "https"], [{ link: "javascript:alert(1)" }, "https"], [{ link: "https://me:pw@bank.example" }, "https"], [{ cents: -1 }, "amount"]];
    for (const [over, why] of bad) expect(() => saveReminder(null, { ...base, ...over }, "josh")).toThrow(why);
  });

  it("its link opens through the app", () => {
    const r = saveReminder(null, { ...base, due: "2027-01-20", link: "https://pay.example/bill" }, "josh");
    expect(items()[0].actions[0]).toEqual({ kind: "link", label: "Open the link", href: `/go/reminder/${r.id}` });
    expect(realAddress(toPlace("reminder", String(r.id))!)).toBe("https://pay.example/bill");
  });

  it("templates are only offered, and each one can be saved", () => {
    expect(listReminders()).toEqual([]);
    for (const t of TEMPLATES) saveReminder(null, { ...base, ...t }, "josh");
    expect(listReminders()).toHaveLength(TEMPLATES.length);
  });

  it("switched off, nothing is added", () => {
    setSwitch("reminders", false);
    saveReminder(null, { ...base, due: "2027-01-20" }, "josh");
    day("2027-01-21");
    expect(items()).toEqual([]);
  });
});
