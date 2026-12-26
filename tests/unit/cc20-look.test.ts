import fs from "node:fs";
import path from "node:path";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

const who = vi.hoisted(() => ({ user: null as null | { username: string; role: string } }));
vi.mock("../../src/lib/auth", () => ({ currentUser: () => who.user }));
vi.mock("next/cache", () => ({ revalidatePath: () => {} }));

import { weekAction } from "../../src/app/(app)/home/actions";
import { assistantAction } from "../../src/app/(app)/settings/assistant-actions";
import { buildMenu, footMenu, tabAt, type MenuFacts } from "../../src/components/menu";
import { FEATURES, listFeatures } from "../../src/lib/assistant/features";
import { getPeople } from "../../src/lib/assistant/settings";
import { getDay } from "../../src/lib/day/settings";
import { getDb } from "../../src/lib/db";
import { forHome, greeting, homeOrder, needWords, tileButton } from "../../src/lib/home/view";
import { allowedAddress } from "../../src/lib/mail/send";
import { addNeedsYou, listNeedsYou } from "../../src/lib/needs/store";
import { SECRET_DEFS } from "../../src/lib/secrets";
import { CATEGORIES, categoryOf, placeOfGoogle } from "../../src/lib/settings/places";
import { myKey, urgentHours } from "../../src/lib/texts/settings";
import { ago, count, E, HOUR, now, setUp, tearDown } from "./sweep-kit";

// CC20: where everything is on Settings, what is in the menu for whom, what Home shows first, and who may
// press the new buttons. Every name is invented.

const JOSH = { username: "josh", role: "josh" };
const CHRISTINE = { username: "christine", role: "christine" };
const form = (o: Record<string, string | string[]>) => {
  const f = new FormData();
  for (const [k, v] of Object.entries(o)) for (const x of [v].flat()) f.append(k, x);
  return f;
};
const save = (u: typeof who.user, o: Record<string, string>) => {
  who.user = u;
  return assistantAction({}, form(o));
};

beforeEach(async () => void (await setUp()));
afterEach(tearDown);

