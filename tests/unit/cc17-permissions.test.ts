import fs from "node:fs";
import path from "node:path";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

// CC17: every new button and page for each login and token, called without the screen. The screens
// themselves are in tests/e2e/cc17-jobs-day.e2e.ts.

const who = vi.hoisted(() => ({ user: null as null | { id: number; username: string; role: string } }));
vi.mock("../../src/lib/auth", () => ({ currentUser: () => who.user }));
vi.mock("next/cache", () => ({ revalidatePath: () => {} }));

import { flexibleAction } from "../../src/app/(app)/day/actions";
import { cityAgainAction, readPermitsAction } from "../../src/app/(app)/permits/actions";
import { assistantAction } from "../../src/app/(app)/settings/assistant-actions";
import { punchAction } from "../../src/app/(app)/texts/actions";
import { getDb } from "../../src/lib/db";
import { DAY_DEFAULTS, getDay } from "../../src/lib/day/settings";
import { findStop } from "../../src/lib/day/stops";
import { stubMail } from "../../src/lib/mail/stub";
import { mayOpen, toPlace } from "../../src/lib/links";
import { blockedCities } from "../../src/lib/permits/city";
import { PERMIT_SHEET, setSheet, sheetChoice } from "../../src/lib/permits/sheet";
import { called, cities, OAK, setUpDay, stopNamed } from "./day-kit";
import { CALS, connectGoogle, event, tearDown } from "./sweep-kit";

const form = (o: Record<string, string>) => {
  const f = new FormData();
  for (const [k, v] of Object.entries(o)) f.set(k, v);
  return f;
};
const JOSH = { id: 1, username: "josh", role: "josh" };
const CHRISTINE = { id: 2, username: "christine", role: "christine" };
const as = async <T,>(u: typeof who.user, f: () => Promise<T>): Promise<T> => {
  who.user = u;
  return f();
};
const LINK = "https://docs.google.com/spreadsheets/d/sheet-tracker-0000000001/edit";
const PUNCH = { job: "job-oak", title: "Fix the faucet", location: "Kitchen", note: "", formId: "form-0001" };
const TIMES = Object.fromEntries(Object.entries({ ...DAY_DEFAULTS, cushion: 25, base: "2 New Rd, Sample Town" }).map(([k, v]) => [k, String(v)]));

beforeEach(async () => {
  await setUpDay("punch_items", "permits", "day_plan");
  connectGoogle(PERMIT_SHEET);
  cities({});
});
afterEach(tearDown);

describe("who may press what", () => {
  it("a punch item is Josh's alone", async () => {
    for (const u of [CHRISTINE, null]) expect(await as(u, () => punchAction({}, form(PUNCH)))).toEqual({ error: "Only Josh can use this screen." });
    expect(called("add_punch_item")).toEqual([]);
    expect(await as(JOSH, () => punchAction({}, form(PUNCH)))).toEqual({ ok: "Added to Sample Oak Kitchen." });
  });
  it("the permit tracker's sheet is Josh's to choose; the times are for both; signed out changes nothing", async () => {
    expect((await as(CHRISTINE, () => assistantAction({}, form({ do: "permit-sheet", link: LINK, tab: "T" })))).error).toMatch(/^Only Josh/);
    expect((await as(null, () => assistantAction({}, form({ do: "day", ...TIMES })))).error).toBe("Sign in first.");
    expect([sheetChoice(), getDay().cushion]).toEqual([null, 10]);
    expect((await as(CHRISTINE, () => assistantAction({}, form({ do: "day", ...TIMES })))).ok).toBe("Saved");
    expect(getDay()).toMatchObject({ cushion: 25, base: "2 New Rd, Sample Town" });
    expect((await as(JOSH, () => assistantAction({}, form({ do: "day", ...TIMES, cushion: "" })))).error).toContain("cushion");
    expect((await as(JOSH, () => assistantAction({}, form({ do: "permit-sheet", link: LINK, tab: "T" })))).ok).toBe("Saved");
    expect(sheetChoice()?.tab).toBe("T");
  });
  it("a sheet that is refused leaves the one before it", async () => {
    setSheet(LINK, "T");
    getDb().prepare("INSERT INTO permits (key, client, address, number, stage, hold, waiting_on, next_action, due, expires, link, at) VALUES ('k', 'A', '', '1', '', '', '', '', NULL, NULL, '', '')").run();
    expect((await as(JOSH, () => assistantAction({}, form({ do: "permit-sheet", link: "nope", tab: "T" })))).error).toContain("Paste the link");
    expect([sheetChoice()?.tab, (getDb().prepare("SELECT count(*) AS n FROM permits").get() as { n: number }).n]).toEqual(["T", 1]);
  });
  it("Time can move and the Permits buttons: both logins, never signed out", async () => {
    event(CALS.work, "Site", "2026-12-03T09:00", "2026-12-03T10:00", { location: OAK });
    const { ref } = await stopNamed("Site");
    await as(null, () => flexibleAction(form({ ref, on: "1" })));
    expect(findStop(ref)!.flexible).toBe(false);
    await as(CHRISTINE, () => flexibleAction(form({ ref, on: "1" })));
    expect(findStop(ref)!.flexible).toBe(true);
    await as(JOSH, () => flexibleAction(form({ ref, on: "0" })));
    expect(findStop(ref)!.flexible).toBe(false);

    setSheet(LINK, "T");
    getDb().prepare("INSERT INTO city_sites (host, why, at) VALUES ('city.example', 'x', '')").run();
    await as(null, () => readPermitsAction());
    await as(null, () => cityAgainAction(form({ host: "city.example" })));
    expect([stubMail().reads.length, stubMail().requests.filter((r) => r.includes("spreadsheets")).length, blockedCities().length]).toEqual([0, 0, 1]);
    await as(CHRISTINE, () => readPermitsAction());
    expect(stubMail().requests.filter((r) => r.includes("spreadsheets")).length).toBe(1);
    await as(CHRISTINE, () => cityAgainAction(form({ host: "city.example" })));
    expect(blockedCities()).toEqual([]);
  });
  it("the two new links open for both logins and nobody else", () => {
    for (const kind of ["permit", "map"]) {
      const p = toPlace(kind, "0123456789abcdef")!;
      expect([mayOpen(p, "josh"), mayOpen(p, "christine"), mayOpen(p, null)]).toEqual([true, true, false]);
      expect(toPlace(kind, "https://evil.example")).toBeNull();
    }
  });
});

it("no token reaches any of it: no API route touches the day, the jobs or the permits", () => {
  const files: string[] = [];
  const walk = (d: string) => fs.readdirSync(d, { withFileTypes: true }).forEach((e) => (e.isDirectory() ? walk(path.join(d, e.name)) : files.push(path.join(d, e.name))));
  walk(path.resolve(__dirname, "../../src/app/api"));
  expect(files.length).toBeGreaterThan(5);
  for (const f of files) expect(fs.readFileSync(f, "utf8"), f).not.toMatch(/lib\/(day|jobs|permits)\//);
});
