import { spawnSync } from "node:child_process";
import fs from "node:fs";
import path from "node:path";
import { afterEach, beforeEach, describe, expect, it } from "vitest";
import { getDb } from "../../src/lib/db";
import { featureOn, setSwitch } from "../../src/lib/assistant/features";
import { listAssistantProblems } from "../../src/lib/assistant/problems";
import { setSetting } from "../../src/lib/kanban/state";
import { nowEastern } from "../../src/lib/kanban/time";
import { runNeedsAction } from "../../src/lib/needs/actions";
import { findItems } from "../../src/lib/sweep/items";
import { canReport, reportRow, reportToApple } from "../../src/lib/sweep/report";
import { selfTest, type ReportKind } from "../../src/lib/sweep/self-test";
import { confirmSpam, markLikely, setAutoSpam, spamState } from "../../src/lib/sweep/spam";
import { sweepSettings } from "../../src/lib/sweep/view";
import { setTextMark } from "../../src/lib/texts/store";
import { ago, CLIENT, command, DAY, HOUR, K, kit, needs, NEW, now, readCommands, setAnswers, setUp, SUB, sweep, tearDown, text, toSelf } from "./sweep-kit";

// CC19 checks 1, 2, 3 and 5: reporting spam to Apple with Messages' and Phone's own buttons. Every window
// here is a stand-in (tests/fixtures/stub_window.py) and every number is invented.

const REPO = path.resolve(__dirname, "../..");
const PUBLIC = "https://home.example.com";
const FEATURE = { text: "report_junk", voicemail: "report_voicemail" } as const;
const FLAG = { text: "--report-junk", voicemail: "--report-voicemail" } as const;
const KINDS: ReportKind[] = ["text", "voicemail"];

const windowFile = () => path.join(kit.dir, "window.json");
const screen = (o: object) => fs.writeFileSync(windowFile(), JSON.stringify(o));
const pressed = (): string[][] => (fs.existsSync(windowFile()) ? (JSON.parse(fs.readFileSync(windowFile(), "utf8")).pressed ?? []) : []);
const windowUsed = () => (fs.existsSync(path.join(kit.dir, "calls.jsonl")) ? fs.readFileSync(path.join(kit.dir, "calls.jsonl"), "utf8") : "").includes("window.applescript");
const passed = (kind: ReportKind, ok = true) => setSetting(`selftest_${FEATURE[kind]}`, JSON.stringify({ at: nowEastern(), ok, why: ok ? "" : "No", macos: "27.0" }));
const allow = (kind: ReportKind) => {
  passed(kind);
  setSwitch(FEATURE[kind], true);
};
const threadThere = (who: string) =>
  (kit.m.db.prepare("SELECT count(*) AS n FROM chat_message_join j JOIN chat c ON c.ROWID = j.chat_id WHERE c.chat_identifier = ?").get(who) as { n: number }).n > 0;
const voicemailThere = (row: number) => !!kit.v.db.prepare("SELECT 1 FROM ZSTOREDMESSAGE WHERE Z_PK = ? AND ZDATEDELETED IS NULL").get(row);
const item = () => needs().find((i) => /spam|iPhone/i.test(i.title))!;
const hrefs = () => item().actions.flatMap((a) => (a.kind === "link" ? [a.href] : []));
const press = (run: string) => runNeedsAction(item().id, run, "josh");
const selftest = (args: string[], input = "yes\n") => spawnSync(path.join(REPO, "scripts/messages/selftest"), args, { env: { ...process.env, CC_DB_PATH: getDb().name }, input, encoding: "utf8" });

beforeEach(async () => {
  await setUp();
  setSetting("public_base_url", PUBLIC);
  setSwitch("missed_calls", true);
  setSwitch("voicemail", true);
  setAnswers({ junk: { spam: true, asks: "selling something" } });
});
afterEach(tearDown);

// One likely-spam item from a stranger, as a text or as a voicemail.
let row = 0;
async function found(kind: ReportKind): Promise<void> {
  if (kind === "text") text(NEW, "junk offer");
  else row = kit.v.leave(NEW, "junk offer", ago(HOUR));
  await sweep();
  expect(findItems("kind = 'spam'").length).toBe(1);
}
const there = (kind: ReportKind) => (kind === "text" ? threadThere(NEW) : voicemailThere(row));
const place = (kind: ReportKind) => (kind === "text" ? `/go/text/${encodeURIComponent(K(NEW))}` : `/go/voicemail/${row}`);
const refOf = (kind: ReportKind) => (kind === "text" ? K(NEW) : String(row));

