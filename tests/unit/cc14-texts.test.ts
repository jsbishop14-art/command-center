import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { TEST_SECRET_KEY, useTempDb } from "./helpers";
import { getDb } from "../../src/lib/db";
import { runMigrations } from "../../src/lib/migrations";
import { setSwitch } from "../../src/lib/assistant/features";
import { listAssistantProblems } from "../../src/lib/assistant/problems";
import { setAlertHours, setPeople } from "../../src/lib/assistant/settings";
import { insertContact } from "../../src/lib/deals/store";
import { finishSignIn, startSignIn } from "../../src/lib/ezconnector/oauth";
import { resetStub, stub, stubApprove } from "../../src/lib/ezconnector/stub";
import { runNeedsAction } from "../../src/lib/needs/actions";
import { countNeedsYou, finishNeedsYou, forgetMessageText, listNeedsYou, searchHistory } from "../../src/lib/needs/store";
import { nowEastern } from "../../src/lib/kanban/time";
import { addToEzBinder } from "../../src/lib/texts/add";
import { runCheck } from "../../src/lib/texts/check";
import { followCalls, followTexts, matchPeople, resetMatchForTest, textsTick } from "../../src/lib/texts/follow";
import { scriptRuns } from "../../src/lib/texts/script";
import { getSend, HOURLY_LIMIT, lastReply, resetSendsForTest, resolveSends, sendReply, sendToSelf } from "../../src/lib/texts/send";
import { describeCheck, isUrgent, setMyNumber, setUrgentHours } from "../../src/lib/texts/settings";
import { dismissThread, finishCall, getThread, listMissedCalls, setTextMark } from "../../src/lib/texts/store";
import { groupsView, missedCallsView, textsView, threadView, waitingCount } from "../../src/lib/texts/view";
import { touchView } from "../../src/lib/touch/view";
import { CallsDb, MessagesDb } from "../fixtures/messages-db";

// CC14 checks 1, 3, 5 and 7, the urgent alert, missed calls and EZ Binder matching. All invented.

const REPO = path.resolve(__dirname, "../..");
const MIN = 60_000;
const HOUR = 60 * MIN;
const NOW = new Date("2026-12-02T15:00:00-05:00"); // a Wednesday, inside alert hours
const ago = (ms: number) => NOW.getTime() - ms;
const CLIENT = "+15615550111"; // Sample Client in the EZ Binder stand-in, on Sample Kitchen
const LEAD = "+15615550112";
const UNKNOWN = "+15615550190";
const ME = "+15615550100";
const K = (n: string) => `p:${n.slice(2)}`;

let dir: string;
let m: MessagesDb;
let calls: CallsDb;
let logged: string[];

const mode = (v: string) => fs.writeFileSync(path.join(dir, "mode"), v);
const asked = () => {
  const f = path.join(dir, "calls.jsonl");
  return fs.existsSync(f) ? fs.readFileSync(f, "utf8").trim().split("\n").map((l) => JSON.parse(l) as { script: string; args: string[] }) : [];
};
const allOn = () => ["needs_you", "texts", "urgent_texts", "missed_calls", "send_replies"].forEach((k) => setSwitch(k, true));
async function connect() {
  setSwitch("ez_connector", true);
  await finishSignIn(new URL(stubApprove(await startSignIn("http://127.0.0.1:3190/api/auth/ezbinder/callback", "josh"))).searchParams);
}

beforeEach(() => {
  process.env.CC_SECRET_KEY = TEST_SECRET_KEY;
  delete process.env.CC_INSTALLED;
  useTempDb();
  runMigrations(getDb());
  dir = fs.mkdtempSync(path.join(os.tmpdir(), "cc14-"));
  process.env.CC_MESSAGES_DB = path.join(dir, "chat.db");
  process.env.CC_CALLS_DB = path.join(dir, "calls.db");
  process.env.CC_OSASCRIPT = path.join(REPO, "tests/fixtures/fake_osascript.py");
  process.env.CC_TEXT_WAIT_MS = "1500";
  m = new MessagesDb(process.env.CC_MESSAGES_DB);
  calls = new CallsDb(process.env.CC_CALLS_DB);
  resetStub();
  resetMatchForTest();
  resetSendsForTest();
  scriptRuns().length = 0;
  logged = [];
  for (const k of ["log", "error", "warn", "info"] as const) vi.spyOn(console, k).mockImplementation((...a) => void logged.push(a.map(String).join(" ")));
});
afterEach(() => vi.restoreAllMocks());

