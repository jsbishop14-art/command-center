import fs from "node:fs";
import path from "node:path";
import { afterEach, beforeEach, describe, expect, it } from "vitest";
import { listAssistantProblems } from "../../src/lib/assistant/problems";
import { scopesFor } from "../../src/lib/feeds/google";
import { realAddress } from "../../src/lib/links";
import { stubMail } from "../../src/lib/mail/stub";
import { finishNeedsYou } from "../../src/lib/needs/store";
import { askCity, blockedCities, cityTick, isPrivate, readCityPage, robotsAllow, tryCityAgain, type Page } from "../../src/lib/permits/city";
import { cityLink, columnsIn, NotTheTracker, PERMIT_SHEET, readTracker, setSheet, sheetChoice } from "../../src/lib/permits/sheet";
import { listPermits, PERMITS_SOURCE, permitsTick, readPermits } from "../../src/lib/permits/store";
import { cities, from, setUpDay } from "./day-kit";
import { connectGoogle, DAY, E, HOUR, later, moveTo, now, tearDown } from "./sweep-kit";

// CC17 check 2: the one tracker and nothing else, each date once, and the city's page beside it.

const SHEET = "sheet-tracker-0000000001";
const CHECKLIST = "sheet-checklist-00000001";
const LINK = `https://docs.google.com/spreadsheets/d/${SHEET}/edit#gid=0`;
const CITY = "https://permits.sampletown.example/view?id=B-1";
const HEAD = ["Client", "Address", "Permit #", "Stage", "Hold", "Waiting on", "Next action", "Due", "Expires", "Portal password"];
const row = (over: Partial<Record<string, string>> = {}) => HEAD.map((h) => ({ Client: "Sample Alder", Address: "14 Sample Oak St", "Permit #": `=HYPERLINK("${CITY}","B-1")`, Stage: "In review", "Next action": "Call the city", "Portal password": "hunter2-secret", ...over })[h] ?? "");
const put = (...rows: string[][]) => {
  stubMail().sheets[SHEET] = { Tracker: [["Permits"], HEAD, ...rows] };
};
const page = (status: string): Partial<Page> => ({ status: 200, type: "text/html", body: `<table><tr><td>Permit Status:</td><td>${status}</td></tr></table>` });

beforeEach(async () => {
  await setUpDay("permits");
  connectGoogle(PERMIT_SHEET);
  setSheet(LINK, "Tracker");
  put(row());
  stubMail().sheets[CHECKLIST] = { Tracker: [HEAD, row()] };
  cities({});
});
afterEach(tearDown);

