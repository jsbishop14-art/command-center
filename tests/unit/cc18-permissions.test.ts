import fs from "node:fs";
import path from "node:path";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

// CC18: every new button, link and route for each login and token, and the old scheduled checks. The screens
// themselves are in tests/e2e/cc18-personal.e2e.ts.

const who = vi.hoisted(() => ({ user: null as null | { id: number; username: string; role: string } }));
vi.mock("../../src/lib/auth", () => ({ currentUser: () => who.user }));
vi.mock("next/cache", () => ({ revalidatePath: () => {} }));

import { personalAction } from "../../src/app/(app)/personal-actions";
import { assistantAction } from "../../src/app/(app)/settings/assistant-actions";
import { GET } from "../../src/app/lists/data/route";
import { setSwitch } from "../../src/lib/assistant/features";
import { raiseProblem } from "../../src/lib/assistant/problems";
import { getDb } from "../../src/lib/db";
import { setSetting } from "../../src/lib/kanban/state";
import { nowEastern } from "../../src/lib/kanban/time";
import { mayOpen, realAddress, toPlace } from "../../src/lib/links";
import { givenBy } from "../../src/lib/personal/hand-log";
import { checksTick, NEED, OLD_CHECKS, oldChecks, saidWrong } from "../../src/lib/personal/checks";
import { sharedLists } from "../../src/lib/personal/lists";
import { listPackages } from "../../src/lib/personal/packages";
import { allTrips } from "../../src/lib/personal/trips";
import { touchView } from "../../src/lib/touch/view";
import { DAY, E, moveTo, now, setUp, tearDown } from "./sweep-kit";

const form = (o: Record<string, string>) => {
  const f = new FormData();
  for (const [k, v] of Object.entries(o)) f.set(k, v);
  return f;
};
const JOSH = { id: 1, username: "josh", role: "josh" };
const CHRISTINE = { id: 2, username: "christine", role: "christine" };
const press = (u: typeof who.user, fields: Record<string, string>) => {
  who.user = u;
  return personalAction({}, form(fields));
};
const setting = (u: typeof who.user, fields: Record<string, string>) => {
  who.user = u;
  return assistantAction({}, form(fields));
};
const NEW = ["reminders", "shared_lists", "hand_over", "packages", "trips"];
const REMINDER = { do: "reminder-save", title: "Sample bill", area: "personal", board: "josh", who: "josh", kind: "every", n: "1", unit: "month", due: "2026-12-02", lead: "0" };

beforeEach(async () => {
  await setUp();
  for (const f of NEW) setSwitch(f, true);
});
afterEach(tearDown);

function trip(id: number, state = "suggested"): void {
  getDb().prepare("INSERT INTO trips (id, title, starts, ends, state, at) VALUES (?, 'Sample City', '2026-12-18', '2026-12-22', ?, ?)").run(id, state, nowEastern(now()));
  getDb().prepare("INSERT INTO trip_parts (id, trip_id, kind, code, name, address, start_date, end_date, mail_id, thread, mail_at, box) VALUES (?, ?, 'hotel', ?, 'Placeholder Inn', '12 Invented Way', '2026-12-18', '2026-12-22', ?, ?, ?, 'gmail')").run(id, id, `C${id}`, `m${id}`, `t${id}`, nowEastern(now()));
}