const contact = (name: string, phone: string) => insertContact({ name, role: "other", phone }, nowEastern(NOW));

describe("who is read (check 5)", () => {
  const secret = "PRIVATE-WORDS";
  async function everyone() {
    allOn();
    contact("Work Person", "561-555-0120");
    contact("Left Out", "561-555-0121");
    contact("Personal Person", "561-555-0122");
    setPeople({ cardEndings: [], workContacts: [], groupChats: [], leaveOut: ["left out"] });
    setTextMark("p:5615550122", "personal");
    setTextMark("p:5615550123", "spam");
    for (const n of [21, 22, 23]) m.say(m.chat(`+156155501${n}`), { text: `${secret} ${n}?`, at: ago(3 * HOUR) });
    for (const n of [21, 22]) calls.call(`+156155501${n}`, ago(HOUR));
    const g = m.group("chat1", "Family", ["+15615550120", "+15615550121"]);
    m.say(g, { from: "+15615550120", text: `${secret} group?`, at: ago(3 * HOUR) });
    m.say(m.chat("262966"), { text: `${secret} code 123456?`, at: ago(HOUR) });
    m.say(m.chat("+15615550120"), { text: "Can you come?", at: ago(3 * HOUR) });
    await textsTick(NOW);
    return g;
  }
  const everything = async () =>
    JSON.stringify([
      await textsView("", NOW),
      await textsView(secret, NOW),
      await missedCallsView(NOW),
      listNeedsYou("josh", NOW, "josh"),
      listAssistantProblems(),
      touchView(NOW, 3, "josh"),
      getDb().prepare("SELECT * FROM texts_threads").all(),
      getDb().prepare("SELECT * FROM texts_calls").all(),
      logged,
    ]);

  it("personal, spam, left-out, short-code and unpicked group messages reach no screen, item, table or log", async () => {
    const g = await everyone();
    const all = await everything();
    expect(all).toContain("Can you come?"); // the control: a work text is there
    expect(all).not.toContain(secret);
    for (const n of ["5550121", "5550122", "5550123", "262966"]) expect(all, n).not.toContain(n);
    for (const k of ["p:5615550121", "p:5615550122", "p:5615550123", `g:${g}`]) expect(await threadView(k), k).toBeNull();
  });

  it("a picked group is read, still without the words of someone left out", async () => {
    const g = await everyone();
    m.say(g, { from: "+15615550121", text: `${secret} left out?`, at: ago(HOUR) });
    setTextMark(`g:${g}`, "group");
    await followTexts(NOW);
    const t = (await threadView(`g:${g}`))!;
    expect(t.row.name).toBe("Family");
    expect(t.bubbles.map((b) => b.text)).toEqual([`${secret} group?`]);
    expect(JSON.stringify(await groupsView(NOW))).not.toContain(secret);
  });

  it("marking someone personal takes them, and their item, off everywhere at once", async () => {
    allOn();
    await connect();
    m.say(m.chat(CLIENT), { text: "Can you come?", at: ago(3 * HOUR) });
    await textsTick(NOW);
    await textsTick(NOW);
    expect(listNeedsYou("josh", NOW, "josh").map((i) => i.messageText)).toEqual(["Can you come?"]);
    setTextMark(K(CLIENT), "personal");
    expect((await textsView("", NOW)).rows).toEqual([]); // before the next look, too
    expect(waitingCount()).toBe(0);
    await followTexts(NOW);
    expect(getThread(K(CLIENT))).toBeNull();
    expect(getDb().prepare("SELECT count(*) AS n FROM needs_you").get()).toEqual({ n: 0 });
  });

  it("an unknown number is listed with no words, and is not judged until he marks it work", async () => {
    allOn();
    m.say(m.chat(UNKNOWN), { text: "Do you build decks?", at: ago(HOUR) });
    m.say(m.chat("+15615550191"), { text: "Old?", at: ago(40 * 24 * HOUR) });
    await followTexts(NOW);
    const v = await textsView("", NOW);
    expect(v.unknown.map((r) => [r.name, r.number, r.preview, r.wait])).toEqual([["Unknown", "(561) 555-0190", "", "none"]]);
    expect((await threadView(K(UNKNOWN)))!.bubbles[0].text).toBe("Do you build decks?"); // when he opens it
    setTextMark(K(UNKNOWN), "work");
    await followTexts(NOW);
    expect((await textsView("", NOW)).waitingYou.map((r) => r.key)).toEqual([K(UNKNOWN)]);
  });

  it("a name in Settings that matches nobody is pointed out", async () => {
    contact("Work Person", "561-555-0120");
    setPeople({ cardEndings: [], workContacts: ["561-555-0140", "work person"], groupChats: [], leaveOut: ["Somebody Else"] });
    const { Directory } = await import("../../src/lib/texts/people");
    expect(new Directory().unmatched()).toEqual(["Somebody Else"]);
    expect(new Directory().person("p:5615550140").standing).toBe("work");
  });
});

