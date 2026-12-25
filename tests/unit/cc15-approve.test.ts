import fs from "node:fs";
import path from "node:path";
import { afterEach, beforeEach, describe, expect, it } from "vitest";
import { getDb } from "../../src/lib/db";
import { setSwitch } from "../../src/lib/assistant/features";
import { listAssistantProblems } from "../../src/lib/assistant/problems";
import { scopesFor } from "../../src/lib/feeds/google";
import { MailRefused, sendMail, setAllowedAddress, type MailKind } from "../../src/lib/mail/send";
import { stubMail } from "../../src/lib/mail/stub";
import { runNeedsAction } from "../../src/lib/needs/actions";
import { finishNeedsYou, listNeedsYou } from "../../src/lib/needs/store";
import { recordLookup } from "../../src/lib/phone/store";
import { parse } from "../../src/lib/sweep/commands";
import { findItems, forgetWords, getItem, giveNumber, listChanges, skipItem } from "../../src/lib/sweep/items";
import { allAutoOff, AUTO_SOURCE, examples, forgetExamples, kindRecords, neverAuto, saveExample, setAuto } from "../../src/lib/sweep/learn";
import { sendDraft } from "../../src/lib/sweep/replies";
import { approveReview, dropReview, firstRunDone, reviewList, sweepUpkeep } from "../../src/lib/sweep/run";
import { AUTO_SPAM_SOURCE, autoSpamOn, confirmSpam, markLikely, notSpam, offerAutoSpam, setAutoSpam, spamState } from "../../src/lib/sweep/spam";
import { HELP, lastSummary, sendSummaries, summaryWords } from "../../src/lib/sweep/summary";
import { sendReply } from "../../src/lib/texts/send";
import { setMyNumber } from "../../src/lib/texts/settings";
import {
  ago, asks, CLIENT, command, connectGoogle, count, DAY, E, event, CALS, HOUR, K, kit, later, mail, ME, MIN, moveTo, needs, NEW, now, prompts, rawMail, readCommands, sent, setAnswers, setUp, SUB, sweep, tearDown, text, time, toOthers, toSelf, workEvents,
} from "./sweep-kit";

// CC15 checks 4, 5, 6 and 7: approving by text, where email may go, replies that send by themselves, and
// the 60-day first run.

beforeEach(() => setUp());
afterEach(tearDown);

const mine = (who: string, words: string, over = {}) => text(who, words, { mine: true, at: ago(2 * HOUR), ...over });
const lastWord = () => toSelf()[toSelf().length - 1];
const byWord = (w: string) => findItems("1").find((i) => i.title.includes(w))!;

// Three texts to answer, numbered 1 to 3, a likely-spam number as J4, and the summary sent.
const A = SUB;
const B = CLIENT;
const C = "+15615550112"; // Sample Lead
async function summaryOut(): Promise<void> {
  setAnswers({
    grout: asks("which grout", { draft: "Gray" }),
    paint: asks("which paint", { draft: "White" }),
    fence: asks("about the fence", { draft: "I will check" }),
    junk: { spam: true, asks: "selling something" },
  });
  text(A, "Which grout?", { at: ago(4 * HOUR) });
  text(B, "Which paint?", { at: ago(3 * HOUR) });
  text(C, "And the fence?", { at: ago(2 * HOUR) });
  text(NEW, "junk offer", { at: ago(HOUR) });
  await sweep();
  expect(findItems("number IS NOT NULL").map((i) => [i.number, i.kind])).toEqual([[1, "question"], [2, "question"], [3, "question"], [4, "spam"]]);
  expect(toSelf().length).toBe(1);
}
const say = async (words: string) => {
  const n = toSelf().length;
  command(words);
  await readCommands();
  return toSelf().slice(n).join("\n");
};