describe("who may press what", () => {
  it("both logins use reminders, lists, packages and handing over; signed out does nothing", async () => {
    expect(await press(null, REMINDER)).toEqual({ error: "Sign in first." });
    for (const u of [JOSH, CHRISTINE]) {
      const r = await press(u, { ...REMINDER, who: u.username });
      expect(r.ok).toBe("Saved");
      const id = String(r.id);
      for (const what of ["reminder-done", "reminder-skip"]) expect((await press(u, { do: what, id })).error, what).toBeUndefined();
      expect((await press(u, { do: "give", kind: "reminder", ref: id })).ok).toBe("Given");
      const h = String(givenBy(u.role as "josh")[0].id);
      expect((await press(null, { do: "take-back", id: h })).error).toBe("Sign in first.");
      expect((await press(u, { do: "take-back", id: h })).ok).toBe("Taken back");
      expect((await press(u, { do: "reminder-remove", id })).ok).toBe("Removed");
      const l = await press(u, { do: "list-add", name: `List of ${u.username}` });
      expect((await press(u, { do: "list-remove", id: String(l.id) })).ok).toBe("Removed");
      getDb().prepare("INSERT INTO packages (store, status, box, thread, as_of) VALUES ('Sample Tools', 'shipped', 'gmail', 't', ?)").run(nowEastern(now()));
      expect((await press(u, { do: "package-hide", id: String(listPackages(now())[0].id) })).ok).toBe("Taken off the list");
    }
    expect((await press(JOSH, { do: "constructor" })).error).toBe("That button is not known.");
  });

  it("whether a trip is his is Josh's to say; a packing list is for both", async () => {
    trip(1);
    trip(2);
    for (const [what, id] of [["trip-mine", "1"], ["trip-not-mine", "2"], ["trip-part-remove", "1"]]) {
      expect((await press(CHRISTINE, { do: what, id })).error, what).toBe("Only Josh can do that.");
      expect((await press(null, { do: what, id })).error, what).toBe("Sign in first.");
    }
    expect(allTrips().map((t) => t.id).sort()).toEqual([1, 2]);
    expect((await press(JOSH, { do: "trip-mine", id: "1" })).error).toBeUndefined();
    expect((await press(JOSH, { do: "trip-not-mine", id: "2" })).error).toBeUndefined();
    expect((await press(CHRISTINE, { do: "trip-packing", id: "1", list: "beach" })).ok).toBe("Added to Lists");
  });

  it("nothing works while its switch is off", async () => {
    const lists = sharedLists().length;
    for (const f of NEW) setSwitch(f, false);
    for (const what of ["reminder-save", "reminder-done", "reminder-skip", "reminder-remove", "list-add", "list-remove", "package-hide", "trip-mine", "trip-not-mine", "trip-part-remove", "trip-packing", "give", "take-back", "hand-seen"]) {
      expect(await press(JOSH, { ...REMINDER, do: what, id: "1", name: "New", kind: "list", ref: "1", list: "beach" }), what).toEqual({ error: "That is switched off in Settings." });
    }
    who.user = JOSH;
    expect([GET().status, sharedLists().length]).toEqual([404, lists]);
  });

  it("the three new links open for both logins and nobody else, and hold only the app's own numbers", () => {
    for (const kind of ["reminder", "package", "place"]) {
      const p = toPlace(kind, "7")!;
      expect([mayOpen(p, "josh"), mayOpen(p, "christine"), mayOpen(p, null)]).toEqual([true, true, false]);
      for (const bad of ["https://evil.example", "7a", "-1", ""]) expect(toPlace(kind, bad), bad).toBeNull();
      expect(realAddress(p)).toMatch(/^\/(reminders|packages|trips)$/); // nothing there: the app's own page
    }
  });

  it("no token reaches any of it: no API route, and nothing Claude or Duet can call, touches these", () => {
    const files: string[] = [];
    const walk = (d: string) => fs.readdirSync(d, { withFileTypes: true }).forEach((e) => (e.isDirectory() ? walk(path.join(d, e.name)) : files.push(path.join(d, e.name))));
    walk(path.resolve(__dirname, "../../src/app/api"));
    expect(files.length).toBeGreaterThan(5);
    for (const f of files) expect(fs.readFileSync(f, "utf8"), f).not.toMatch(/lib\/personal\//);
    who.user = null; // what a request with a token and no sign-in is
    expect(GET().status).toBe(401);
  });

  it("the touch screen has the Lists button only with the switch on, and a trip only once it is confirmed", () => {
    trip(3);
    const rows = () => JSON.stringify(touchView(now(), 3, "christine").boards);
    expect([touchView(now(), 3, "christine").lists, rows().includes("Sample City")]).toEqual([true, false]);
    getDb().prepare("UPDATE trips SET state = 'confirmed'").run();
    moveTo(E("2026-12-15T09:00"));
    expect(rows()).toContain("Sample City");
    expect(rows()).not.toContain("C3"); // no confirmation number on a screen anybody can see
    setSwitch("trips", false);
    setSwitch("shared_lists", false);
    expect([touchView(now(), 3, "christine").lists, rows().includes("Sample City")]).toEqual([false, false]);
  });
});

describe("old scheduled checks", () => {
  const state = (key: string) => oldChecks().find((c) => c.key === key)!;
  const evening = (day: string, ran = true) => {
    moveTo(E(`${day}T12:00`));
    if (ran) getDb().prepare("INSERT INTO assistant_runs (reason, started_at, finished_at) VALUES ('schedule', ?, ?)").run(nowEastern(now()), nowEastern(now()));
    moveTo(E(`${day}T21:00`));
    checksTick(now());
  };
  const WEEK = ["2026-12-02", "2026-12-03", "2026-12-04", "2026-12-07", "2026-12-08"];

  it("the eight in the spec, and the permit check is kept", () => {
    expect([OLD_CHECKS.length, state("permits").state]).toEqual([8, "keep"]);
    expect(oldChecks().filter((c) => c.state === "off").map((c) => c.key)).toEqual(["receipts", "morning", "weekly", "crew", "builds"]);
  });
  it("5 working days that ran, weekends passed over, then it may be stopped", () => {
    WEEK.slice(0, 4).forEach((d) => evening(d));
    evening("2026-12-05"); // a Saturday
    expect(state("waiting")).toMatchObject({ state: "counting", days: 4, says: "Keep the old one. 1 more working day to go." });
    evening(WEEK[4]);
    expect(state("waiting")).toMatchObject({ state: "ready", days: NEED });
  });
  it("before 9 PM nothing is judged, and one evening counts once", () => {
    moveTo(E("2026-12-02T20:59"));
    checksTick(now());
    expect(state("waiting").days).toBe(0);
    evening("2026-12-02");
    moveTo(new Date(now().getTime() + 60_000));
    checksTick(now());
    expect(state("waiting").days).toBe(1);
  });
  it.each([
    ["no sweep ran", () => evening("2026-12-09", false), "No sweep ran"],
    ["it had a problem", () => (raiseProblem({ key: "sweep:text_email_sweep", label: "x", reason: "x" }), evening("2026-12-09")), "It had a problem"],
    ["its switch was off", () => (setSwitch("texts", false), evening("2026-12-09"), setSwitch("texts", true)), "Its switch was off"],
    ["he said it was wrong", () => (evening("2026-12-09"), saidWrong("waiting", now())), "You said it was wrong"],
  ])("the count starts again when %s", (_n, spoil, why) => {
    WEEK.forEach((d) => evening(d));
    expect(state("waiting").state).toBe("ready");
    spoil();
    expect(state("waiting")).toMatchObject({ state: "counting", days: 0 });
    expect(state("waiting").wrong).toContain(why);
  });
  it("the weekly preview also needs one preview that came", () => {
    for (const f of ["morning_brief", "weekly_preview"]) setSwitch(f, true);
    const day = (d: string) => (setSetting("morning_sent", d), evening(d));
    ["2026-12-08", "2026-12-09", "2026-12-10", "2026-12-11"].forEach(day);
    expect(state("weekly").days).toBe(4);
    getDb().prepare("DELETE FROM old_check_days").run();
    setSetting("day_settings", "");
    ["2026-12-01", "2026-12-02", "2026-12-03", "2026-12-04", "2026-12-07"].forEach(day);
    expect(state("weekly").state).toBe("ready"); // the 7th is a Monday
  });
  it("Josh alone presses the buttons, and not before it is ready", async () => {
    for (const [u, says] of [[CHRISTINE, /^Only Josh/], [null, /^Sign in/]] as const) {
      expect((await setting(u, { do: "old-stopped", key: "waiting", on: "1" })).error).toMatch(says);
      expect((await setting(u, { do: "old-wrong", key: "waiting" })).error).toMatch(says);
    }
    expect((await setting(JOSH, { do: "old-stopped", key: "waiting", on: "1" })).error).toContain("Keep the old one");
    WEEK.forEach((d) => evening(d));
    expect((await setting(JOSH, { do: "old-stopped", key: "waiting", on: "1" })).ok).toContain("Noted");
    expect(state("waiting").state).toBe("stopped");
    expect((await setting(JOSH, { do: "old-stopped", key: "permits", on: "1" })).error).toContain("not on the list");
    moveTo(new Date(now().getTime() + DAY));
    expect((await setting(JOSH, { do: "old-wrong", key: "waiting" })).ok).toContain("starts again");
  });
});