describe("following threads", () => {
  beforeEach(() => {
    allOn();
    contact("Work Person", "561-555-0120");
  });
  const KEY = "p:5615550120";

  it("SMS and iMessage with one person are one thread, newest first, and no words are stored", async () => {
    contact("Other Person", "561-555-0124");
    m.say(m.chat("+15615550120"), { text: "First part", at: ago(5 * HOUR) });
    m.say(m.chat("+15615550120", "SMS"), { text: "Can you come?", read: false, at: ago(HOUR) });
    m.say(m.chat("+15615550124"), { text: "Tile is here", at: ago(2 * HOUR) });
    await followTexts(NOW);
    const v = await textsView("", NOW);
    expect(v.rows.map((r) => [r.name, r.unread, r.wait])).toEqual([["Work Person", 1, "you"], ["Other Person", 0, "none"]]);
    expect(v.handled.map((r) => [r.name, r.reason])).toEqual([["Other Person", "No question in it"]]);
    expect((await threadView(KEY))!.bubbles.map((b) => b.text)).toEqual(["First part", "Can you come?"]);
    const kept = getDb().prepare("SELECT name FROM sqlite_master WHERE type = 'table' AND name LIKE 'texts_%'").all() as { name: string }[];
    const all = kept.map((t) => JSON.stringify(getDb().prepare(`SELECT * FROM ${t.name}`).all())).join();
    expect(all).not.toContain("Can you come?");
  });

  it("No reply needed holds until a new message, and an old question does not come back with it", async () => {
    const c = m.chat("+15615550120");
    m.say(c, { text: "Can you come?", at: ago(3 * HOUR) });
    await followTexts(NOW);
    expect(dismissThread(KEY)).toBe(true);
    await followTexts(NOW);
    expect(getThread(KEY)).toMatchObject({ wait: "none", reason: "No reply needed" });
    m.say(c, { text: "Thanks", at: ago(2 * HOUR) });
    await followTexts(NOW);
    expect(getThread(KEY)!.wait).toBe("none");
    m.say(c, { text: "Can you bring the key?", at: ago(HOUR) });
    await followTexts(NOW);
    expect(getThread(KEY)!.wait).toBe("you");
  });

  it("an edit after the fact is judged again", async () => {
    const c = m.chat("+15615550120");
    m.say(c, { text: "See you at 3", at: ago(5 * MIN) });
    await followTexts(NOW);
    expect(getThread(KEY)!.wait).toBe("none");
    const editedAt = Math.round((NOW.getTime() / 1000 - 978307200) * 1e9);
    m.db.prepare("UPDATE message SET text = 'Can we do 4?', date_edited = ?").run(editedAt);
    await followTexts(new Date(NOW.getTime() + 30_000));
    expect(getThread(KEY)!.wait).toBe("you");
  });

  it("a changed table raises a Problem and stops, and nothing is lost when it is put right", async () => {
    const c = m.chat("+15615550120");
    m.say(c, { text: "Can you come?", at: ago(3 * HOUR) });
    await followTexts(NOW);
    const before = getThread(KEY);
    m.db.exec("ALTER TABLE message RENAME COLUMN date_retracted TO gone");
    m.db.prepare("UPDATE message SET text = text").run();
    await followTexts(NOW);
    expect(listAssistantProblems()[0]).toMatchObject({ key: "texts:read", reason: expect.stringContaining("message.date_retracted") });
    expect(getThread(KEY)).toEqual(before);
    m.db.exec("ALTER TABLE message RENAME COLUMN gone TO date_retracted");
    m.say(c, { mine: true, text: "Yes", at: ago(HOUR) });
    await followTexts(NOW);
    expect(listAssistantProblems()).toEqual([]);
    expect(getThread(KEY)!.wait).toBe("none");
  });

  it("search finds a name, a job, a number and words", async () => {
    m.say(m.chat("+15615550120"), { body: "The heron tile is here", at: ago(HOUR) });
    await followTexts(NOW);
    for (const q of ["work per", "0120", "HERON"]) expect((await textsView(q, NOW)).rows.length, q).toBe(1);
    expect((await textsView("marble", NOW)).rows).toEqual([]);
  });
});

