import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { TEST_SECRET_KEY, useTempDb, useTempKanban } from "./helpers";
import { getDb } from "../../src/lib/db";
import { runMigrations } from "../../src/lib/migrations";
import { setSecret } from "../../src/lib/secrets";
import { ensureLayout } from "../../src/lib/kanban/store";
import { listPending } from "../../src/lib/kanban/pending";
import { nowEastern } from "../../src/lib/kanban/time";
import { awaitingReply } from "../../src/lib/feeds/awaiting";
import { listCalendarEvents, listIntakeMessages, listSentThreads, prefetchGmailLive, readCalendarDay } from "../../src/lib/feeds/google-read";
import { listFeedProblems, liveGoogle, scopesFor, writeBundle, type Target } from "../../src/lib/feeds/google";
import { eventsOnDate, replaceEvents, setFeedConnectedAt } from "../../src/lib/feeds/store";
import { pollIntake } from "../../src/lib/feeds/intake";
import { resetStubMail, stubGoogle, stubMail, type StubEvent, type StubMessage } from "../../src/lib/mail/stub";

// CC19 checks 8 and 9: Home's Gmail and calendars, on the very path the Mac mini uses. A real-looking client
// is set, so liveGoogle() is true, and fetch itself is replaced by the stand-in: nothing leaves this Mac.

const NOW = new Date("2026-12-16T12:00:00-05:00");
const ago = (hours: number) => NOW.getTime() - hours * 3_600_000;
const key = (t: Target) => (t.kind === "calendar" ? `cal:${t.slug}` : t.kind);
let asked: { target: string; url: URL }[] = [];
let refuse: string | null = null;

beforeEach(() => {
  process.env.CC_SECRET_KEY = TEST_SECRET_KEY;
  delete process.env.CC_STUB_GOOGLE;
  useTempDb();
  useTempKanban();
  runMigrations(getDb());
  ensureLayout();
  process.env.CC_LIVE_FEEDS = "1";
  setSecret("google_oauth_client_id", "invented", "test");
  setSecret("google_oauth_client_secret", "invented", "test");
  for (const t of [{ kind: "gmail" }, { kind: "intake" }, ...["josh_work", "josh_personal", "christine"].map((slug) => ({ kind: "calendar", slug }))] as Target[]) {
    writeBundle(t, { accessToken: key(t), refreshToken: "r", expiry: "2099-01-01T00:00:00Z", scope: scopesFor(t).join(" "), account: "" }, "test");
  }
  resetStubMail();
  asked = [];
  refuse = null;
  // The sign-in names the connection, so the stand-in answers for the mailbox that was really asked.
  vi.stubGlobal("fetch", async (url: string, init: RequestInit) => {
    const u = new URL(url);
    if (!["gmail.googleapis.com", "www.googleapis.com"].includes(u.hostname)) throw new Error(`unexpected address ${u.hostname}`);
    const target = new Headers(init.headers).get("authorization")!.replace("Bearer ", "");
    asked.push({ target, url: u });
    return target === refuse ? new Response("{}", { status: 401 }) : stubGoogle(target, url, init);
  });
});
afterEach(() => {
  vi.unstubAllGlobals();
  for (const k of ["CC_LIVE_FEEDS"]) delete process.env[k];
});

let n = 0;
function put(threadId: string, hours: number, over: Partial<StubMessage> = {}): void {
  stubMail().messages.push({ id: `m${++n}`, threadId, at: ago(hours), from: "Pat Sample <pat@client.example>", to: "josh@work.example", subject: "Sample", body: "Sample words", ...over });
}
const mine = (threadId: string, hours: number, over: Partial<StubMessage> = {}) =>
  put(threadId, hours, { from: "Josh <josh@work.example>", to: "Pat Sample <pat@client.example>", labels: ["SENT"], ...over });

