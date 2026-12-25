import fs from "node:fs";
import path from "node:path";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { getDb } from "../../src/lib/db";
import { addDays } from "../../src/lib/ezbinder/dates";
import { stub } from "../../src/lib/ezconnector/stub";
import { setSwitch } from "../../src/lib/assistant/features";
import type { Finding } from "../../src/lib/sweep/claude";
import { setSetting } from "../../src/lib/kanban/state";
import { ezLink, go, linkTo, mayOpen, outside, realAddress, toPlace, withoutLinks, type Place } from "../../src/lib/links";
import { stubMail } from "../../src/lib/mail/stub";
import { finishNeedsYou } from "../../src/lib/needs/store";
import { findItems, getItem, listChanges } from "../../src/lib/sweep/items";
import { revertChange, revertItem, setDeliveryPerson } from "../../src/lib/sweep/land";
import { lastSummary, summaryWords } from "../../src/lib/sweep/summary";
import { asks, CALS, CLIENT, connectGoogle, event, HOUR, ago, K, kit, later, mail, MIN, needs, NEW, rawMail, setAnswers, setUp, SUB, sweep, tearDown, text, time, toSelf } from "./sweep-kit";

// CC19 checks 6 and 7: the link on every hand step, and deliveries whose date changes.

vi.mock("server-only", () => ({}));
let role: "josh" | "christine" | null = "josh";
vi.mock("../../src/lib/auth", () => ({ currentUser: () => (role ? { id: 1, role, username: role } : null) }));

const JOB = "00000000-0000-4000-8000-000000000001";
const JOB_LINK = `https://ezcontractorbinder.com/projects/${JOB}`;
const APPT_LINK = "https://ezcontractorbinder.com/calendar?appointment=00000000-0000-4000-8000-0000000000a1";
const PUBLIC = "https://home.example.com";
const appointments = () => stub().calls.filter((c) => c.name === "create_appointment");
const mine = (who: string, words: string, at = ago(2 * HOUR)) => kit.m.say(kit.m.chat(who), { mine: true, text: words, at });
const links = (i = needs()[0]) => i.actions.flatMap((a) => (a.kind === "link" ? [a.href] : []));
const words = (full: boolean) => summaryWords(lastSummary()!, full).text;

beforeEach(async () => {
  role = "josh";
  await setUp();
  setSetting("public_base_url", PUBLIC);
});
afterEach(tearDown);

describe("making links", () => {
  const all: Place[] = [{ to: "text", id: K(NEW) }, { to: "voicemail", id: 7 }, { to: "appointment", id: 3 }, { to: "job", id: JOB }, { to: "ezbinder" }, { to: "mail", id: "18c2f0a" }, { to: "drafts" }, { to: "sent" }, { to: "calendar", id: "2026-12-04" }];
  it("every kind goes out and comes back the same", () => {
    for (const p of all) {
      const [, , kind, id] = go(p).split("/");
      expect(toPlace(kind, decodeURIComponent(id))).toEqual(p);
    }
  });
  it.each([
    ["text", "https://evil.example"], ["text", "g:not-a-group"], ["text", "javascript:alert(1)"], ["mail", "x/../../y"], ["mail", "https://evil.example"], ["job", "a b"], ["calendar", "tomorrow"], ["appointment", "1;2"], ["voicemail", "-1"], ["drafts", "x"], ["elsewhere", "open"],
  ])("nothing the app did not make: %s %s", (kind, id) => expect(toPlace(kind, id)).toBeNull());
  it("only EZ Binder's own plain addresses are kept", () => {
    expect(ezLink(JOB_LINK)).toBe(JOB_LINK);
    for (const bad of ["http://ezcontractorbinder.com/x", "https://ezcontractorbinder.com.evil.example/x", "https://ezcontractorbinder.com@evil.example", "https://evil.example/ezcontractorbinder.com", "javascript:1", "https://ezcontractorbinder.com/x\nhttps://evil.example"]) expect(ezLink(bad)).toBe("");
  });
  it("texts and emails get a full address; a thread goes through the public one, or sms: without it", () => {
    expect(outside(go({ to: "text", id: K(NEW) }))).toBe(`${PUBLIC}/go/text/p%3A5615550190`);
    expect(outside("/money#payments")).toBe(`${PUBLIC}/money#payments`);
    expect(outside(go({ to: "drafts" }))).toBe("https://mail.google.com/mail/u/josh%40work.example/#drafts");
    expect(outside(go({ to: "calendar", id: "2026-12-04" }))).toContain("/r/day/2026/12/4");
    for (const base of ["", "http://localhost:3100", "http://127.0.0.1:3100", "https://localhost"]) {
      setSetting("public_base_url", base);
      expect(outside(go({ to: "text", id: K(NEW) }))).toBe("sms:+15615550190");
      expect(outside(`/texts?t=${encodeURIComponent(K(NEW))}`)).toBe("sms:+15615550190");
      expect(outside("/money#payments")).toBeNull();
      expect(outside(go({ to: "ezbinder" }))).toBe("https://ezcontractorbinder.com");
    }
  });
  it("web addresses in other people's words are taken out", () => {
    expect(withoutLinks("See https://evil.example/x and www.evil.example or evil-site.com/a now")).toBe("See [link] and [link] or [link] now");
    expect(withoutLinks("Meet at 9.30, cost $5.50, at Sample Co. in town")).toBe("Meet at 9.30, cost $5.50, at Sample Co. in town");
  });
});