describe("Settings by category", () => {
  const placed = (kind: "features" | "secrets") => CATEGORIES.flatMap((c) => c[kind]);
  it("every switch and every key in the code is in one category, and nothing else is", () => {
    expect(placed("features").sort()).toEqual(FEATURES.map((f) => f.key).sort());
    expect(placed("secrets").sort()).toEqual(SECRET_DEFS.map((s) => s.name).sort());
    expect([CATEGORIES.length, placed("features").length, placed("secrets").length]).toEqual([11, 40, 11]);
    expect(placed("features")).not.toContain("made_up_switch"); // the control
  });
  it("the four old links and every link in the code open a category; a made-up one does not", () => {
    expect(["#assistant", "#texts", "#jobs-day", "#audit-accounts"].map(categoryOf)).toEqual(["claude", "messages", "jobs", "money"]);
    expect([categoryOf("#nowhere"), categoryOf("")]).toEqual([null, null]);
    const files: string[] = [];
    const walk = (d: string) => fs.readdirSync(d, { withFileTypes: true }).forEach((e) => (e.isDirectory() ? walk(path.join(d, e.name)) : files.push(path.join(d, e.name))));
    walk(path.resolve(__dirname, "../../src"));
    const links = files.flatMap((f) => [...fs.readFileSync(f, "utf8").matchAll(/\/settings#([\w-]+)/g)].map((m) => m[1]));
    expect(links.length).toBeGreaterThan(8);
    for (const l of links) expect(categoryOf(l), l).not.toBeNull();
    expect(["cal:josh_work", "gmail", "intake", "permits"].map(placeOfGoogle)).toEqual(["day", "accounts", "inbox", "jobs"]);
  });
  it("what a feature still needs names a place that is there, never above or below", () => {
    const labels = CATEGORIES.map((c) => c.label);
    const said = listFeatures().flatMap((f) => [f.detail, ...f.setup]);
    expect(said.length).toBeGreaterThan(60);
    for (const s of said) {
      expect(s).not.toMatch(/\b(above|below)\b/i);
      const under = /\bunder (.+?)(?:,|$)/.exec(s)?.[1];
      if (under) expect(labels.some((l) => under.startsWith(l)), s).toBe(true);
    }
  });
  it("a card saves its own part and nothing of the others", async () => {
    const day = getDay();
    expect(await save(JOSH, { do: "day", crewAt: "16:15", crewTextAt: "18:30" })).toEqual({ ok: "Saved" });
    expect(await save(CHRISTINE, { do: "day", cushion: "20" })).toEqual({ ok: "Saved" });
    expect(getDay()).toEqual({ ...day, crewAt: "16:15", crewTextAt: "18:30", cushion: 20 });
    expect((await save(JOSH, { do: "day", cushion: "" })).error).toBeTruthy(); // empty is said, not kept as the old one

    const people = getPeople();
    await save(JOSH, { do: "people", cardEndings: "1111\n2222" });
    expect(getPeople()).toEqual({ ...people, cardEndings: ["1111", "2222"] });
    await save(CHRISTINE, { do: "people", workContacts: "+15615550120", groupChats: "", leaveOut: "" });
    expect(getPeople()).toMatchObject({ cardEndings: ["1111", "2222"], workContacts: ["+15615550120"] });

    const number = myKey();
    await save(JOSH, { do: "texts", hours: "3" });
    expect([urgentHours(), myKey()]).toEqual([3, number]);
    await save(JOSH, { do: "sweep-mail", receipt: "receipts@books.example" });
    expect([allowedAddress("summary"), allowedAddress("receipt")]).toEqual(["josh@work.example", "receipts@books.example"]);
  });
  it("a part on its own is refused to Christine as the whole was, and to nobody signed in", async () => {
    for (const f of [{ do: "texts", number: "561-555-0177" }, { do: "sweep-mail", work: "x@evil.example" }, { do: "sweep-mail", receipt: "x@evil.example" }] as Record<string, string>[]) {
      expect((await save(CHRISTINE, f)).error, JSON.stringify(f)).toMatch(/^Only Josh/);
      expect((await save(null, f)).error).toBeTruthy();
    }
    expect((await save(null, { do: "day", cushion: "45" })).error).toBeTruthy();
    expect([allowedAddress("summary"), allowedAddress("receipt"), myKey()]).toEqual(["josh@work.example", "", "p:5615550100"]);
    expect(getDay().cushion).toBe(10);
  });
});

describe("the menu", () => {
  const none: MenuFacts = { inboxCount: 0, buildsBadge: 0, needsYou: null, texts: null, calls: null, summary: null, receipts: null, audit: false, day: false, permits: false, reminders: false, lists: false, packages: false, trips: false, handOver: false };
  const all: MenuFacts = { ...none, inboxCount: 2, needsYou: 3, texts: 1, calls: 1, summary: 0, receipts: 4, audit: true, day: true, permits: true, reminders: true, lists: true, packages: true, trips: true, handOver: true };
  const shape = (f: MenuFacts) => buildMenu(f).flatMap((g) => g.entries.map((e) => (e.tabs.length > 1 ? `${e.label}: ${e.tabs.map((t) => t.label).join(", ")}` : e.label)));
  it("as drawn, with everything on", () => {
    expect(shape(all)).toEqual([
      "Home", "Needs you", "Day", "Jobs and projects", "Schedule and permits: Schedule, Permits", "Deals and contacts: Deals, Contacts", "Money and receipts: Money, Receipts, Statement audit",
      "Inbox: Inbox, Awaiting reply", "Texts and calls: Texts, Missed calls, Summary, Phone lookup", "Lists and reminders: Lists, Reminders, Packages, Trips, Handed over", "Kanban",
    ]);
    expect(footMenu(all).map((e) => e.label)).toEqual(["Builds", "Problems", "Touch screen", "Settings"]);
  });
  it("with everything off, and for Christine: no entry or tab for what is not there", () => {
    expect(shape(none)).toEqual(["Home", "Jobs and projects", "Schedule", "Deals and contacts: Deals, Contacts", "Money", "Inbox: Inbox, Awaiting reply", "Phone lookup", "Kanban"]);
    const hers = JSON.stringify(buildMenu({ ...all, texts: null, calls: null, summary: null })); // what the layout gives her
    for (const p of ["/texts", "/missed-calls", "/summary"]) expect(hers).not.toContain(`"${p}"`);
    expect(hers).toContain('"/phone"');
  });
  it("finds the tab a page belongs to", () => {
    const e = [...buildMenu(all).flatMap((g) => g.entries), ...footMenu(all)];
    const at = (p: string) => tabAt(e, p)?.tab.label;
    expect(["/kanban", "/kanban/problems", "/day/abc", "/missed-calls", "/nowhere"].map(at)).toEqual(["Kanban", "Problems", "Day", "Missed calls", undefined]);
  });
});

describe("Home", () => {
  it("greets by the clock and counts in words", () => {
    expect(["2026-12-02T06:00", "2026-12-02T12:00", "2026-12-02T17:00"].map((t) => greeting("Josh", E(t)))).toEqual(["Good morning, Josh", "Good afternoon, Josh", "Good evening, Josh"]);
    expect([0, 1, 2, 12].map(needWords)).toEqual(["Nothing needs you.", "One thing needs you.", "Two things need you.", "12 things need you."]);
  });
  it("pinned and urgent first, then due today or past due, then the oldest", () => {
    const add = (ref: string, hours: number, over = {}) => addNeedsYou({ source: "t", sourceLabel: "T", ref, title: ref, at: new Date(ago(hours * HOUR)).toISOString(), ...over });
    add("new", 1);
    add("old", 90);
    add("k:due:2026-12-02", 2, { source: "permits" });
    add("k:due:2026-12-09", 3, { source: "permits" });
    add("waits", 1, { source: "urgent-text", onlyJosh: true });
    add("pinned", 5, { pinned: true });
    const order = homeOrder(listNeedsYou("josh", now(), "josh"), now()).map((i) => i.sourceRef);
    expect(order).toEqual(["pinned", "waits", "k:due:2026-12-02", "old", "k:due:2026-12-09", "new"]);
  });
  it("what is made from Josh's messages: on his own board for him, nowhere else and never for Christine", () => {
    for (const board of ["josh", "christine", "bishops"] as const) addNeedsYou({ source: "sweep", sourceLabel: "Question", ref: `m-${board}`, board, title: "PRIVATE", onlyJosh: true });
    addNeedsYou({ source: "t", sourceLabel: "T", ref: "open", title: "For both" });
    const seen = (viewer: "josh" | "christine", board: "josh" | "christine" | "bishops") => forHome(listNeedsYou(board, now(), viewer), board).filter((i) => i.onlyJosh).length;
    expect(seen("josh", "josh")).toBeGreaterThan(0); // the control
    expect([seen("josh", "bishops"), seen("josh", "christine"), seen("christine", "josh"), seen("christine", "christine"), seen("christine", "bishops")]).toEqual([0, 0, 0, 0, 0]);
  });
  it("an item with words to read first is opened from its tile, never sent", () => {
    const item = (over: object) => addNeedsYou({ source: "t", sourceLabel: "T", ref: JSON.stringify(over), title: "x", ...over }).item;
    const run = { kind: "run" as const, label: "Send", run: "sweep-send" };
    expect(tileButton(item({ draft: "Yes", actions: [run] }))).toMatchObject({ kind: "link", href: "/needs-you" });
    expect(tileButton(item({ actions: [run] }))).toEqual(run);
    expect(tileButton(item({}))).toMatchObject({ kind: "finish" });
  });
  it("the buttons on the week: both logins, and refused signed out", async () => {
    who.user = null;
    expect(await weekAction({}, form({ do: "same", key: ["a", "b"] }))).toEqual({ error: "Sign in first." });
    expect(count("week_answers")).toBe(0);
    for (const u of [JOSH, CHRISTINE]) {
      who.user = u;
      expect((await weekAction({}, form({ do: "same", key: ["ez:1@2026-12-02", "josh_work:2@2026-12-02"] }))).error).toMatch(/calendar|week|there/i); // read, and answered: nothing by that name
      expect(await weekAction({}, form({ do: "erase", key: ["a", "b"] }))).toEqual({ error: "That button is not known." });
    }
    expect(getDb().prepare("SELECT count(*) AS n FROM week_answers").get()).toEqual({ n: 0 });
  });
});
