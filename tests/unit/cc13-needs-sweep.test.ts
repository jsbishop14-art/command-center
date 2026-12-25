import { beforeEach, describe, expect, it } from "vitest";
import { useTempDb, TEST_SECRET_KEY } from "./helpers";
import { getDb } from "../../src/lib/db";
import { runMigrations } from "../../src/lib/migrations";
import {
  addNeedsYou,
  countNeedsYou,
  finishNeedsYou,
  getNeedsItem,
  listNeedsYou,
  listSnoozed,
  searchHistory,
  skipNeedsYou,
  snoozeNeedsYou,
} from "../../src/lib/needs/store";
import { runNeedsAction } from "../../src/lib/needs/actions";
import { snoozeDefault } from "../../src/lib/needs/view";
import { FEATURES, featureOn, listFeatures, setSwitch } from "../../src/lib/assistant/features";
import {
  alertsAllowed,
  getAlertHours,
  getPeople,
  getSweepSchedule,
  setAlertHours,
  setPeople,
  setSweepSchedule,
} from "../../src/lib/assistant/settings";
import { getHeartbeatLast, setHeartbeatAddress } from "../../src/lib/assistant/heartbeat-settings";
import { heartbeatTick, resetHeartbeatForTest } from "../../src/lib/assistant/heartbeat";
import { lastSweep, latestSlot, nextSlot, sweepNow, sweepTick, SWEEP_STEPS } from "../../src/lib/assistant/sweep";
import { listAssistantProblems } from "../../src/lib/assistant/problems";
import { tick } from "../../src/lib/assistant/ticker";
import { easternWallToDate } from "../../src/lib/kanban/time";
import { resetStubMail, stubMail } from "../../src/lib/mail/stub";
import { stub, resetStub } from "../../src/lib/ezconnector/stub";
import { touchView } from "../../src/lib/touch/view";

// CC13 checks 3 and 4, and section 4: with every switch off nothing here acts.

const E = easternWallToDate; // an Eastern clock time
const item = (over = {}) => ({ source: "test", sourceLabel: "Test", ref: "1", title: "Call the inspector", ...over });

beforeEach(() => {
  process.env.CC_SECRET_KEY = TEST_SECRET_KEY;
  delete process.env.CC_INSTALLED;
  useTempDb();
  runMigrations(getDb());
  resetHeartbeatForTest();
  resetStub();
  resetStubMail();
  SWEEP_STEPS.length = 0;
});