describe("the summary", () => {
  it("texts himself, emails his work address, counts first, numbered, with how to answer", async () => {
    await summaryOut();
    const t = toSelf()[0];
    expect(t.split("\n")[0]).toMatch(/^Command Center, .*: 3 need you, 1 likely spam\.$/);
    expect(t).toContain('1. Work Person: which grout\n   Reply: "Gray"');
    expect(t).toContain("J4. Likely spam: (561) 555-0190");
    expect(t.split("\n").pop()).toBe('Reply 1 2 4 to send. "3 edit: new text" to change. "5 skip" to drop. "J6" reports spam.');
    expect(stubMail().sent.length).toBe(1);
    const m = rawMail(stubMail().sent[0]);
    expect(m.head).toContain("To: josh@work.example\r\nSubject: Command Center summary: 3 need you, 1 likely spam");
    expect(m.body).toContain("2. Sample Client: which paint");
    expect(toOthers()).toEqual([]);
  });

  it("at most 10 items in the text, all of them in the email", async () => {
    setAnswers({ Question: asks("something") });
    for (let i = 0; i < 13; i++) mail({ from: `P${i} <p${i}@people.example>`, body: `Question ${i}?` });
    await sweep();
    const numbered = (s: string) => s.split("\n").filter((l) => /^\d+\. /.test(l)).length;
    expect(numbered(toSelf()[0])).toBe(10);
    expect(toSelf()[0]).toContain("and 3 more in Command Center");
    expect(numbered(rawMail(stubMail().sent[0]).body)).toBe(13);
  });

  it("the text waits for alert hours, the email does not, and what he closed meanwhile is left out", async () => {
    moveTo(E("2026-12-02T21:30"));
    setAnswers({ grout: asks("which grout"), paint: asks("which paint") });
    text(A, "Which grout?");
    text(B, "Which paint?");
    await sweep();
    expect([toSelf().length, stubMail().sent.length]).toEqual([0, 1]);
    finishNeedsYou(byWord("grout").needsId!, "josh");
    moveTo(E("2026-12-03T07:00"));
    await sweepUpkeep(now());
    await sweepUpkeep(now());
    expect(toSelf().length).toBe(1);
    expect(toSelf()[0]).toContain("which paint");
    expect(toSelf()[0]).not.toContain("which grout");
  });

  it("the switch off: items still land, no text and no email", async () => {
    setSwitch("text_approvals", false);
    setAnswers({ grout: asks("which grout") });
    text(A, "Which grout?");
    await sweep();
    expect(needs().length).toBe(1);
    expect([toSelf().length, stubMail().sent.length, count("sweep_summaries")]).toEqual([0, 0, 0]);
  });
});