describe("only the one sheet and tab", () => {
  it("a checklist's id is refused before Google is asked, and so is another tab", async () => {
    const before = stubMail().requests.length;
    await expect(readTracker({ id: CHECKLIST, tab: "Tracker" }, ["A1:B2"])).rejects.toThrow(NotTheTracker);
    await expect(readTracker({ id: SHEET, tab: "Passwords" }, ["A1:B2"])).rejects.toThrow(NotTheTracker);
    await expect(readTracker(sheetChoice()!, ["Passwords!A1:B2"])).rejects.toThrow(NotTheTracker);
    expect(stubMail().requests.length).toBe(before);
    expect(await readTracker(sheetChoice()!, ["A1:A1"])).toEqual([[["Permits"]]]); // the control: the right one is read
  });
  it("only the headings and the named columns are read, so a password column never leaves Google", async () => {
    await readPermits(now());
    expect(stubMail().reads.every((r) => r.startsWith(`${SHEET} 'Tracker'!`))).toBe(true);
    expect(stubMail().reads.filter((r) => /!J|!A1:(?!AZ10)/.test(r))).toEqual([]);
    expect(JSON.stringify(listPermits())).not.toContain("hunter2");
    expect(columnsIn(["Login", "Portal password", "PIN"])).toEqual({});
  });
  it("the permission asked for is read only, and nothing in the app may write a sheet or read one elsewhere", () => {
    expect(scopesFor(PERMIT_SHEET).filter((s) => /spreadsheets|drive/.test(s))).toEqual(["https://www.googleapis.com/auth/spreadsheets.readonly"]);
    const files: string[] = [];
    const walk = (d: string) => fs.readdirSync(d, { withFileTypes: true }).forEach((e) => (e.isDirectory() ? walk(path.join(d, e.name)) : files.push(path.join(d, e.name))));
    walk(path.resolve(__dirname, "../../src"));
    const uses = (re: RegExp) => files.filter((f) => re.test(fs.readFileSync(f, "utf8"))).map((f) => f.slice(f.indexOf("src/"))).sort();
    // Not counted: Google Cloud's own page for turning the service on, which Problems links to (CC21).
    expect(uses(/(?<!console\.cloud\.google\.com\/apis\/library\/)sheets\.googleapis\.com/)).toEqual(["src/lib/mail/stub.ts", "src/lib/permits/sheet.ts"]);
    expect(uses(/values:(append|update|clear|batchUpdate)|spreadsheets"?\s*,?\s*\{?\s*method/)).toEqual([]);
    expect(uses(/drive\/v3|drive\.readonly/)).toEqual([]);
  });
  it("the link in Settings must be a sheet, and with none chosen nothing is read", async () => {
    for (const bad of ["https://evil.example/spreadsheets/d/x", "short"]) expect(() => setSheet(bad, "Tracker")).toThrow("Paste the link");
    expect(() => setSheet(LINK, "")).toThrow("name of the tab");
    setSheet("", "");
    await expect(readPermits(now())).rejects.toThrow("choose its sheet");
    expect(stubMail().reads).toEqual([]);
  });
  it("a tab without the headings, or one that is gone, is a Problem and keeps what was read", async () => {
    await readPermits(now());
    stubMail().sheets[SHEET] = { Tracker: [["Something"], ["else"]] };
    await expect(readPermits(now())).rejects.toThrow("does not look like");
    delete stubMail().sheets[SHEET];
    await expect(readPermits(now())).rejects.toThrow("404");
    expect(listAssistantProblems().some((p) => p.key === "permits:sheet")).toBe(true);
    expect(listPermits().length).toBe(1);
    put(row());
    await readPermits(now());
    expect(listAssistantProblems().some((p) => p.key === "permits:sheet")).toBe(false);
  });
});

describe("what the tracker brings", () => {
  const titles = () => from(PERMITS_SOURCE).map((i) => i.title).sort();
  it("an item for a date in 7 days, a hold, and an expiry in 60 days, each once", async () => {
    put(row({ Due: "12/9/2026", Hold: "Survey missing", Expires: "1/31/2027" }));
    await readPermits(now());
    const want = ["Permit Sample Alder, B-1 expires Sun Jan 31", "Permit Sample Alder, B-1 has a hold: Survey missing", "Permit Sample Alder, B-1: Call the city is due Wed Dec 9"];
    expect(titles()).toEqual(want);
    await readPermits(now());
    expect(titles()).toEqual(want);
    for (const i of from(PERMITS_SOURCE)) finishNeedsYou(i.id, "josh");
    later(DAY);
    await readPermits(now());
    expect(titles()).toEqual([]);
  });
  it("one day later than each limit there is none", async () => {
    put(row({ Due: "12/10/2026", Hold: "None", Expires: "2/1/2027" }));
    await readPermits(now());
    expect(titles()).toEqual([]);
  });
  it("a date that moves clears the old item, and one that comes near again is new", async () => {
    put(row({ Due: "12/4/2026" }));
    await readPermits(now());
    put(row({ Due: "12/8/2026" }));
    await readPermits(now());
    expect(titles()).toEqual(["Permit Sample Alder, B-1: Call the city is due Tue Dec 8"]);
    put(row({ Stage: "Closed", Due: "12/8/2026" }));
    await readPermits(now());
    expect([titles(), listPermits()]).toEqual([[], []]);
  });
  it("reads every two hours in the day, and never at night", async () => {
    const n = () => stubMail().reads.filter((r) => r.endsWith("A1:AZ10")).length;
    await permitsTick(now());
    later(HOUR);
    await permitsTick(now());
    expect(n()).toBe(1);
    later(HOUR);
    await permitsTick(now());
    expect(n()).toBe(2);
    moveTo(E("2026-12-03T02:00"));
    await permitsTick(now());
    expect(n()).toBe(2);
  });
});

describe("the city's page", () => {
  const city = () => listPermits()[0];
  it("is read twice a day and shown with its time; the tracker's own stage stays", async () => {
    await readPermits(now());
    cities({ [CITY]: page("Issued") });
    await cityTick(now());
    expect([city().cityStatus, city().cityAt, city().stage]).toEqual(["Issued", "2026-12-02T15:00:00-05:00", "In review"]);
    cities({ [CITY]: page("Finaled") });
    later(HOUR);
    await cityTick(now());
    expect(city().cityStatus).toBe("Issued");
    moveTo(E("2026-12-03T07:00"));
    await cityTick(now());
    expect(city().cityStatus).toBe("Finaled");
    expect(realAddress({ to: "permit", id: city().key })).toBe(CITY);
  });
  it("a changed page keeps the last answer and says so; no answer the same", async () => {
    await readPermits(now());
    cities({ [CITY]: page("Issued") });
    await cityTick(now());
    cities({ [CITY]: { status: 200, body: "<h1>New site</h1>" } });
    moveTo(E("2026-12-03T07:00"));
    await cityTick(now());
    expect([city().cityStatus, city().cityNote]).toEqual(["Issued", "No status could be found on the page"]);
    cities({ [CITY]: { down: true } });
    moveTo(E("2026-12-03T13:00"));
    await cityTick(now());
    expect([city().cityStatus, city().cityNote]).toEqual(["Issued", "The city's site did not answer"]);
  });
  it.each([
    ["turned down", { status: 403 }],
    ["a robot check", { status: 200, body: "<div>Verify you are human</div>" }],
    ["a sign-in", { status: 200, body: '<form><input name="p" type="password"></form>' }],
    ["a move to a sign-in", { status: 302, location: "https://permits.sampletown.example/login" }],
  ])("blocked by %s: not available, and not asked again until he says", async (_n, p) => {
    await readPermits(now());
    cities({ [CITY]: p });
    await cityTick(now());
    expect([city().cityStatus, city().cityNote, blockedCities().map((c) => c.host)]).toEqual(["", "Not available", ["permits.sampletown.example"]]);
    cities({ [CITY]: page("Issued") });
    moveTo(E("2026-12-03T07:00"));
    await cityTick(now());
    expect(city().cityNote).toBe("Not available");
    tryCityAgain("permits.sampletown.example");
    await cityTick(now());
    expect([city().cityStatus, blockedCities()]).toEqual(["Issued", []]);
  });
  it("robots.txt is asked first and obeyed", async () => {
    cities({ [CITY]: page("Issued"), "https://permits.sampletown.example/robots.txt": { status: 200, type: "text/plain", body: "User-agent: *\nDisallow: /view" } });
    expect((await askCity(CITY)).kind).toBe("blocked");
    expect(robotsAllow("User-agent: other\nDisallow: /", "/view")).toBe(true);
    expect(robotsAllow("User-agent: *\nDisallow: /\nAllow: /view", "/view?id=1")).toBe(true);
    expect(robotsAllow("User-agent: *\nDisallow: /*.pdf$", "/a.pdf")).toBe(false);
  });
  it("a page is only ever read: no form is sent and no cookie or sign-in is given", () => {
    const code = fs.readFileSync(path.resolve(__dirname, "../../src/lib/permits/city.ts"), "utf8");
    expect(code).not.toMatch(/method:|cookie|authorization|getSecret|accessToken/i);
  });
  it("only public pages: not this network, not a number, not a Google file", () => {
    for (const bad of ["http://permits.sampletown.example/", "https://127.0.0.1/", "https://localhost/", "https://u:p@city.example/", "https://city.example:8443/", `https://docs.google.com/spreadsheets/d/${CHECKLIST}`, "https://mac.local/", "javascript:alert(1)"]) expect(cityLink(bad), bad).toBe("");
    expect(cityLink(CITY)).toBe(CITY);
    for (const ip of ["10.0.0.1", "192.168.1.1", "127.0.0.1", "169.254.1.1", "::1", "fd00::1", "::ffff:10.0.0.1", "172.20.0.1", "100.70.0.1"]) expect(isPrivate(ip), ip).toBe(true);
    expect([isPrivate("8.8.8.8"), isPrivate("2606:4700::1")]).toEqual([false, false]);
  });
  it("reads a status written in one line or beside its label, never a heading", () => {
    const read = (body: string) => readCityPage({ status: 200, type: "text/html", body, location: "" });
    expect(read("<p>Status: Under Review</p>")).toEqual({ kind: "read", status: "Under Review" });
    expect(read("<th>Status</th><th>Date</th>")).toEqual({ kind: "changed" });
    expect(read('<p>Status: Issued</p><input type="password">')).toEqual({ kind: "read", status: "Issued" });
  });
});