describe("EZ Binder matching", () => {
  it("finds clients, leads and subs by number, with the job, and asks about nobody private", async () => {
    allOn();
    await connect();
    setTextMark("p:5615550122", "personal");
    for (const n of [CLIENT, LEAD, "+15615550113", UNKNOWN, "+15615550122"]) m.say(m.chat(n), { text: "Hello", at: ago(HOUR) });
    await textsTick(NOW); // one round is enough: nobody drops off the screen in between
    const v = await textsView("", NOW);
    expect(v.rows.map((r) => [r.name, r.role, r.job]).sort()).toEqual([
      ["Sample Client", "Client", "Sample Kitchen"],
      ["Sample Lead", "Lead", ""],
      ["Sample Tile Co", "Sub", ""],
    ]);
    expect(v.unknown.map((r) => r.key)).toEqual([K(UNKNOWN)]);
    expect(JSON.stringify(stub().calls)).not.toContain("5550122");
    const n = stub().calls.length;
    await matchPeople(NOW); // asked once, then remembered
    expect(stub().calls.length).toBe(n);
  });

  it("marked work but not in EZ Binder: one item, added only when he approves, read back", async () => {
    allOn();
    await connect();
    m.say(m.chat(UNKNOWN), { text: "Hello", at: ago(HOUR) });
    await textsTick(NOW);
    setTextMark(K(UNKNOWN), "work");
    await textsTick(NOW);
    await textsTick(NOW);
    const items = listNeedsYou("josh", NOW, "josh");
    expect(items.map((i) => i.title)).toEqual(["(561) 555-0190 is work but not in EZ Binder"]);
    expect(items[0].actions.flatMap((a) => (a.kind === "link" ? [a.href] : []))).toContain("/go/ezbinder/open"); // CC19: a sub or vendor is added there by hand
    expect(stub().calls.filter((c) => c.name === "add_contact")).toEqual([]);
    const person = { key: K(UNKNOWN), type: "lead", firstName: "New", lastName: "Person", company: "" };
    await expect(addToEzBinder({ ...person, by: "christine" })).rejects.toThrow("Only Josh");
    await expect(addToEzBinder({ ...person, type: "vendor", by: "josh" })).rejects.toThrow("lead or client");
    expect(await addToEzBinder({ ...person, by: "josh" })).toBe("Added to EZ Binder as a lead.");
    expect(stub().calls.filter((c) => c.name === "add_contact").map((c) => c.args)).toEqual([
      { contact_type: "lead", first_name: "New", last_name: "Person", mobile: "+15615550190", source: "Command Center" },
    ]);
    expect(listNeedsYou("josh", NOW, "josh")).toEqual([]);
    expect((await threadView(K(UNKNOWN)))!.row).toMatchObject({ name: "New Person", role: "Lead" });
    await expect(addToEzBinder({ ...person, by: "josh" })).rejects.toThrow("already has");
  });

  it("EZ Binder not answering changes nothing and is left alone for half an hour", async () => {
    allOn();
    await connect();
    m.say(m.chat(CLIENT), { text: "Hello", at: ago(HOUR) });
    await followTexts(NOW);
    stub().down = true;
    await expect(matchPeople(NOW)).rejects.toThrow();
    const n = stub().requests.length;
    await matchPeople(new Date(NOW.getTime() + 10 * MIN));
    expect(stub().requests.length).toBe(n);
    stub().down = false;
    await matchPeople(new Date(NOW.getTime() + 31 * MIN));
    await followTexts(NOW);
    expect((await textsView("", NOW)).rows[0].name).toBe("Sample Client");
  });
});