describe("check 8: Awaiting reply reads the real threads", () => {
  it("runs on the live path, and only against the stand-in", () => expect(liveGoogle()).toBe(true));

  it("lists his sent threads with no answer, across pages, and none that were answered", async () => {
    stubMail().page = 2;
    for (let i = 0; i < 7; i++) mine(`wait${i}`, 72 + i, { subject: `Waiting ${i}`, body: "It's ready & waiting" });
    put("answered", 90);
    mine("answered", 80);
    put("answered", 60);
    // Several messages: he answered last.
    put("long", 100);
    mine("long", 90);
    put("long", 80);
    mine("long", 75, { subject: "Re: Long one" });
    await prefetchGmailLive(NOW);
    const sent = listSentThreads(NOW);
    expect(sent.map((t) => t.id).sort()).toEqual(["long", ...Array.from({ length: 7 }, (_, i) => `wait${i}`)].sort());
    expect(sent.find((t) => t.id === "wait0")).toMatchObject({ to: "pat@client.example", toName: "Pat Sample", subject: "Waiting 0", snippet: "It's ready & waiting", lastMessageAt: new Date(ago(72)).toISOString() });
    expect(awaitingReply(NOW)).toHaveLength(8);
    const pages = asked.filter((a) => a.url.pathname.endsWith("/threads"));
    expect(pages.length).toBe(5); // 9 threads he wrote in, two at a time
    expect(asked.every((a) => a.target === "gmail" || a.target === "intake")).toBe(true);
    // Only the headers are asked for, never a message's words.
    expect(asked.filter((a) => a.target === "gmail" && /threads\//.test(a.url.pathname)).every((a) => a.url.searchParams.get("format") === "metadata")).toBe(true);
  });

  it("passes over drafts, automatic answers, notes to himself and old threads", async () => {
    mine("drafted", 80);
    put("drafted", 10, { from: "Josh <josh@work.example>", labels: ["DRAFT"] }); // still waiting: only a draft since
    mine("away", 80);
    put("away", 79, { headers: { "Auto-Submitted": "auto-replied" } }); // out of office is not an answer
    mine("self", 80, { to: "josh@work.example" });
    mine("old", 24 * 40);
    mine("quoted", 70, { to: '"Sample, Pat" <pat@client.example>, other@x.example' });
    await prefetchGmailLive(NOW);
    expect(listSentThreads(NOW).map((t) => t.id).sort()).toEqual(["away", "drafted", "quoted"]);
    expect(listSentThreads(NOW).find((t) => t.id === "quoted")).toMatchObject({ to: "pat@client.example", toName: "Sample, Pat" });
  });
});

describe("check 8: note intake reads the intake mailbox", () => {
  const note = (over: Partial<StubMessage>) => put(`n${n}`, 5, { box: "intake", from: "Josh <josh@work.example>", to: "notes@intake.example", ...over });

  it("makes one note per message, across pages, by email and by text", async () => {
    stubMail().page = 2;
    note({ subject: "Order tile", body: "Two boxes extra\n\nOn Tue, Dec 15, 2026 at 9:00 AM Pat wrote:\n> old words" });
    note({ from: "5615550100@vtext.com", subject: "", body: "Call the inspector" });
    note({ from: "5615550100@mms.att.net", subject: "(no subject)", body: "", files: [{ name: "text_0.txt", type: "text/plain", data: Buffer.from("Check the gate code").toString("base64") }] });
    note({ subject: "Only a subject", body: "" });
    note({ from: "Google <no-reply@accounts.google.com>", subject: "Security alert", body: "New sign-in" });
    put("work", 5, { body: "In his work mail, so not a note" });
    await prefetchGmailLive(NOW);
    expect(listIntakeMessages().map((m) => [m.via, m.text]).sort()).toEqual([
      ["email", "Only a subject"],
      ["email", "Order tile\nTwo boxes extra"],
      ["sms", "Call the inspector"],
      ["sms", "Check the gate code"],
    ]);
    expect(asked.filter((a) => a.target === "intake" && a.url.pathname.endsWith("/messages"))).toHaveLength(3);
    expect(pollIntake(nowEastern(NOW)).created).toHaveLength(4);
    await prefetchGmailLive(NOW);
    expect(pollIntake(nowEastern(NOW)).created).toHaveLength(0);
    expect(listPending()).toHaveLength(4);
  });

  it("one mailbox that needs signing in again does not stop the other", async () => {
    mine("wait", 80);
    note({ subject: "A note", body: "words" });
    refuse = "gmail";
    await prefetchGmailLive(NOW);
    expect(listFeedProblems().map((p) => p.target)).toEqual(["gmail"]);
    expect(listIntakeMessages()).toHaveLength(1);
  });

  it("a mailbox that fails says so, and the other is still read", async () => {
    note({ subject: "A note", body: "words" });
    stubMail().fail = "/threads";
    await expect(prefetchGmailLive(NOW)).rejects.toThrow(/error \(500\)/);
    expect(listIntakeMessages()).toHaveLength(1);
  });
});

describe("check 9: Home calendars ask by calendar id, at the right times", () => {
  const add = (slug: string, e: Partial<StubEvent>) => (stubMail().events[`cal:${slug}`] ??= []).push({ id: `e${++n}`, summary: "Sample", start: {}, end: {}, ...e });
  const at = (start: string, end: string) => ({ start: { dateTime: start }, end: { dateTime: end } });

  it("asks each connected account for its own calendar, never for a name like josh_work", async () => {
    for (const slug of ["josh_work", "josh_personal", "christine"]) await listCalendarEvents(slug, "2026-12-16");
    expect(asked.map((a) => a.target)).toEqual(["cal:josh_work", "cal:josh_personal", "cal:christine"]);
    expect(asked.every((a) => a.url.pathname === "/calendar/v3/calendars/primary/events")).toBe(true);
    expect(asked.some((a) => decodeURIComponent(a.url.href).includes("josh_work"))).toBe(false);
  });

  // The clocks change on 2026-11-01 (back) and 2027-03-14 (ahead).
  it.each([
    ["2026-07-15", "2026-07-15T04:00:00.000Z", "2026-07-16T04:00:00.000Z", "2026-07-15T13:00:00Z", "2026-07-15T09:00:00-04:00"],
    ["2026-10-31", "2026-10-31T04:00:00.000Z", "2026-11-01T04:00:00.000Z", "2026-10-31T13:00:00Z", "2026-10-31T09:00:00-04:00"],
    ["2026-11-01", "2026-11-01T04:00:00.000Z", "2026-11-02T05:00:00.000Z", "2026-11-01T14:00:00Z", "2026-11-01T09:00:00-05:00"],
    ["2027-03-13", "2027-03-13T05:00:00.000Z", "2027-03-14T05:00:00.000Z", "2027-03-13T14:00:00Z", "2027-03-13T09:00:00-05:00"],
    ["2027-03-14", "2027-03-14T05:00:00.000Z", "2027-03-15T04:00:00.000Z", "2027-03-14T13:00:00Z", "2027-03-14T09:00:00-04:00"],
  ])("on %s the day and a 9:00 AM event are right", async (day, from, to, utc, shown) => {
    add("josh_work", at(utc, new Date(Date.parse(utc) + 3_600_000).toISOString()));
    const got = await readCalendarDay("josh_work", day);
    expect([asked[0].url.searchParams.get("timeMin"), asked[0].url.searchParams.get("timeMax")]).toEqual([from, to]);
    expect(got.map((e) => e.startsAt)).toEqual([shown]);
  });

  it("reads every page, drops deleted events, and knows the days of an all-day event", async () => {
    stubMail().page = 2;
    for (let h = 13; h < 18; h++) add("josh_work", { summary: `At ${h}`, ...at(`2026-12-16T${h}:00:00-05:00`, `2026-12-16T${h}:30:00-05:00`) });
    add("josh_work", { summary: "Deleted", status: "cancelled", ...at("2026-12-16T10:00:00-05:00", "2026-12-16T11:00:00-05:00") });
    add("josh_work", { summary: "Trip", start: { date: "2026-12-15" }, end: { date: "2026-12-18" } });
    add("josh_work", { summary: "Overnight", ...at("2026-12-15T22:00:00-05:00", "2026-12-16T02:00:00-05:00") });
    const got = await readCalendarDay("josh_work", "2026-12-16");
    expect(asked.length).toBe(4);
    expect(got.map((e) => [e.title, e.startsAt.slice(0, 16), e.allDay])).toEqual([
      ["Trip", "2026-12-16T00:00", true],
      ["Overnight", "2026-12-16T00:00", false],
      ...[13, 14, 15, 16, 17].map((h) => [`At ${h}`, `2026-12-16T${h}:00`, false]),
    ]);
    // An all-day event's end day is the day after its last.
    expect((await readCalendarDay("josh_work", "2026-12-18")).map((e) => e.title)).toEqual([]);
  });

  it("the same invitation on two calendars shows on both", async () => {
    for (const slug of ["josh_work", "christine"]) {
      add(slug, { id: "shared", ...at("2026-12-16T10:00:00-05:00", "2026-12-16T11:00:00-05:00") });
      setFeedConnectedAt(slug, nowEastern(NOW));
      replaceEvents(slug, await listCalendarEvents(slug, "2026-12-16"), nowEastern(NOW));
    }
    expect(eventsOnDate("2026-12-16").map((e) => e.feed).sort()).toEqual(["christine", "josh_work"]);
  });

  it("a refused sign-in raises a Problem and shows nothing", async () => {
    refuse = "cal:christine";
    expect(await listCalendarEvents("christine", "2026-12-16")).toEqual([]);
    expect(listFeedProblems().map((p) => p.target)).toEqual(["cal:christine"]);
  });

  it("asks only with the permissions it already has", () => {
    expect(scopesFor({ kind: "intake" })).toEqual(["https://www.googleapis.com/auth/gmail.readonly"]);
    expect(scopesFor({ kind: "gmail" })).toHaveLength(3);
    expect(asked).toEqual([]);
  });
});