describe("answering by text (check 4)", () => {
  beforeEach(summaryOut);

  it("one number sends that draft, unchanged, to that person, with one answer", async () => {
    expect(await say("2")).toBe("Sent 2.");
    expect(toOthers()).toEqual([[B, "White"]]);
    expect(needs().map((i) => i.title)).not.toContain("Sample Client: which paint"); // closed in the app too
    expect(getDb().prepare("SELECT approved_by FROM texts_sends WHERE purpose = 'reply'").all()).toEqual([{ approved_by: "josh" }]);
  });

  it.each(["1 3", "1, 3", "1 and 3", "send 1 3", "1\n3", " 1  3. "])("several: %j", async (words) => {
    expect(await say(words)).toBe("Sent 1, 3.");
    expect(toOthers()).toEqual([[A, "Gray"], [C, "I will check"]]);
  });

  it("edit sends his words, commas, colons and lines included", async () => {
    expect(await say("3 edit: The fence: Monday, 8 am.\nBring the gate")).toBe("Sent 3.");
    expect(toOthers()).toEqual([[C, "The fence: Monday, 8 am.\nBring the gate"]]);
  });

  it("skip drops it here and in the app, and sends nothing", async () => {
    expect(await say("1 skip")).toBe("Skipped 1.");
    expect(toOthers()).toEqual([]);
    expect(needs().length).toBe(3);
  });

  it("J4 confirms spam; a plain 4 and J1 do nothing and say why", async () => {
    expect(await say("4")).toContain("Reply J4 to report it");
    expect(await say("J1")).toContain("not marked as spam");
    expect(spamState(K(NEW))).toBe("likely");
    expect(await say("J4")).toContain("Marked spam J4. Report it on your iPhone.");
    expect(spamState(K(NEW))).toBe("confirmed");
    expect(toOthers()).toEqual([]);
  });

  it("several kinds in one text, one answer", async () => {
    expect(await say("1\n2 skip\nJ4")).toMatch(/^Sent 1\.\nSkipped 2\.\nMarked spam J4\./);
    expect(toSelf().length).toBe(2);
  });

  it.each(["1 2 5 skip", "yes", "ok", "send all", "2 maybe", "edit 2 hello", "3 edit", "3 edit:"])("not understood, nothing done: %j", async (words) => {
    expect(await say(words)).toContain("nothing was done");
    expect(toOthers()).toEqual([]);
    expect(needs().length).toBe(4);
  });

  it.each(["Buy 2 boxes of screws", "2x4 lumber, 16 ft", "561-555-0177 is the plumber", "2:30 dentist", "Milk"])("a note to himself is left alone: %j", async (words) => {
    expect(await say(words)).toBe("");
    expect(needs().length).toBe(4);
  });

  it("an unknown number, and one already closed", async () => {
    expect(await say("9")).toContain("9: there is no such number");
    finishNeedsYou(byWord("grout").needsId!, "josh"); // in the app
    expect(await say("1")).toContain("1: already closed");
    expect(toOthers()).toEqual([]);
  });

  it("the same command twice, or a number twice in one, sends once", async () => {
    expect(await say("1 1")).toBe("Sent 1.");
    expect(await say("1")).toContain("already closed");
    await readCommands();
    await readCommands();
    expect(toOthers().length).toBe(1);
  });

  it("two commands alike in one look are each answered", async () => {
    command("9");
    command("9");
    command("2");
    await readCommands();
    expect(toSelf().slice(1).map((t) => t.slice(0, 7))).toEqual(["9: ther", "9: ther", "Sent 2."]);
  });

  it("the app and a text at the same moment send one reply", async () => {
    const i = byWord("grout");
    const r = await Promise.all([sendDraft(i.id, null, "josh"), sendDraft(i.id, null, "josh")]);
    expect(r.map((x) => x.kind).sort()).toEqual(["not", "sent"]);
    expect(toOthers().length).toBe(1);
  });

  it("they wrote again since: held and said so, then sent only when he approves again", async () => {
    text(A, "Never mind the grout, use tile", { at: ago(0) });
    expect(await say("1 2")).toBe('Sent 2.\nHeld 1: they wrote again: "Never mind the grout, use tile". Reply 1 again to send it anyway.');
    expect(toOthers()).toEqual([[B, "White"]]);
    expect(needs().find((i) => i.title.includes("grout"))!.detail).toContain("Held");
    expect(await say("1")).toBe("Sent 1.");
  });

  it("he already answered from his phone: held", async () => {
    mine(A, "Gray is fine", { at: ago(0) });
    expect(await say("1")).toContain('Held 1: you already wrote "Gray is fine"');
    expect(toOthers()).toEqual([]);
  });

  it("Messages failing: Not sent, the item stays, and nothing is repeated", async () => {
    fs.writeFileSync(path.join(kit.dir, "mode"), "error");
    command("1");
    await readCommands();
    fs.writeFileSync(path.join(kit.dir, "mode"), "sent");
    const tries = toOthers().length;
    await readCommands();
    expect(toOthers().length).toBe(tries);
    expect(needs().find((i) => i.title.includes("grout"))!.detail).toContain("Not sent.");
  });

  it("the same words from anywhere else do nothing", async () => {
    text(A, "2", { at: ago(0) }); // from somebody else
    mine(B, "2", { at: ago(0) }); // from him, to somebody else
    const g = kit.m.group("chat9", "Crew", [A, B]);
    kit.m.say(g, { mine: true, text: "2", at: ago(0) });
    kit.m.say(kit.m.chat(ME), { text: "2", at: ago(0) }); // received in his own thread, not sent by him
    await readCommands();
    expect(toOthers()).toEqual([]);
    expect(count("sweep_commands")).toBe(0);
    expect(await say("3")).toBe("Sent 3."); // the control
  });

  it("Command Center's own texts are never commands", async () => {
    await readCommands();
    expect(count("sweep_commands")).toBe(0);
    expect(HELP).toContain("Reply 1 2 4 to send");
    expect(await say("9")).toContain("no such number"); // its answer starts with a number
    await readCommands();
    await readCommands();
    expect(toSelf().length).toBe(2);
  });

  it("a command more than a day old, and any with the switch off, does nothing", async () => {
    command("1");
    later(25 * HOUR);
    await readCommands();
    expect(toOthers()).toEqual([]);
    setSwitch("text_approvals", false);
    expect(await say("2")).toBe("");
    expect(toOthers()).toEqual([]);
  });

  it("a number is not used again for 7 days, and an old one means the item it was", async () => {
    await say("1");
    setAnswers({ trim: asks("which trim", { draft: "Pine" }) });
    later(HOUR);
    text(A, "Which trim?", { at: ago(MIN) });
    await sweep();
    expect(byWord("trim").number).toBe(5);
    expect(await say("1")).toContain("already closed");
    expect(toOthers()).toEqual([[A, "Gray"]]);
    later(8 * DAY);
    expect(giveNumber(byWord("trim").id, now())).toBe(1);
  });
});