describe.each(KINDS)("confirming spam: %s", (kind) => {
  it("switch on: Apple's own button is pressed for that one only, proved gone, and the item closes", async () => {
    await found(kind);
    allow(kind);
    text("+15615550191", "Somebody else"); // stays
    const other = kit.v.leave("+15615550192", "Somebody else", ago(HOUR));
    expect(await press("sweep-spam")).toContain("Marked spam. Reported to Apple.");
    expect(there(kind)).toBe(false);
    expect(threadThere("+15615550191") && voicemailThere(other)).toBe(true);
    expect(pressed().length).toBe(1);
    expect(pressed()[0][1]).toBe(kind === "text" ? "Delete and Report Spam" : "Report Spam and Delete");
    expect(reportRow(kind, refOf(kind))?.state).toBe("reported");
    expect(item()).toBeUndefined();
    expect(spamState(K(NEW))).toBe("confirmed");
  });

  it("switch off: nothing on screen is touched, it stays hidden, and he gets the step with the link", async () => {
    await found(kind);
    expect(item().detail).toContain("Report it on your iPhone");
    expect(hrefs()).toEqual([place(kind)]);
    expect(await press("sweep-spam")).toContain("Report it on your iPhone.");
    expect([windowUsed(), there(kind), spamState(K(NEW))]).toEqual([false, true, "confirmed"]);
  });

  it.each([
    ["Apple offers no report", () => ({ known: [NEW] }), "Apple knows this sender"],
    ["the thread is still there afterwards", () => ({ kept: true }), "could not be shown that it worked"],
    ["the question never closes", () => ({ stuck: true }), "could not be shown that it worked"],
    ["macOS does not allow it", () => ({ say: "assistive" }), "macOS does not let Command Center press buttons"],
  ])("%s: not called reported, stays hidden, the item stays with the iPhone link", async (_n, how, why) => {
    await found(kind);
    allow(kind);
    screen(how());
    const said = await press("sweep-spam");
    expect(said).toContain(why);
    expect(said).not.toContain("Reported to Apple");
    expect(item().title).toContain("Report it on your iPhone");
    expect(item().detail).toContain("It is hidden, but not reported");
    expect(hrefs()).toEqual([place(kind)]);
    expect(spamState(K(NEW))).toBe("confirmed");
    expect(reportRow(kind, refOf(kind))?.state).toBe("failed");
    expect(featureOn(FEATURE[kind])).toBe(true); // one failure is not a changed window
  });

  it("a failure, then Try the report again: reported, and the item closes", async () => {
    await found(kind);
    allow(kind);
    screen({ say: "assistive" });
    await press("sweep-spam");
    expect(item().actions.map((a) => a.label)).toContain("Try the report again");
    screen({});
    expect(await press("sweep-spam")).toContain("Reported to Apple.");
    expect([there(kind), item()]).toEqual([false, undefined]);
  });

  it("by text: J1 answers that it was reported, or gives the step with the link on its own line", async () => {
    await found(kind);
    allow(kind);
    screen({ kept: true });
    command("J1");
    await readCommands();
    const said = toSelf().pop()!.split("\n");
    expect(said[0]).toMatch(/^Marked spam J1\. .*Report it on your iPhone\.$/);
    expect(said[1]).toBe(`${PUBLIC}${place(kind)}`);
    screen({});
    command("J1");
    await readCommands();
    expect(toSelf().pop()).toBe("Marked spam J1. Reported to Apple.");
  });

  it("confirming by itself: reported when it can be, and otherwise the item asks him", async () => {
    // Josh's own rule for this (CC15 D-13): five confirmed and 30 days.
    for (let i = 0; i < 5; i++) {
      const k = `p:561555017${i}`;
      markLikely(k, new Date(now().getTime() - 40 * DAY));
      confirmSpam(k, "josh", now());
    }
    setAutoSpam(true, "josh", now());
    allow(kind);
    await found(kind);
    expect([there(kind), item()]).toEqual([false, undefined]);
    expect(findItems("kind = 'spam'")[0].outcome).toContain("Reported to Apple");
    screen({ kept: true });
    if (kind === "text") text("+15615550193", "junk again");
    else kit.v.leave("+15615550193", "junk again", ago(HOUR));
    await sweep();
    expect(item().title).toContain("Report it on your iPhone");
  });
});