describe("opening a link, for each login", () => {
  const get = async (p: string) => {
    const { GET } = await import("../../src/app/go/[kind]/[id]/route");
    return GET(new Request(`http://127.0.0.1:3190${p}`));
  };
  const his = [go({ to: "text", id: K(NEW) }), go({ to: "voicemail", id: 1 }), go({ to: "appointment", id: 1 }), go({ to: "mail", id: "18c2" }), go({ to: "drafts" }), go({ to: "sent" })];
  const both = [go({ to: "job", id: JOB }), go({ to: "ezbinder" }), go({ to: "calendar", id: "2026-12-04" })];
  it("Josh opens all of them", async () => {
    for (const p of [...his, ...both]) expect((await get(p)).status, p).toBeLessThan(400);
    const page = await get(his[0]);
    expect(await page.text()).toContain('href="sms:+15615550190"');
    expect((await get(both[1])).headers.get("location")).toBe("https://ezcontractorbinder.com");
  });
  it("Christine: not found for his messages, voicemail and mail; EZ Binder and the calendar open", async () => {
    role = "christine";
    for (const p of his) {
      const r = await get(p);
      expect(r.status, p).toBe(404);
      expect(await r.text()).toBe("Not found.");
    }
    for (const p of both) expect((await get(p)).status, p).toBe(307);
    expect(mayOpen({ to: "text", id: K(NEW) }, null)).toBe(false);
  });
  it("nobody signed in goes to the sign-in page, whatever the link", async () => {
    role = null;
    for (const p of [...his, ...both]) expect((await get(p)).headers.get("location"), p).toBe("/signin");
  });
  it("a made-up link opens nothing", async () => {
    for (const p of ["/go/text/https%3A%2F%2Fevil.example", "/go/job/%E0%A4%A", "/go/x/open", "/go/mail/"]) expect((await get(p)).status, p).toBe(404);
  });
  it("a link that is Josh's is never on an item for anybody else", () => {
    expect(linkTo({ to: "sent" })).toMatchObject({ josh: true });
    expect(linkTo({ to: "ezbinder" })).not.toHaveProperty("josh");
  });
});