describe("before any summary", () => {
  it("a number texted to himself does nothing", async () => {
    setSwitch("text_approvals", false);
    setAnswers({ grout: asks("which grout") });
    text(A, "Which grout?");
    await sweep();
    setSwitch("text_approvals", true);
    command("1");
    await readCommands();
    expect(toOthers()).toEqual([]);
    expect(toSelf()).toEqual([]);
  });

  it("how a text is read", () => {
    expect(parse("“2 edit: Sounds good”").commands).toEqual([{ do: "edit", n: 2, text: "Sounds good" }]);
    expect(parse("2 edit Sounds “good”").commands).toEqual([{ do: "edit", n: 2, text: "Sounds “good”" }]);
    expect(parse("j6 j7").commands).toEqual([{ do: "spam", n: 6 }, { do: "spam", n: 7 }]);
    expect(parse("Skip 4").commands).toEqual([{ do: "skip", n: 4 }]);
  });
});

describe("where email may go (check 5)", () => {
  const mailOut = (kind: string, to: string, over = {}) => sendMail({ kind: kind as MailKind, to, subject: "S", body: "B", ...over });
  beforeEach(() => setAllowedAddress("receipt", "receipts@books.example"));

  it.each([
    ["summary", "other@people.example"],
    ["summary", "receipts@books.example"], // the other kind's address
    ["receipt", "josh@work.example"],
    ["receipt", "other@people.example"],
    ["summary", "josh@work.example, other@people.example"],
    ["summary", "josh@work.example\r\nBcc: other@people.example"],
    ["summary", "Josh <josh@work.example>"],
    ["summary", "josh@work.example.evil.example"],
    ["summary", ""],
    ["anything", "josh@work.example"],
    ["constructor", "josh@work.example"],
  ])("refused: %s to %j", async (kind, to) => {
    await expect(mailOut(kind, to)).rejects.toBeInstanceOf(MailRefused);
    expect(stubMail().requests).toEqual([]);
  });

  it("the two set addresses are the control, and an empty setting sends nowhere", async () => {
    await mailOut("summary", "Josh@Work.example");
    await mailOut("receipt", "receipts@books.example");
    expect(stubMail().sent.map((r) => /^To: (.*)$/m.exec(r)![1].trim())).toEqual(["josh@work.example", "receipts@books.example"]);
    setAllowedAddress("receipt", "");
    await expect(mailOut("receipt", "")).rejects.toBeInstanceOf(MailRefused);
    await expect(mailOut("receipt", "receipts@books.example")).rejects.toBeInstanceOf(MailRefused);
    for (const bad of ["a@b.example, c@d.example", "a b@c.example", "nobody"]) expect(() => setAllowedAddress("summary", bad)).toThrow("one email address");
  });

  it("each path that writes mail: the summary goes to the setting only, Draft reply only makes a draft", async () => {
    setAnswers({ plans: asks("for plans") }, { text: "Hi" });
    mail({ from: "X <x@people.example>", body: "plans?", headers: { "Reply-To": "y@people.example" } });
    await sweep();
    await runNeedsAction(needs()[0].id, "sweep-draft", "josh");
    expect(stubMail().sent.map((r) => /^To: (.*)$/m.exec(r)![1].trim())).toEqual(["josh@work.example"]);
    expect(stubMail().drafts.length).toBe(1);
  });

  it("changed between making and sending: the new address, never the old", async () => {
    setAnswers({ grout: asks("which grout") });
    text(A, "Which grout?");
    stubMail().fail = "messages/send";
    await sweep();
    expect(listAssistantProblems().find((p) => p.key === "sweep:mail")!.reason).toContain("was not emailed");
    expect(stubMail().sent).toEqual([]);
    stubMail().fail = null;
    await sendSummaries(now());
    expect(stubMail().sent).toEqual([]); // a failed one is not repeated
  });

  it("Gmail connected before this build may not send: nothing goes, and a Problem says to connect again", async () => {
    connectGoogle({ kind: "gmail" }, scopesFor({ kind: "gmail" }).filter((s) => !s.endsWith("gmail.send")));
    setAnswers({ grout: asks("which grout") });
    text(A, "Which grout?");
    await sweep();
    expect(stubMail().sent).toEqual([]);
    expect(listAssistantProblems().find((p) => p.key === "sweep:mail")!.reason).toContain("connect Gmail again");
    await expect(mailOut("summary", "josh@work.example")).rejects.toThrow("Connect Gmail again");
  });

  it("only one file asks Gmail to send, and only the summary, the morning brief to himself and a confirmed overhead receipt use it", () => {
    const files: string[] = [];
    const walk = (d: string) => fs.readdirSync(d, { withFileTypes: true }).forEach((e) => (e.isDirectory() ? walk(path.join(d, e.name)) : files.push(path.join(d, e.name))));
    walk(path.resolve(__dirname, "../../src"));
    const uses = (re: RegExp) => files.filter((f) => re.test(fs.readFileSync(f, "utf8").replace(/^\s*\/\/.*$/gm, ""))).map((f) => f.slice(f.indexOf("src/"))).sort();
    expect(uses(/messages\/send|drafts\/send|nodemailer|smtp/i)).toEqual(["src/lib/mail/send.ts", "src/lib/mail/stub.ts"]);
    expect(uses(/\bsendMail\b/)).toEqual(["src/lib/day/briefs.ts", "src/lib/mail/send.ts", "src/lib/receipts/enter.ts", "src/lib/sweep/summary.ts"]);
  });
});