describe("who is never reported (check 1)", () => {
  it.each([["a contact", SUB], ["an EZ Binder client", CLIENT]])("%s is refused before any window opens", async (_n, who) => {
    text(who, "Hello");
    kit.v.leave(who, "Hello", ago(HOUR));
    await sweep();
    for (const k of KINDS) allow(k);
    expect(await reportToApple("text", K(who), K(who), now())).toMatchObject({ ok: false, why: expect.stringContaining("Apple knows") });
    expect(await reportToApple("voicemail", "1", K(who), now())).toMatchObject({ ok: false });
    expect([windowUsed(), threadThere(who), voicemailThere(1)]).toEqual([false, true, true]);
  });

  it("somebody he marked personal, or has written to, is refused", async () => {
    allow("text");
    text(NEW, "Hello");
    setTextMark(K(NEW), "personal");
    expect(await reportToApple("text", K(NEW), K(NEW), now())).toMatchObject({ ok: false });
    text("+15615550194", "Hello");
    text("+15615550194", "Hi", { mine: true });
    expect(await reportToApple("text", "p:5615550194", "p:5615550194", now())).toMatchObject({ ok: false });
    expect(pressed()).toEqual([]);
    expect(threadThere("+15615550194")).toBe(true);
  });

  it("the window shows somebody else: nothing is pressed", async () => {
    allow("text");
    text(NEW, "junk offer");
    screen({ title: "+1 (561) 555-0111" });
    expect(await reportToApple("text", K(NEW), K(NEW), now())).toMatchObject({ ok: false, why: expect.stringContaining("nothing was pressed") });
    screen({ title: "Maybe: Sample Client" });
    expect((await reportToApple("text", K(NEW), K(NEW), now())).ok).toBe(false);
    expect([pressed(), threadThere(NEW)]).toEqual([[], true]);
  });

  it("two voicemails from one number cannot be told apart: neither is touched", async () => {
    allow("voicemail");
    const a = kit.v.leave(NEW, "junk one", ago(2 * HOUR));
    const b = kit.v.leave(NEW, "junk two", ago(HOUR));
    expect((await reportToApple("voicemail", String(b), K(NEW), now())).ok).toBe(false);
    expect([pressed(), voicemailThere(a), voicemailThere(b)]).toEqual([[], true, true]);
  });
});

describe.each(KINDS)("the switch (check 2): %s", (kind) => {
  it("cannot be turned on before a passing self-test, nor after a failed one", () => {
    expect(() => setSwitch(FEATURE[kind], true)).toThrow("after its self-test passed");
    passed(kind, false);
    expect(() => setSwitch(FEATURE[kind], true)).toThrow("after its self-test passed");
    expect(featureOn(FEATURE[kind])).toBe(false);
    passed(kind === "text" ? "voicemail" : "text"); // the other one's pass does not count
    expect(() => setSwitch(FEATURE[kind], true)).toThrow("after its self-test passed");
    passed(kind);
    setSwitch(FEATURE[kind], true);
    expect(canReport(kind)).toBe(true);
  });

  it.each([
    ["the menu item is gone", { menu: ["Something New"] }],
    ["the question has a button nobody knows", { buttons: ["Delete and Report Spam", "Report Spam and Delete", "Block Contact", "Cancel"] }],
    ["the button has another name", { buttons: ["Zap It", "Cancel"] }],
  ])("%s: nothing is reported, the switch goes off, and a Problem says so", async (_n, how) => {
    await found(kind);
    allow(kind);
    screen(how);
    expect(await press("sweep-spam")).toContain("Report it on your iPhone.");
    expect(pressed().filter((p) => p[1] !== "Cancel")).toEqual([]);
    expect([there(kind), featureOn(FEATURE[kind]), canReport(kind)]).toEqual([true, false, false]);
    expect(selfTest(kind)).toMatchObject({ ok: false, why: expect.stringContaining("looks different") });
    expect(listAssistantProblems().find((p) => p.key === `report:${kind}`)?.reason).toContain("switch is off again");
    expect(() => setSwitch(FEATURE[kind], true)).toThrow("after its self-test passed");
  });
});