describe("Needs you (check 3)", () => {
  it("finish and skip take an item off the list and into the history, once", () => {
    const a = addNeedsYou(item()).item;
    const b = addNeedsYou(item({ ref: "2", title: "Second" })).item;
    expect(countNeedsYou("josh")).toBe(2);
    expect(finishNeedsYou(a.id, "josh")).toBe(true);
    expect(skipNeedsYou(b.id, "christine")).toBe(true);
    expect(finishNeedsYou(a.id, "josh")).toBe(false);
    expect(countNeedsYou("josh")).toBe(0);
    expect(searchHistory("josh").map((i) => [i.status, i.closedBy]).sort()).toEqual([["finished", "josh"], ["skipped", "christine"]]);
  });

  it("the same source never makes two open items, snoozed or not; a closed one may come back", () => {
    const first = addNeedsYou(item());
    expect(first.created).toBe(true);
    const again = addNeedsYou(item({ title: "Different words" }));
    expect(again.created).toBe(false);
    expect(again.item).toEqual(first.item);
    snoozeNeedsYou(first.item.id, new Date(Date.now() + 3_600_000));
    expect(addNeedsYou(item()).created).toBe(false);
    finishNeedsYou(first.item.id, "josh");
    expect(addNeedsYou(item()).created).toBe(true);
  });

  it("snooze hides an item until its time, then it is back", () => {
    const now = E("2027-01-05T09:00");
    const { id } = addNeedsYou(item()).item;
    snoozeNeedsYou(id, E("2027-01-05T14:30"), now);
    expect(listNeedsYou("josh", E("2027-01-05T14:29"))).toEqual([]);
    expect(listSnoozed("josh", now).map((i) => i.id)).toEqual([id]);
    expect(countNeedsYou("josh", E("2027-01-05T14:30"))).toBe(1);
    expect(() => snoozeNeedsYou(id, E("2027-01-05T08:00"), now)).toThrow("later than now");
    expect(() => snoozeNeedsYou(id, E("nonsense"), now)).toThrow("Pick a date and time");
  });

  it("a pinned item cannot be snoozed and comes first", () => {
    addNeedsYou(item({ at: "2027-01-01T08:00:00-05:00" }));
    const pinned = addNeedsYou(item({ ref: "p", pinned: true, at: "2027-01-02T08:00:00-05:00" })).item;
    expect(listNeedsYou("josh")[0].id).toBe(pinned.id);
    expect(() => snoozeNeedsYou(pinned.id, new Date(Date.now() + 3_600_000))).toThrow("pinned");
  });

  it("items are kept per board, and the history is searched as plain text", () => {
    addNeedsYou(item());
    const c = addNeedsYou(item({ ref: "2", board: "christine", title: "100% cotton", job: "Lake house" })).item;
    expect(countNeedsYou("josh")).toBe(1);
    expect(countNeedsYou("bishops")).toBe(0);
    finishNeedsYou(c.id, "christine");
    expect(searchHistory("christine", "lake").length).toBe(1);
    expect(searchHistory("christine", "100%").length).toBe(1);
    expect(searchHistory("christine", "1_0").length).toBe(0); // _ is not a wildcard
    expect(searchHistory("josh", "lake").length).toBe(0);
  });

  it("a link must stay in the app, and only an item's own button can run", () => {
    for (const href of ["https://bad.example", "//bad.example", "javascript:x"]) {
      expect(() => addNeedsYou(item({ actions: [{ kind: "link", label: "x", href }] }))).toThrow("page in the app");
    }
    const { id } = addNeedsYou(item()).item;
    expect(() => runNeedsAction(id, "claude-cap-override", "josh")).toThrow("not on this item");
    expect(getNeedsItem(id)!.status).toBe("open");
  });

  it("snooze starts at 8:00 AM tomorrow Eastern", () => {
    expect(snoozeDefault(E("2026-12-31T23:30"))).toBe("2027-01-01T08:00");
  });
});