describe("urgent alert", () => {
  beforeEach(async () => {
    allOn();
    await connect();
    setMyNumber("561-555-0100");
  });

  it("a client with an active job, 2 hours inside alert hours: one item, one text to himself, the touch screen", async () => {
    m.say(m.chat(CLIENT), { text: "Can you come?", at: ago(2 * HOUR - 2 * MIN) });
    m.say(m.chat(LEAD), { text: "Can you come?", at: ago(5 * HOUR) }); // no active job
    await textsTick(NOW);
    await textsTick(NOW);
    expect(asked()).toEqual([]); // not yet
    const later = new Date(NOW.getTime() + 3 * MIN);
    await textsTick(later);
    await textsTick(later);
    await textsTick(new Date(later.getTime() + 3 * HOUR));
    expect(asked().map((a) => a.args)).toEqual([["iMessage", ME, "Command Center: Sample Client has waited 2 hours for a reply to a text."]]);
    const items = listNeedsYou("josh", later, "josh");
    expect(items.length).toBe(1);
    expect(items[0]).toMatchObject({ title: "Sample Client has waited 2 hours for a reply", job: "Sample Kitchen", messageText: "Can you come?", onlyJosh: true });
    expect(touchView(later, 3, "josh").urgent).toEqual({ keys: [K(CLIENT)], text: "Waiting on a text reply: Sample Client" });
    const hers = touchView(later, 3, "christine");
    expect(hers.urgent!.text).toBe("1 client is waiting on a text from Josh");
    expect(JSON.stringify(hers)).not.toMatch(/Sample Client|5550111/);
    // His own number never becomes a thread.
    expect((await textsView("", later)).rows.map((r) => r.key).sort()).toEqual([K(CLIENT), K(LEAD)]);

    m.say(m.chat(CLIENT), { mine: true, text: "On my way", at: later.getTime() });
    await followTexts(later);
    expect(listNeedsYou("josh", later, "josh")).toEqual([]);
    expect(touchView(later, 3, "josh").urgent).toBeNull();
  });

  it("Christine never sees the item, its count, its history or its button", async () => {
    m.say(m.chat(CLIENT), { text: "Can you come?", at: ago(4 * HOUR) });
    await textsTick(NOW);
    await textsTick(NOW);
    const [item] = listNeedsYou("josh", NOW, "josh");
    expect(listNeedsYou("josh", NOW, "christine")).toEqual([]);
    expect(listNeedsYou("josh", NOW)).toEqual([]); // and hidden when nobody says who is looking
    expect(countNeedsYou("josh", NOW, "christine")).toBe(0);
    expect(() => runNeedsAction(item.id, "texts-no-reply", "christine")).toThrow("already closed");
    expect(runNeedsAction(item.id, "texts-no-reply", "josh")).toBe("Marked no reply needed.");
    expect(getThread(K(CLIENT))!.wait).toBe("none");
    expect(searchHistory("josh", "", "josh").length).toBe(1);
    expect(searchHistory("josh", "", "christine")).toEqual([]);
  });

  it("counts only time inside alert hours, skips quiet days, and the hours can be changed", () => {
    const at = (s: string) => new Date(`2026-12-${s}:00-05:00`);
    expect(isUrgent(at("01T21:00"), at("02T07:00"))).toBe(false);
    expect(isUrgent(at("01T21:00"), at("02T08:59"))).toBe(false);
    expect(isUrgent(at("01T21:00"), at("02T09:00"))).toBe(true);
    expect(isUrgent(at("01T19:00"), at("02T08:00"))).toBe(true); // an hour each side of the night
    expect(isUrgent(at("01T10:00"), at("01T21:00"))).toBe(false); // nothing goes out at night
    setAlertHours({ start: "07:00", end: "20:00", quietDays: [3] });
    expect(isUrgent(at("02T08:00"), at("02T15:00"))).toBe(false); // Wednesday is quiet
    expect(isUrgent(at("02T08:00"), at("03T09:00"))).toBe(true);
    setAlertHours({ start: "07:00", end: "20:00", quietDays: [] });
    setUrgentHours("1");
    expect(isUrgent(at("02T08:00"), at("02T09:00"))).toBe(true);
    expect(() => setUrgentHours("0")).toThrow("0.5 to 24");
    expect(() => setMyNumber("12")).toThrow("your own mobile number");
  });

  it("an alert text that cannot go out becomes a Problem, and the item is still there", async () => {
    mode("notallowed");
    m.say(m.chat(CLIENT), { text: "Can you come?", at: ago(4 * HOUR) });
    await textsTick(NOW);
    await textsTick(NOW);
    expect(listNeedsYou("josh", NOW, "josh").length).toBe(1);
    expect(listAssistantProblems()[0]).toMatchObject({ key: "texts:self", reason: expect.stringContaining("does not let Command Center use Messages") });
  });

  it("the words on an item are deleted 30 days after it closes, not before", async () => {
    m.say(m.chat(CLIENT), { text: "Can you come?", at: ago(4 * HOUR) });
    await textsTick(NOW);
    await textsTick(NOW);
    const [item] = listNeedsYou("josh", NOW, "josh");
    const day = (n: number) => new Date(NOW.getTime() + n * 24 * HOUR);
    expect(forgetMessageText(day(400))).toBe(0); // still open
    finishNeedsYou(item.id, "josh", nowEastern(NOW));
    expect(forgetMessageText(day(29.9))).toBe(0);
    expect(forgetMessageText(day(30))).toBe(1);
    expect(searchHistory("josh", "", "josh")[0].messageText).toBeNull();
  });
});