describe("replies that send by themselves (check 6)", () => {
  const ten = (kind = "acknowledge", result: "kept" | "edited" = "kept", n = 10) => {
    for (let i = 0; i < n; i++) saveExample(kind, result, "Got it", result === "kept" ? "Got it" : "Got it!", now());
  };
  // A text that needs only an acknowledgement, from somebody he has written to.
  async function ack(words = "I left the key under the mat", over: Partial<Parameters<typeof asks>[1]> = {}) {
    setAnswers({ [words]: asks("says it is done", { reply_kind: "acknowledge", draft: "Got it, thank you", ...over }) });
    mine(SUB, "Please leave the key");
    text(SUB, words);
    await sweep();
  }

  it("off at first: ten unchanged replies only make an item that asks", async () => {
    ten();
    await ack();
    expect(toOthers()).toEqual([]);
    const offer = listNeedsYou("josh", now(), "josh").filter((i) => i.source === AUTO_SOURCE);
    expect(offer.map((i) => i.title)).toEqual(['Send "Saying it was received" replies without asking?']);
    expect(listNeedsYou("josh", now(), "christine").filter((i) => i.source === AUTO_SOURCE)).toEqual([]);
    await runNeedsAction(offer[0].id, "sweep-auto-on", "josh");
    expect(kindRecords().find((k) => k.kind === "acknowledge")!.on).toBe(true);
  });

  it("nine, or one edited in the last ten: no offer, and the switch is refused", () => {
    ten("acknowledge", "kept", 9);
    expect(() => setAuto("acknowledge", true, "josh")).toThrow("after 10 in a row");
    ten("acknowledge", "edited", 1);
    ten("acknowledge", "kept", 9);
    expect(() => setAuto("acknowledge", true, "josh")).toThrow("after 10 in a row");
    ten("acknowledge", "kept", 1);
    setAuto("acknowledge", true, "josh"); // the control
  });

  it("only Josh, and only the short list", () => {
    ten();
    ten("answer");
    for (const by of ["christine", "claude", "duet", ""]) expect(() => setAuto("acknowledge", true, by)).toThrow("Only Josh");
    for (const kind of ["answer", "offer_visit", "other", "constructor"]) expect(() => setAuto(kind, true, "josh")).toThrow("never sends by itself");
    expect(() => sendReply({ key: K(SUB), text: "Hi", formId: "form-00001", by: "auto:acknowledge" })).toThrow("Only Josh");
  });

  it("on: sends, is listed in the next summary, and either switch stops it", async () => {
    ten();
    setAuto("acknowledge", true, "josh");
    await ack();
    expect(toOthers()).toEqual([[SUB, "Got it, thank you"]]);
    expect(lastWord()).toContain("1 reply sent by itself");
    expect(lastWord()).toContain('Sent by itself to Work Person: "Got it, thank you"');
    expect(needs().filter((i) => i.source === "sweep")).toEqual([]);
    allAutoOff("josh");
    later(DAY);
    await ack("I left the second key");
    expect(toOthers().length).toBe(1);
    setAuto("acknowledge", true, "josh");
    setSwitch("reply_learning", false);
    later(DAY);
    await ack("I left the third key");
    expect(toOthers().length).toBe(1);
  });

  const L = (words: string, isMine = false) => ({ id: "1", at: 0, mine: isMine, from: "", text: words, fresh: true });
  const never = (words: string, draft = "Got it, thank you", over: { known?: boolean; group?: boolean; channel?: "text" | "email" } = {}, sure = true, payment = false, kind = "acknowledge", his = "Please leave the key") =>
    neverAuto({ channel: "text", known: true, group: false, lines: [L(his, true), L(words)], ...over }, draft, sure, payment, kind);

  it("the never list is checked by code, in what they wrote and in the draft", () => {
    expect(never("I left the key under the mat")).toBeNull(); // the control
    expect(never("That will be $400")).toBe("a price");
    expect(never("My quote is ready")).toBe("a price");
    expect(never("I need the deposit")).toBe("a payment");
    expect(never("ok", "I will pay you")).toBe("a payment");
    expect(never("All set", undefined, {}, true, true)).toBe("a payment"); // Claude said so
    expect(never("We added two outlets")).toBe("the scope of work");
    expect(never("Please sign it")).toBe("a contract");
    expect(never("The floor is damaged")).toBe("a complaint");
    expect(never("I am very disappointed")).toBe("a complaint");
    expect(never("Coming Thursday")).toBe("a new date or time");
    expect(never("I am here", "See you at 3 pm")).toBe("a new date or time");
    expect(never("I left the key", undefined, { known: false })).toBe("it is a new number");
    expect(never("I left the key", undefined, {}, false)).toBe("Claude was not sure");
    expect(never("I left the key", undefined, { group: true })).toBe("it goes to a group");
    expect(never("I left the key", undefined, { channel: "email" })).toBe("it is not a text reply");
    expect(never("I left the key", undefined, {}, true, false, "answer")).toBe("it is not a kind that can send by itself");
    expect(never("I left the key", "Which one?")).toBe("it says more than a short confirmation");
    // A time he offered himself may be confirmed.
    expect(never("Friday at 2 is good", "See you Friday at 2", {}, true, false, "confirm_time", "Can you do Friday at 2?")).toBeNull();
    expect(never("Friday at 3 is good", "See you Friday at 3", {}, true, false, "confirm_time", "Can you do Friday at 2?")).toBe("a new date or time");
  });

  it.each([
    ["I left the invoice for $300", {}],
    ["I left it, but the door is broken", {}],
    ["I will come Thursday", {}],
    ["I left the paper to sign", {}],
    ["I left some extra tile", {}],
    ["I left something", { sure: false }],
    ["I left the thing", { payment: true }],
  ])("switched on, and still not sent: %s", async (words, over) => {
    ten();
    setAuto("acknowledge", true, "josh");
    await ack(words, over);
    expect(toOthers()).toEqual([]);
    expect(needs().filter((i) => i.source === "sweep").length).toBe(1);
  });

  it("examples: what he changed goes to Claude next time, the words go after 30 days, the result stays", async () => {
    setAnswers({ grout: asks("which grout", { draft: "Gray" }) });
    text(A, "Which grout?");
    await sweep();
    await sendDraft(byWord("grout").id, "Light gray please", "josh");
    later(HOUR);
    text(B, "Which paint?", { at: ago(MIN) });
    await sweep();
    expect(prompts()[1].examples).toEqual({ answer: [{ draft: "Gray", sent: "Light gray please" }] });
    forgetExamples(new Date(Date.now() + 29 * DAY));
    expect(Object.keys(examples())).toEqual(["answer"]);
    forgetExamples(new Date(Date.now() + 31 * DAY));
    expect(examples()).toEqual({});
    expect(getDb().prepare("SELECT reply_kind, result, draft, sent FROM sweep_examples").all()).toEqual([{ reply_kind: "answer", result: "edited", draft: null, sent: null }]);
    forgetWords(new Date(Date.now() + 31 * DAY));
    expect(getItem(byWord("grout").id)!.draft).toBeNull();
  });
  it("a skip counts against the ten, and with learning off nothing is kept", async () => {
    setAnswers({ grout: asks("which grout", { reply_kind: "acknowledge" }) });
    text(A, "Which grout?");
    await sweep();
    skipItem(byWord("grout"), "josh");
    expect(kindRecords().find((k) => k.kind === "acknowledge")).toMatchObject({ kept: 0, of: 1 });
    setSwitch("reply_learning", false);
    ten();
    expect(count("sweep_examples")).toBe(1);
  });
});