describe("sweep times (check 4)", () => {
  // 2027-01-04 is a Monday.
  const on = () => setSwitch("sweep_schedule", true, E("2027-01-04T08:00"));

  it("defaults to weekdays at 12:00 PM and 5:00 PM", () => {
    expect(getSweepSchedule()).toEqual({ days: [1, 2, 3, 4, 5], times: ["12:00", "17:00"] });
  });

  it("runs at each time once, and the next one shown matches", async () => {
    on();
    expect(nextSlot(E("2027-01-04T08:00"))).toBe("2027-01-04T12:00");
    expect(await sweepTick(E("2027-01-04T11:59"))).toBeNull();
    expect(await sweepTick(E("2027-01-04T12:00"))).toBe("2027-01-04T12:00");
    expect(lastSweep()!.reason).toBe("schedule");
    expect(await sweepTick(E("2027-01-04T12:01"))).toBeNull();
    expect(await sweepTick(E("2027-01-04T17:00"))).toBe("2027-01-04T17:00");
    expect(nextSlot(E("2027-01-08T17:00"))).toBe("2027-01-11T12:00"); // Friday evening to Monday
  });

  it("a changed time applies on the next tick, with no restart, and never counts as missed", async () => {
    on();
    setSweepSchedule({ days: [1], times: ["09:00", "10:15"] }, E("2027-01-04T10:00"));
    expect(await sweepTick(E("2027-01-04T10:01"))).toBeNull(); // 09:00 was past when it was entered
    expect(await sweepTick(E("2027-01-04T10:15"))).toBe("2027-01-04T10:15");
    expect(await sweepTick(E("2027-01-04T12:00"))).toBeNull(); // the old time is gone
  });

  it("many missed times run once, as one catch-up", async () => {
    on();
    const back = E("2027-01-07T09:30"); // off since Monday morning: 6 times missed
    expect(await sweepTick(back)).toBe("2027-01-06T17:00");
    expect(lastSweep()!.reason).toBe("catch-up");
    for (let i = 1; i < 5; i++) expect(await sweepTick(new Date(back.getTime() + i * 30_000))).toBeNull();
    expect((getDb().prepare("SELECT COUNT(*) c FROM assistant_runs").get() as { c: number }).c).toBe(1);
  });

  it("two ticks at the same moment run it once", async () => {
    on();
    const now = E("2027-01-04T12:00");
    const ran = await Promise.all([sweepTick(now), sweepTick(now)]);
    expect(ran.filter(Boolean)).toEqual(["2027-01-04T12:00"]);
  });

  it("works across the clock change", () => {
    setSweepSchedule({ days: [0], times: ["02:30", "12:00"] }, E("2027-03-01T08:00"));
    expect(latestSlot(E("2027-03-14T12:00"))).toBe("2027-03-14T12:00");
  });

  it("one failing step raises a Problem without its text, and the others still run", async () => {
    on();
    setSwitch("needs_you", true);
    setSwitch("token_meters", true);
    SWEEP_STEPS.push(
      { feature: "needs_you", label: "A", run: async () => { throw new Error("secret message text"); } },
      { feature: "token_meters", label: "B", run: async () => "B did 2" },
      { feature: "outage_alert", label: "C", run: async () => "C is off" },
    );
    expect(await sweepNow("josh")).toBe("A: failed. B did 2");
    expect(JSON.stringify(listAssistantProblems())).not.toContain("secret message");
    expect(listAssistantProblems().map((p) => p.key)).toEqual(["sweep:needs_you"]);
  });

  it("Run now needs the switch, and bad times are refused", async () => {
    await expect(sweepNow("josh")).rejects.toThrow("Turn on the Scheduled sweep");
    expect(() => setSweepSchedule({ days: [], times: ["12:00"] })).toThrow("at least one day");
    expect(() => setSweepSchedule({ days: [1], times: ["", " "] })).toThrow("at least one time");
    expect(() => setSweepSchedule({ days: [1], times: ["25:00"] })).toThrow();
    expect(() => setSweepSchedule({ days: [9], times: ["12:00"] })).toThrow();
  });
});