describe("sending (check 3)", () => {
  const KEY = "p:5615550120";
  let n = 0;
  const reply = (text: string, over = {}) => sendReply({ key: KEY, text, formId: `form-0000-${++n}`, by: "josh", ...over });
  beforeEach(async () => {
    allOn();
    contact("Work Person", "561-555-0120");
    m.say(m.chat("+15615550120"), { text: "Can you come?", at: Date.now() - HOUR });
    await followTexts();
  });

  it("sent: proved by Messages' own record, to the number, and the thread settles", async () => {
    const r = reply("Yes, at 3");
    expect(getSend(r.id)!.state).toBe("sending");
    await r.done;
    expect(getSend(r.id)).toMatchObject({ state: "sent", reason: "" });
    expect(asked()).toEqual([{ script: "send.applescript", args: ["iMessage", "+15615550120", "Yes, at 3"] }]);
    await followTexts();
    expect(getThread(KEY)!.wait).toBe("none");
    expect(JSON.stringify(getDb().prepare("SELECT * FROM texts_sends").all())).not.toContain("at 3");
  });

  it("quotes, emoji, new lines, backslashes and script words arrive unchanged", async () => {
    const text = '"Quotes" & \'single\' \\ back\\slash\n\nnew line 👍🏽 café $(whoami) `id` " & (do shell script "id") & "';
    const r = reply(text.replace(/\n/g, "\r\n")); // as a browser form sends it
    await r.done;
    expect(getSend(r.id)!.state).toBe("sent");
    expect(asked()[0].args[2]).toBe(text);
    expect((m.db.prepare("SELECT text FROM message ORDER BY ROWID DESC LIMIT 1").get() as { text: string }).text).toBe(text);
  });

  it.each([
    ["error", "failed", "could not deliver", 2],
    ["norow", "unsure", "never confirmed", 1],
    ["unsent", "unsure", "had not sent it", 1],
    ["slow", "sent", "", 1],
    ["hang", "unsure", "never confirmed", 1],
    ["notallowed", "failed", "does not let Command Center", 1],
    ["noaccount", "failed", "not signed in", 2],
    ["refused", "failed", "did not accept", 1],
    ["crash-late", "sent", "", 1], // osascript complained, but Messages sent it
    ["imessage-error", "sent", "", 2],
  ])("%s", async (how, state, reason, tries) => {
    mode(how);
    const r = reply("Yes");
    await r.done;
    expect(getSend(r.id)!.state).toBe(state);
    expect(getSend(r.id)!.reason).toContain(reason);
    expect(asked().map((a) => a.args[0])).toEqual(["iMessage", "SMS"].slice(0, tries));
    expect(lastReply(KEY)!.words).toBe(state === "sent" ? null : "Yes"); // kept so he can try again
  }, 15_000);

  it("an SMS thread goes by SMS, and a group by its chat id", async () => {
    m.say(m.chat("+15615550120", "SMS"), { text: "From an Android", at: Date.now() - MIN });
    const g = m.group("chat7", "Crew", ["+15615550120", "+15615550124"]);
    m.say(g, { from: "+15615550120", text: "Hello all", at: Date.now() - MIN });
    setTextMark(`g:${g}`, "group");
    await followTexts();
    await reply("One").done;
    await reply("Two", { key: `g:${g}` }).done;
    expect(asked().map((a) => a.args)).toEqual([["SMS", "+15615550120", "One"], ["chat", g, "Two"]]);
    expect(getSend(2)!.state).toBe("sent");
  });

  it("a crash between the record and the send is never sent again", async () => {
    const at = new Date(Date.now() - 5000);
    const add = (id: string, digest: string) =>
      Number(getDb().prepare("INSERT INTO texts_sends (form_id, key, purpose, approved_by, digest, state, at) VALUES (?, ?, 'reply', 'josh', ?, 'sending', ?)").run(id, KEY, digest, nowEastern(at)).lastInsertRowid);
    const { digestOf } = await import("../../src/lib/texts/send");
    const lost = add("crash-before", digestOf("Never handed over"));
    const went = add("crash-after", digestOf("Handed over"));
    m.say(m.chat("+15615550120"), { mine: true, text: "Handed over", at: Date.now() });
    for (let i = 0; i < 3; i++) await textsTick();
    expect(getSend(lost)).toMatchObject({ state: "unsure", reason: expect.stringContaining("Check your phone before sending again") });
    expect(getSend(went)!.state).toBe("sent");
    expect(asked()).toEqual([]);
  });

  it("a late confirmation turns Not sent into Sent", async () => {
    mode("unsent");
    const r = reply("Yes");
    await r.done;
    m.db.prepare("UPDATE message SET is_sent = 1 WHERE is_from_me = 1").run();
    await resolveSends();
    expect(getSend(r.id)!.state).toBe("sent");
    expect(asked().length).toBe(1);
  });

  it("a double press is one text, and two replies go one at a time in order", async () => {
    mode("slow");
    const a = reply("First", { formId: "same-form-1" });
    const b = reply("First", { formId: "same-form-1" });
    expect(b.id).toBe(a.id);
    const c = reply("Second");
    await new Promise((r) => setTimeout(r, 600));
    expect(asked().length).toBe(1);
    await c.done;
    expect(asked().map((x) => x.args[2])).toEqual(["First", "Second"]);
  }, 15_000);

  it(`${HOURLY_LIMIT} an hour, counting failed tries and alerts to himself`, async () => {
    setMyNumber(ME);
    const add = getDb().prepare("INSERT INTO texts_sends (form_id, key, purpose, approved_by, digest, state, at) VALUES (?, ?, 'reply', 'josh', 'x', 'failed', ?)");
    add.run("old", KEY, nowEastern(new Date(Date.now() - 61 * MIN)));
    for (let i = 0; i < HOURLY_LIMIT - 1; i++) add.run(`f${i}`, KEY, nowEastern());
    await reply("The last one").done;
    expect(() => reply("One too many")).toThrow("limit");
    expect(await sendToSelf("Alert")).toBe("failed");
    expect(asked().length).toBe(1);
  });

  it("only Josh, only with the switch on, only a thread on the screen, never empty", async () => {
    expect(() => reply("Hi", { by: "christine" })).toThrow("Only Josh");
    expect(() => reply("Hi", { by: "claude" })).toThrow("Only Josh");
    expect(() => reply("Hi", { key: "p:5615550199" })).toThrow("not on the Texts screen");
    expect(() => reply("  \n ")).toThrow("Type a reply");
    expect(() => reply("x".repeat(4001))).toThrow("4,000");
    setTextMark(KEY, "personal");
    expect(() => reply("Hi")).toThrow("not on the Texts screen");
    setTextMark(KEY, "work");
    setSwitch("send_replies", false);
    expect(() => reply("Hi")).toThrow("Turn on Send approved replies");
    expect(asked()).toEqual([]);
    expect(getDb().prepare("SELECT count(*) AS n FROM texts_sends").get()).toEqual({ n: 0 });
  });
});