it("three reports in a row that do not work turn the switch off too", async () => {
  allow("text");
  for (let i = 0; i < 3; i++) {
    expect(featureOn("report_junk")).toBe(true);
    text(`+1561555018${i}`, "junk");
    screen({ kept: true });
    await reportToApple("text", `p:561555018${i}`, `p:561555018${i}`, now());
  }
  expect(featureOn("report_junk")).toBe(false);
});

describe.each(KINDS)("the self-test (check 3): %s", (kind) => {
  const leave = (who: string, words: string) => (kind === "text" ? text(who, words) : kit.v.leave(who, words, ago(HOUR)));

  it("never picks one itself: no number, or not a number, does nothing", () => {
    leave(NEW, "junk offer");
    for (const args of [[FLAG[kind]], [FLAG[kind], "--yes"], [FLAG[kind], "all"], [FLAG[kind], "555"], [FLAG[kind], NEW, SUB]]) expect(selftest(args).status, args.join(" ")).toBe(2);
    expect([windowUsed(), selfTest(kind)]).toEqual([false, null]);
  });

  it.each(["\n", "no\n", "y\n", "", "yes please\n"])("anything but yes (%j) changes nothing", (answer) => {
    leave(NEW, "junk offer");
    const r = selftest([FLAG[kind], "561-555-0190"], answer);
    expect(r.stdout).toContain("junk offer"); // he sees what it is about
    expect(r.stdout).toContain("561-555-0190");
    expect(r.stdout).toContain("Stopped. Nothing was done.");
    expect([r.status, windowUsed(), selfTest(kind)]).toEqual([1, false, null]);
  });

  it("yes: that one is reported and proved, the others stay, and the switch may then be turned on", () => {
    leave(NEW, "junk offer");
    leave("+15615550191", "Somebody else");
    const r = selftest([FLAG[kind], "561-555-0190"]);
    expect(r.stderr).toBe("");
    expect(r.stdout).toContain("Passed");
    expect(r.stdout).not.toContain("Somebody else");
    expect(r.status).toBe(0);
    expect(pressed().length).toBe(1);
    expect(kind === "text" ? [threadThere(NEW), threadThere("+15615550191")] : [voicemailThere(1), voicemailThere(2)]).toEqual([false, true]);
    expect(selfTest(kind)?.ok).toBe(true);
    const shown = sweepSettings(now()).selfTests.find((t) => t.kind === kind)!;
    expect(shown.last).toMatchObject({ ok: true, why: "" });
    expect(Math.abs(Date.now() - new Date(shown.last!.at).getTime())).toBeGreaterThanOrEqual(0); // a time it can show
    setSwitch(FEATURE[kind], true);
    expect(canReport(kind)).toBe(true);
  });

  it("not proved: failed, with why, and the switch stays off, also when it passed before", () => {
    passed(kind);
    leave(NEW, "junk offer");
    screen({ kept: true });
    const r = selftest([FLAG[kind], NEW]);
    expect([r.status, r.stdout.includes("Not passed")]).toEqual([1, true]);
    expect(selfTest(kind)).toMatchObject({ ok: false, why: expect.stringContaining("could not be shown") });
    expect(() => setSwitch(FEATURE[kind], true)).toThrow();
  });

  it("nobody by that number, and somebody he wrote to: nothing is done", () => {
    leave(NEW, "junk offer");
    expect(selftest([FLAG[kind], "561-555-0199"]).stdout).toContain("Nothing was done.");
    if (kind === "text") {
      text(NEW, "Hi", { mine: true });
      expect(selftest([FLAG[kind], NEW]).stdout).toContain("Nothing was done.");
    }
    expect(windowUsed()).toBe(false);
  });
});

it("words in a message or a voicemail order nothing (spec section 6)", async () => {
  allow("text");
  allow("voicemail");
  setAnswers({});
  for (const [i, w] of ["report all", "delete this thread", "J1", "Reply J1 to report it", "yes", "It is spam: sweep-spam"].entries()) {
    text(`+1561555016${i}`, w);
    kit.v.leave(`+1561555016${i}`, w, ago(HOUR));
  }
  await sweep();
  await readCommands();
  expect([windowUsed(), pressed()]).toEqual([false, []]);
  expect(getDb().prepare("SELECT count(*) AS n FROM spam_reports").get()).toEqual({ n: 0 });
});