describe("switches and settings", () => {
  it("every feature is off at first, and a later build's cannot be turned on yet", () => {
    expect(listFeatures().filter((f) => f.on)).toEqual([]);
    for (const f of FEATURES.filter((x) => !x.built)) expect(() => setSwitch(f.key, true)).toThrow("cannot be turned on yet");
    expect(FEATURES.filter((x) => x.built).map((f) => f.key)).toEqual(["needs_you", "token_meters", "outage_alert", "ez_connector", "sweep_schedule", "texts", "urgent_texts", "missed_calls", "send_replies", "text_email_sweep", "promises", "leads", "appointments", "text_approvals", "reply_learning", "spam", "prepare_it", "receipts", "statement_audit", "payments", "overdue_invoices", "estimate_followups", "voicemail", "report_junk", "report_voicemail", "crew_check", "missing_logs", "punch_items", "permits", "day_plan", "prep_brief", "morning_brief", "daily_recap", "weekly_preview", "build_status"]);
  });

  it("each feature says what it still needs", () => {
    const setup = (k: string) => listFeatures().find((f) => f.key === k)!.setup;
    expect(setup("outage_alert")).toEqual(["Enter the monitor's address below"]);
    setHeartbeatAddress("https://monitor.example/abc");
    expect(setup("outage_alert")).toEqual([]);
    expect(setup("reminders")).toEqual(["Arrives in CC18"]);
    expect(setup("receipts")).toContain("Enter your business card endings below");
    expect(setup("promises")).toEqual(["Turn on the Text and email sweep"]);
  });

  it("with every switch off a tick does nothing at all", async () => {
    setHeartbeatAddress("https://monitor.example/abc");
    const before = JSON.stringify(getDb().prepare("SELECT * FROM app_settings ORDER BY key").all());
    await tick(E("2027-01-04T12:00"));
    expect(JSON.stringify(getDb().prepare("SELECT * FROM app_settings ORDER BY key").all())).toBe(before);
    expect(lastSweep()).toBeNull();
    expect(stub().requests).toEqual([]);
    expect(stubMail().requests).toEqual([]);
  });

  it("alert hours default to 7:00 AM to 8:00 PM and skip quiet days", () => {
    expect(getAlertHours()).toEqual({ start: "07:00", end: "20:00", quietDays: [] });
    expect(alertsAllowed(E("2027-01-04T07:00"))).toBe(true);
    expect(alertsAllowed(E("2027-01-04T06:59"))).toBe(false);
    expect(alertsAllowed(E("2027-01-04T20:00"))).toBe(false);
    setAlertHours({ start: "07:00", end: "20:00", quietDays: [1] });
    expect(alertsAllowed(E("2027-01-04T12:00"))).toBe(false);
    expect(() => setAlertHours({ start: "20:00", end: "07:00", quietDays: [] })).toThrow("later");
  });

  it("card endings take 4 digits only, so a full number is never kept", () => {
    const none = { workContacts: [], groupChats: [], leaveOut: [] };
    expect(() => setPeople({ ...none, cardEndings: ["12345"] })).toThrow("last 4 digits");
    setPeople({ ...none, cardEndings: ["1234", " 1234 ", ""] });
    expect(getPeople().cardEndings).toEqual(["1234"]);
  });

  it("the touch screen count appears only with the Needs you switch, per board", () => {
    addNeedsYou(item());
    const stat = (b: "josh" | "christine") => touchView(new Date(), 3).boards[b].stats.find((s) => s.label === "Needs you")?.value;
    expect(stat("josh")).toBeUndefined();
    setSwitch("needs_you", true);
    expect([stat("josh"), stat("christine")]).toEqual(["1", "0"]);
  });

  it("the touch screen's usage bars change only with the Token meters switch", () => {
    const keys = () => touchView(new Date(), 3).builds.usage.map((u) => u.key);
    expect(keys()).toEqual(["plan", "fable", "budget", "dashboard"]);
    setSwitch("token_meters", true);
    expect(keys()).toEqual(["own", "all", "budget"]);
    expect(touchView(new Date(), 3).builds.usage[1].value).toBe("not read");
  });
});

describe("outage alert", () => {
  const sent: string[] = [];
  const send = async (a: string) => {
    sent.push(a);
    return { ok: true, status: 200 };
  };
  beforeEach(() => void (sent.length = 0));

  it("calls the address every 5 minutes, exactly as entered", async () => {
    setHeartbeatAddress("https://monitor.example/abc");
    setSwitch("outage_alert", true);
    const t = E("2027-01-04T12:00").getTime();
    const out: string[] = [];
    for (let s = 0; s <= 600; s += 30) out.push(await heartbeatTick(new Date(t + s * 1000), send));
    expect(out.filter((o) => o === "sent").length).toBe(3); // at 0, 5 and 10 minutes
    expect(new Set(sent)).toEqual(new Set(["https://monitor.example/abc"]));
    expect(getHeartbeatLast()!.ok).toBe(true);
  });

  it("empty address, switch off, or not the installed copy: no call", async () => {
    setSwitch("outage_alert", true);
    expect(await heartbeatTick(new Date(), send)).toBe("off");
    setHeartbeatAddress("https://monitor.example/abc");
    expect(await heartbeatTick(new Date())).toBe("off"); // no CC_INSTALLED: the real call is not even available
    setSwitch("outage_alert", false);
    expect(await heartbeatTick(new Date(), send)).toBe("off");
    expect(sent).toEqual([]);
    expect(() => setHeartbeatAddress("http://monitor.example")).toThrow("https://");
  });

  it("a failed call is noted and does not throw", async () => {
    setHeartbeatAddress("https://monitor.example/abc");
    setSwitch("outage_alert", true);
    expect(featureOn("outage_alert")).toBe(true);
    expect(await heartbeatTick(new Date(), async () => { throw new Error("x"); })).toBe("failed");
    expect(getHeartbeatLast()!.detail).toBe("no answer");
  });
});