describe("spam that confirms itself", () => {
  const nums = [1, 2, 3, 4, 5].map((n) => `p:561555017${n}`);
  it("off until 30 days with no wrong calls and he turns it on; a wrong call starts the wait again", async () => {
    for (const k of nums) markLikely(k, now());
    for (const k of nums) confirmSpam(k, "josh", now());
    offerAutoSpam(now());
    expect(needs()).toEqual([]);
    expect(() => setAutoSpam(true, "josh", now())).toThrow("after 30 days");
    later(30 * DAY);
    offerAutoSpam(now());
    expect(needs().map((i) => i.source)).toEqual([AUTO_SPAM_SOURCE]);
    expect(autoSpamOn()).toBe(false);
    markLikely("p:5615550179", now());
    notSpam("p:5615550179", "josh", now());
    expect(() => setAutoSpam(true, "josh", now())).toThrow("no wrong calls");
    later(30 * DAY);
    expect(() => setAutoSpam(true, "christine", now())).toThrow("Only Josh");
    setAutoSpam(true, "josh", now());
    setAnswers({ warranty: { spam: true, asks: "x" } });
    text(NEW, "warranty offer");
    await sweep();
    expect(spamState(K(NEW))).toBe("confirmed");
    expect(lastWord()).toContain("Hidden as spam: (561) 555-0190");
  });

  it("a number Phone lookup already calls a telemarketer needs no Claude, and no new lookup is paid for", async () => {
    recordLookup({ phone: "5615550190", verdict: "telemarketer", score: 90, reasons: [], detail: {}, source: "desktop", user: "josh", createdAt: "2026-12-01T10:00:00-05:00" });
    text(NEW, "Hello there, quick question");
    await sweep();
    expect(prompts()).toEqual([]);
    expect(needs().map((i) => i.title)).toEqual(["Likely spam: (561) 555-0190"]);
    expect(count("twilio_cache")).toBe(0);
  });
});