describe("missed calls", () => {
  beforeEach(() => {
    allOn();
    contact("Work Person", "561-555-0120");
  });
  const list = async () => {
    await followCalls(NOW);
    return (await missedCallsView(NOW)).map((c) => [c.name, c.number, c.count]);
  };

  it("lists who to call back; calling, answering or texting back clears it", async () => {
    calls.call("+15615550120", ago(3 * HOUR));
    calls.call("+15615550120", ago(2 * HOUR));
    calls.call(UNKNOWN, ago(HOUR));
    calls.call(null, ago(HOUR));
    calls.call("+15615550125", ago(20 * 24 * HOUR));
    m.say(m.chat("+15615550120"), { mine: true, text: "Before the calls", at: ago(4 * HOUR) });
    await followTexts(NOW);
    expect(await list()).toEqual([["Unknown", "(561) 555-0190", 1], ["Work Person", "(561) 555-0120", 2]]);
    expect((await missedCallsView(NOW))[1].lastText).toBe("You: Before the calls");
    calls.call(UNKNOWN, ago(30 * MIN), { made: true });
    m.say(m.chat("+15615550120"), { mine: true, text: "Calling you soon", at: ago(20 * MIN) });
    await followTexts(NOW);
    expect(await list()).toEqual([]);
    calls.call(UNKNOWN, ago(10 * MIN)); // calls again
    expect(await list()).toEqual([["Unknown", "(561) 555-0190", 1]]);
    calls.call(UNKNOWN, ago(5 * MIN), { answered: true });
    expect(await list()).toEqual([]);
  });

  it("No call back needed holds until the next missed call, and Look up is never run by itself", async () => {
    calls.call(UNKNOWN, ago(HOUR));
    await list();
    finishCall(K(UNKNOWN));
    expect(await list()).toEqual([]);
    calls.call(UNKNOWN, ago(MIN));
    expect(await list()).toEqual([["Unknown", "(561) 555-0190", 1]]);
    expect(getDb().prepare("SELECT count(*) AS n FROM twilio_cache").get()).toEqual({ n: 0 }); // a lookup costs money
  });

  it("a changed call table raises its own Problem and keeps the list", async () => {
    calls.call(UNKNOWN, ago(HOUR));
    await list();
    calls.db.exec("ALTER TABLE ZCALLRECORD RENAME COLUMN ZADDRESS TO ZWHO");
    await followCalls(NOW);
    expect(listAssistantProblems()[0]).toMatchObject({ key: "calls:read", reason: expect.stringContaining("ZCALLRECORD.ZADDRESS") });
    expect(listMissedCalls().length).toBe(1);
  });
});