describe("the summary carries each item's links", () => {
  it("each on its own line, whole, in the text and in the email", async () => {
    setAnswers({ Swap: { asks: "wants a bigger closet", extra_work: "change_order", needs_reply: false }, Porch: asks("asks about the porch"), Quote: asks("wants the drawings", { draft: "" }) });
    text(CLIENT, "Swap the closet for a bigger one");
    text(SUB, "Porch ok?");
    mail({ threadId: "18cabc", subject: "Quote", body: "Quote please, with the drawings" });
    await sweep();
    const emailed = rawMail(stubMail().sent[0]).body;
    for (const said of [toSelf()[0], emailed, words(true)]) {
      const lines = said.split("\n");
      expect(lines).toContain(JOB_LINK); // copy the change order into EZ Binder
      expect(lines).toContain("https://mail.google.com/mail/u/josh%40work.example/#all/18cabc");
      expect(lines).toContain(`${PUBLIC}/texts?t=p%3A5615550111`);
      expect(lines.some((l) => l.includes("p%3A5615550120"))).toBe(false); // he answers that one with its number
    }
    for (const i of needs()) expect(links(i).length, i.title).toBeGreaterThan(0);
  });

  // Every hand step the sweep leaves, and the link each must have (the table in docs/sessions/CC19-status.md).
  const DAY_LINK = "/go/calendar/2026-12-04";
  const at2 = (over = {}) => ({ times: [time(over)] });
  const STEPS: [string, Partial<Finding>, RegExp[], (() => void)?][] = [
    ["a likely spam text", { spam: true }, [/^\/go\/text\/p%3A5615550190$/]],
    ["a change order to copy", { extra_work: "change_order", asks: "one more shelf" }, [new RegExp(`^/go/job/${JOB}$`)]],
    ["a text with no draft", { asks: "wants something", needs_reply: true }, [/^\/texts\?t=/]],
    ["an agreed time, calendar not allowed", at2(), [new RegExp(`^${DAY_LINK}$`)], () => connectGoogle({ kind: "calendar", slug: "josh_work" }, ["https://www.googleapis.com/auth/calendar.readonly"])],
    ["an agreed time over another", at2(), [new RegExp(`^${DAY_LINK}$`)], () => event(CALS.work, "Dentist", "2026-12-04T14:00", "2026-12-04T15:00")],
    ["a time that belongs to other guests too", at2(), [new RegExp(`^${DAY_LINK}$`)], () => event(CALS.work, "Site visit with all", "2026-12-04T14:00", "2026-12-04T15:00", { attendees: [{ email: "a@b.example" }, { email: "c@d.example" }] } as never)],
    ["a cancelled time", at2({ kind: "cancellation" }), [new RegExp(`^${DAY_LINK}$`)]],
    ["a delivery with nobody chosen", at2({ kind: "delivery", what: "Tile delivery" }), [new RegExp(`^/go/job/${JOB}$`)]],
  ];
  it.each(STEPS)("%s: in the item, the text and the email", async (_n, finding, wants, before) => {
    before?.();
    setAnswers({ Step: finding });
    if (finding.times) mine(CLIENT, "Friday at 2?");
    text(finding.spam ? NEW : CLIENT, finding.times ? "Step: Friday at 2 works" : "Step");
    await sweep();
    expect(needs().length).toBe(1);
    const found = links();
    for (const w of wants) expect(found.filter((l) => w.test(l)).length, `${w} in ${found}`).toBe(1);
    for (const said of [toSelf()[0], rawMail(stubMail().sent[0]).body]) for (const l of found) expect(said.split("\n")).toContain(outside(l));
  });

  it("a likely spam voicemail, and spam hidden without asking, have theirs in both too", async () => {
    setSwitch("voicemail", true);
    setAnswers({ Junk: { spam: true } });
    const v = kit.v.leave(NEW, "Junk", ago(HOUR));
    await sweep();
    expect(links()).toEqual([`/go/voicemail/${v}`]);
    const both = () => [toSelf().pop()!, rawMail(stubMail().sent.slice(-1)[0]).body];
    for (const said of both()) expect(said.split("\n")).toContain(`${PUBLIC}/go/voicemail/${v}`);
    setSetting("sweep_auto_spam", "1");
    text("+15615550191", "Junk");
    await sweep();
    expect(findItems("kind = 'spam'")[1].outcome).toContain("Report it on your iPhone");
    for (const said of both()) expect(said.split("\n")).toContain(`${PUBLIC}/go/text/p%3A5615550191`);
  });

  it("a long text holds fewer items, never half a link", async () => {
    setAnswers({ Long: { ...asks("w".repeat(160)), draft: "d".repeat(400), extra_work: "change_order" } });
    for (let i = 0; i < 10; i++) text(`+156155501${30 + i}`, "Long");
    await sweep();
    const said = toSelf()[0];
    expect(said.length).toBeLessThanOrEqual(4000);
    expect(said).toMatch(/and \d+ more in Command Center/);
    expect(said.split("\n").pop()).toContain("Reply 1 2 4 to send");
    for (const l of said.split("\n").filter((x) => x.startsWith("https://"))) expect(words(true).split("\n")).toContain(l);
  });

  it("a link in a message changes no link, and is not repeated", async () => {
    const bad = "https://evil.example/pay";
    setAnswers({ Pay: { ...asks(`wants you to open ${bad}`), draft: "", times: [time({ what: `Visit ${bad}`, kind: "cancellation" })] } });
    text(SUB, `Pay here ${bad} sms:+15615559999 and move Friday 2pm`);
    await sweep();
    expect(needs().length).toBe(2);
    for (const i of needs()) for (const h of links(i)) expect(h).toMatch(/^\/(texts\?t=p%3A5615550120|go\/calendar\/2026-12-04)$/);
    for (const said of [toSelf()[0], rawMail(stubMail().sent[0]).body]) {
      expect(said).not.toContain("evil.example");
      expect(said).not.toContain("5559999");
      expect(said).toContain("[link]");
      for (const url of said.match(/\b(https?|sms):\S+/g) ?? []) expect(url).toMatch(/^https:\/\/(home\.example\.com|calendar\.google\.com|mail\.google\.com)\//);
    }
  });
});

describe("a delivery's date changes (check 7)", () => {
  const agree = async (date: string, start: string, over = {}, who = CLIENT, what = "Vanity delivery") => {
    later(5 * MIN);
    setAnswers({ Vanity: { times: [time({ what, kind: "delivery", date, start, end: null, ...over })] } });
    mine(who, `Is it ${Number(start.slice(0, 2))} then?`, ago(2 * MIN));
    text(who, `Vanity comes ${date} at ${Number(start.slice(0, 2))}`, { at: ago(MIN) });
    await sweep();
  };
  beforeEach(() => void setDeliveryPerson("Sample Helper"));

  it("one item with the old and new time and the appointment's link, and no new appointment", async () => {
    await agree("2026-12-04", "09:00");
    expect(appointments().length).toBe(1);
    expect(needs()).toEqual([]);
    await agree("2026-12-07", "10:00");
    expect(appointments().length).toBe(1);
    expect(needs().length).toBe(1);
    const [i] = needs();
    expect(i.title).toContain("Delivery moved, change it in EZ Binder");
    expect(i.detail).toContain("Was Fri, Dec 4, 9:00 AM to 10:00 AM. Now Mon, Dec 7, 10:00 AM to 11:00 AM");
    const link = links(i).find((h) => h.startsWith("/go/appointment/"))!;
    expect(realAddress(toPlace("appointment", link.split("/")[3])!)).toBe(APPT_LINK);
    expect(toSelf().pop()!.split("\n")).toContain(APPT_LINK);
    expect(rawMail(stubMail().sent.pop()!).body.split("\n")).toContain(APPT_LINK);
  });

  it("changed again before he did it: still one item, from what EZ Binder has to the newest", async () => {
    await agree("2026-12-04", "09:00");
    await agree("2026-12-07", "10:00");
    await agree("2026-12-08", "11:00");
    expect(appointments().length).toBe(1);
    expect(needs().length).toBe(1);
    expect(needs()[0].detail).toContain("Was Fri, Dec 4, 9:00 AM to 10:00 AM. Now Tue, Dec 8, 11:00 AM");
  });

  it("changed again after he did it: the old time is the one he set", async () => {
    await agree("2026-12-04", "09:00");
    await agree("2026-12-07", "10:00");
    finishNeedsYou(needs()[0].id, "josh");
    await agree("2026-12-08", "11:00");
    expect(needs()[0].detail).toContain("Was Mon, Dec 7, 10:00 AM");
  });

  it("said again with the same time: nothing new", async () => {
    await agree("2026-12-04", "09:00");
    await agree("2026-12-04", "09:00");
    expect(appointments().length).toBe(1);
    expect(needs()).toEqual([]);
  });

  it("back to the first time: the open item goes away", async () => {
    await agree("2026-12-04", "09:00");
    await agree("2026-12-07", "10:00");
    await agree("2026-12-04", "09:00");
    expect(appointments().length).toBe(1);
    expect(needs().filter((i) => i.title.includes("change it in EZ Binder"))).toEqual([]);
  });

  it("another thing for the same person is its own appointment", async () => {
    await agree("2026-12-04", "09:00");
    await agree("2026-12-07", "10:00", {}, CLIENT, "Tile delivery");
    expect(appointments().length).toBe(2);
  });

  it("no calendar: he is still told the old and the new", async () => {
    await agree("2026-12-04", "09:00");
    stubMail().fail = "events";
    await agree("2026-12-07", "10:00");
    expect(appointments().length).toBe(1);
    expect(needs()[0].detail).toMatch(/Was Fri, Dec 4.*Now Mon, Dec 7/);
  });

  it("EZ Binder never answered the first time: no second one either", async () => {
    await agree("2026-12-05", "09:00", {}, SUB, "Sample other");
    const { books, saveBooks } = await import("../../src/lib/ezconnector/stub");
    const b = books();
    b.lose = ["create_appointment"];
    saveBooks(b);
    await agree("2026-12-04", "09:00");
    expect(needs().some((i) => i.title.startsWith("Check EZ Binder"))).toBe(true);
    b.lose = [];
    saveBooks(b);
    const before = appointments().length;
    await agree("2026-12-07", "10:00");
    expect(appointments().length).toBe(before);
    expect(needs().find((i) => i.title.startsWith("Delivery moved"))!.detail).toContain("never confirmed the first one");
  });

  it("an answer with no link: the item opens the job", async () => {
    stub().noLinks = true;
    await agree("2026-12-04", "09:00");
    await agree("2026-12-07", "10:00");
    expect(toSelf().pop()!.split("\n")).toContain(JOB_LINK);
  });

  it("cancelled, then a new day: the one he has not deleted yet is moved, not doubled", async () => {
    await agree("2026-12-04", "09:00");
    await agree("2026-12-04", "09:00", { kind: "cancellation" });
    expect(needs()[0].title).toContain("cancelled");
    expect(needs()[0].detail).toContain("EZ Binder has the delivery on Fri, Dec 4");
    expect(links().some((h) => h.startsWith("/go/appointment/"))).toBe(true);
    await agree("2026-12-07", "10:00");
    expect(appointments().length).toBe(1);
    expect(needs().map((i) => i.title.slice(0, 14))).toEqual(["Delivery moved"]);
  });

  it("Revert: off the calendar, and a numbered item to delete it in EZ Binder with the link", async () => {
    await agree("2026-12-04", "09:00");
    const said = await revertChange(listChanges()[0].id, "josh");
    expect(said).toContain("It is on Needs you, with the link");
    const [i] = needs();
    expect(i.title).toContain("Delete the delivery in EZ Binder");
    expect(links(i).some((h) => h.startsWith("/go/appointment/"))).toBe(true);
    expect(i.actions.some((a) => a.kind === "run" && a.run === "sweep-revert")).toBe(false);
    later(HOUR);
    setAnswers({ Lamp: asks("asks about the lamp") });
    text(SUB, "Lamp?");
    await sweep();
    expect(toSelf().pop()!.split("\n")).toContain(APPT_LINK);
    // It is over now: a new date is a new appointment.
    await agree(addDays("2026-12-04", 5), "09:00");
    expect(appointments().length).toBe(2);
  });

  it("Revert of a move he had not made: EZ Binder keeps the old time and nothing is asked", async () => {
    await agree("2026-12-04", "09:00");
    await agree("2026-12-07", "10:00");
    const item = getItem(findItems("kind = 'delivery'").pop()!.id)!;
    expect(await revertItem(item, "josh")).toContain("EZ Binder was not changed: it has Fri, Dec 4");
    expect(needs()).toEqual([]);
    await agree("2026-12-08", "10:00");
    expect(needs()[0].detail).toContain("Was Fri, Dec 4");
    expect(appointments().length).toBe(1);
  });
});

it("one function, in one file, adds appointments", () => {
  const files = (d: string): string[] => fs.readdirSync(d, { withFileTypes: true }).flatMap((f) => (f.isDirectory() ? files(path.join(d, f.name)) : [path.join(d, f.name)]));
  const users = files(path.resolve(__dirname, "../../src")).filter((f) => /\bwriteTool(<[^>]*>)?\(\s*"create_appointment"/.test(fs.readFileSync(f, "utf8")));
  expect(users.map((f) => path.basename(f))).toEqual(["appointments.ts"]);
  expect((getDb().prepare("SELECT count(*) AS n FROM sweep_items").get() as { n: number }).n).toBe(0);
});