describe("the first run (check 7)", () => {
  beforeEach(async () => {
    tearDown();
    await setUp({ firstDone: false });
    setAnswers({
      grout: asks("which grout", { draft: "Gray" }),
      "Friday at 2": { times: [time()] },
      deck: asks("a deck", { lead: true, draft: "Thanks for reaching out." }),
      drawings: { promises: [{ what: "send the drawings", date: "2026-12-07" }] },
      warranty: { spam: true, asks: "selling" },
      ancient: asks("ANCIENT"),
    });
    text(A, "Which grout?", { at: ago(40 * DAY) });
    mine(B, "Can you do Friday at 2?", { at: ago(3 * DAY) });
    text(B, "Friday at 2 works", { at: ago(2 * DAY) });
    text(NEW, "Do you build a deck?", { at: ago(20 * DAY) });
    text("+15615550191", "warranty", { at: ago(5 * DAY) });
    mail({ from: "Josh <josh@work.example>", to: "sub@tile.example", body: "I'll send the drawings", at: ago(DAY) });
    text(C, "ancient question?", { at: ago(61 * DAY) });
    mail({ body: "ancient question?", at: ago(61 * DAY) });
  });
  const nothingLanded = async () => {
    const { listCards } = await import("../../src/lib/kanban/store");
    return [listCards().length, listChanges().length, workEvents().length, count("sweep_spam"), toOthers().length, stubMail().drafts.length];
  };

  it("reads 60 days, lands nothing, and gives one list", async () => {
    await sweep();
    expect(firstRunDone()).toBe(true);
    expect(reviewList().map((i) => i.kind).sort()).toEqual(["agreed", "lead", "promise", "question", "spam"]);
    expect(JSON.stringify(prompts())).not.toContain("ancient");
    expect(await nothingLanded()).toEqual([0, 0, 0, 0, 0, 0]);
    expect(needs().map((i) => i.title)).toEqual(["Your 60-day review list is ready: 5 to look at"]);
    expect(lastWord()).toContain("5 on your 60-day review list");
  });

  it("running twice makes no duplicates, before or after approval", async () => {
    await sweep();
    await sweep();
    expect(reviewList().length).toBe(5);
    expect(needs().length).toBe(1);
    expect(count("sweep_summaries")).toBe(1);
    await approveReview("all", "josh");
    await approveReview("all", "josh");
    const landed = await nothingLanded();
    expect(landed).toEqual([1, 3, 1, 1, 0, 0]);
    await sweep();
    expect(await nothingLanded()).toEqual(landed);
    expect(findItems("1").length).toBe(5);
  });

  it("a text and an email that arrive late, stamped before the first run ended, are still read", async () => {
    await sweep();
    text(A, "Which grout, again?", { at: ago(5 * MIN) }); // a thread it knows
    text("+15615550192", "Which grout for the hall?", { at: ago(5 * MIN) }); // one it does not
    mail({ body: "Which grout for the bath?", at: ago(5 * MIN) });
    text("+15615550193", "Which grout, last month?", { at: ago(30 * DAY) });
    later(MIN);
    expect(await sweep()).toContain("3 conversations read, 3 items found");
  });

  it("the first run stopped half way and run again: no duplicates", async () => {
    for (let i = 0; i < 70; i++) mail({ from: `P${i} <p${i}@people.example>`, body: `Which grout ${i}?`, at: ago(DAY) });
    await sweep();
    const n = reviewList().length;
    expect(n).toBeGreaterThan(60);
    getDb().prepare("DELETE FROM app_settings WHERE key IN ('sweep_first_done_at', 'sweep_mail_since')").run();
    getDb().prepare("DELETE FROM sweep_seen").run(); // as if it stopped before marking anything
    await sweep();
    expect(reviewList().length).toBe(n);
  });

  it("one by one: approve carries out that one, drop does nothing, and the list closes when it is empty", async () => {
    await sweep();
    const of = (kind: string) => reviewList().find((i) => i.kind === kind)!.id;
    expect(await approveReview([of("agreed")], "josh")).toContain("1 approved");
    expect(workEvents().length).toBe(1);
    expect(reviewList().length).toBe(4);
    dropReview([of("lead")], "josh");
    dropReview([of("spam")], "josh");
    expect(await nothingLanded()).toEqual([0, 1, 1, 0, 0, 0]);
    await approveReview("all", "josh");
    expect(needs().map((i) => i.title)).toEqual(["Work Person: which grout"]); // the reminder is not due
    expect(toOthers()).toEqual([]); // approving the list never sends a reply
  });

  it("Christine cannot approve or drop it", async () => {
    await sweep();
    await expect(approveReview("all", "christine")).rejects.toThrow("Only Josh");
    expect(() => dropReview("all", "christine")).toThrow("Only Josh");
    expect(reviewList().length).toBe(5);
  });
});

describe("switches", () => {
  it("needs a place to put things, something to read, and his number for the text", async () => {
    setSwitch("needs_you", false);
    text(A, "Which grout?");
    expect(await sweep()).toContain("Turn on the Needs you list");
    expect(prompts()).toEqual([]);
    setSwitch("needs_you", true);
    setMyNumber("");
    setAnswers({ grout: asks("which grout") });
    await sweep();
    expect(sent()).toEqual([]);
    expect(stubMail().sent.length).toBe(1);
    expect(summaryWords(lastSummary()!, true).text).toContain("which grout");
  });
  it("personal Gmail is never read: only the work mailbox and three calendars are asked", async () => {
    event(CALS.work, "x", "2026-12-04T08:00", "2026-12-04T09:00");
    text(NEW, "Do you build a deck?");
    setAnswers({ deck: asks("a deck", { lead: true }) });
    await sweep();
    expect(Object.keys(stubMail().events).sort()).toEqual([CALS.hers, CALS.personal, CALS.work].sort());
  });
});