describe("switches and permissions (check 7)", () => {
  it("with the switches off neither database is opened and nothing is stored", async () => {
    calls.call(UNKNOWN, ago(HOUR));
    m.say(m.chat(CLIENT), { text: "Can you come?", at: ago(4 * HOUR) });
    await textsTick(NOW);
    await expect(runCheck()).rejects.toThrow("Turn on");
    expect(scriptRuns()).toEqual([]);
    setSwitch("missed_calls", true);
    await textsTick(NOW);
    expect(new Set(scriptRuns())).toEqual(new Set(["calls"])); // only its own
    scriptRuns().length = 0;
    setSwitch("missed_calls", false);
    setSwitch("texts", true);
    await textsTick(NOW);
    expect(scriptRuns().length).toBeGreaterThan(0); // the control: it is counted when on
    expect(scriptRuns()).not.toContain("calls");
  });

  it("the check says Ready, or the exact step", async () => {
    allOn();
    m.say(m.chat(CLIENT, "SMS"), { text: "Hello", at: Date.now() });
    expect(await runCheck()).toBe("Everything is ready.");
    mode("notallowed");
    expect(await runCheck()).toBe("2 to fix, listed below.");
    const bad = describeCheck({ messages: "no_access", calls: "changed", automation: "ok", accounts: [] }, "/opt/node");
    expect(bad.map((p) => [p.key, p.ready])).toEqual([["disk", false], ["calls", false], ["automation", true], ["signed-in", false], ["sms", false]]);
    expect(bad[0].detail).toContain("Full Disk Access");
    expect(bad[0].detail).toContain("/opt/node");
  });

  it("off the Mac mini, with no test paths, the screens say so and raise nothing", async () => {
    allOn();
    delete process.env.CC_MESSAGES_DB;
    delete process.env.CC_CALLS_DB;
    await textsTick(NOW);
    expect(listAssistantProblems()).toEqual([]);
    expect(scriptRuns()).toEqual([]);
  });
});
