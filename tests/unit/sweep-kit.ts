import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { vi } from "vitest";
import { TEST_SECRET_KEY, useTempDb, useTempKanban } from "./helpers";
import { getDb } from "../../src/lib/db";
import { runMigrations } from "../../src/lib/migrations";
import { ensureLayout } from "../../src/lib/kanban/store";
import { setSwitch } from "../../src/lib/assistant/features";
import { finishSignIn, startSignIn } from "../../src/lib/ezconnector/oauth";
import { resetStub, stubApprove } from "../../src/lib/ezconnector/stub";
import { scopesFor, writeBundle, type Target } from "../../src/lib/feeds/google";
import { nowEastern } from "../../src/lib/kanban/time";
import { setAllowedAddress } from "../../src/lib/mail/send";
import { resetStubMail, stubMail, type StubEvent, type StubMessage } from "../../src/lib/mail/stub";
import { insertContact } from "../../src/lib/deals/store";
import { listNeedsYou } from "../../src/lib/needs/store";
import { commandsTick, resetCommandsForTest } from "../../src/lib/sweep/commands";
import type { Finding } from "../../src/lib/sweep/claude";
import { sweepStep } from "../../src/lib/sweep/run";
import { followTexts, resetMatchForTest, textsTick } from "../../src/lib/texts/follow";
import { resetSendsForTest } from "../../src/lib/texts/send";
import { setMyNumber } from "../../src/lib/texts/settings";
import { MessagesDb, VoicemailDb } from "../fixtures/messages-db";

// Everything the CC15 tests share: invented texts, mail and calendars, a stand-in for the Claude command
// line, and a clock that stands still until a test moves it. All invented.

const REPO = path.resolve(__dirname, "../..");
export const MIN = 60_000;
export const HOUR = 60 * MIN;
export const DAY = 24 * HOUR;
export const START = new Date("2026-12-02T15:00:00-05:00"); // a Wednesday
export const ME = "+15615550100";
export const CLIENT = "+15615550111"; // Sample Client in the EZ Binder stand-in, on Sample Kitchen
export const SUB = "+15615550120"; // Work Person, a contact
export const NEW = "+15615550190"; // nobody knows this number
export const K = (n: string) => `p:${n.slice(2)}`;
export const E = (s: string) => new Date(`${s}:00-05:00`);

export const kit = { dir: "", m: null as unknown as MessagesDb, v: null as unknown as VoicemailDb, answers: {} as Record<string, unknown> };
export const now = () => new Date();
export const ago = (ms: number) => Date.now() - ms;
export function moveTo(d: Date): void {
  vi.setSystemTime(d);
  // The stand-in that sends writes its own time, from the real clock.
  process.env.CC_TEST_OFFSET_MS = String(d.getTime() - (performance.timeOrigin + performance.now()));
}
export const later = (ms: number) => moveTo(new Date(Date.now() + ms));

const FEATURES = ["needs_you", "texts", "send_replies", "ez_connector", "text_email_sweep", "text_approvals", "promises", "appointments", "leads", "prepare_it", "spam", "reply_learning"];
const bundle = (t: Target, scopes = scopesFor(t)) => ({ accessToken: "stub", refreshToken: "stub", expiry: "2099-01-01T00:00:00Z", scope: scopes.join(" "), account: "josh@work.example" });
export const connectGoogle = (t: Target, scopes?: string[]) => writeBundle(t, bundle(t, scopes), "test");
export const CALS = { work: "cal:josh_work", personal: "cal:josh_personal", hers: "cal:christine" };

export async function setUp(over: { firstDone?: boolean; google?: boolean } = {}): Promise<void> {
  vi.useFakeTimers({ toFake: ["Date"] });
  moveTo(START);
  process.env.CC_SECRET_KEY = TEST_SECRET_KEY;
  for (const k of ["CC_INSTALLED", "CC_STUB_GOOGLE", "CC_STUB_SWEEP", "CC_LIVE_FEEDS"]) delete process.env[k];
  useTempDb();
  useTempKanban();
  runMigrations(getDb());
  ensureLayout();
  const dir = (kit.dir = fs.mkdtempSync(path.join(os.tmpdir(), "cc15-")));
  process.env.CC_MESSAGES_DB = path.join(dir, "chat.db");
  process.env.CC_CALLS_DB = path.join(dir, "calls.db");
  process.env.CC_OSASCRIPT = path.join(REPO, "tests/fixtures/fake_osascript.py");
  process.env.CC_TEXT_WAIT_MS = "1500";
  process.env.CC_VOICEMAIL_DB = path.join(dir, "voicemail.db");
  process.env.CC_REPORT_WAIT_MS = "400";
  kit.m = new MessagesDb(process.env.CC_MESSAGES_DB);
  kit.v = new VoicemailDb(process.env.CC_VOICEMAIL_DB);
  const bin = path.join(dir, "claude");
  fs.writeFileSync(bin, `#!/bin/sh\nexec /usr/bin/python3 "${path.join(REPO, "tests/fixtures/fake_claude_sweep.py")}" "${dir}" "$@"\n`, { mode: 0o755 });
  process.env.CC_CLAUDE_BIN = bin;
  process.env.CC_LIVE_AI = "1";
  setAnswers({});
  resetStub();
  resetStubMail();
  resetMatchForTest();
  resetSendsForTest();
  resetCommandsForTest();
  for (const f of FEATURES) setSwitch(f, true);
  setMyNumber("561-555-0100");
  setAllowedAddress("summary", "josh@work.example");
  insertContact({ name: "Work Person", role: "other", phone: "561-555-0120", emails: ["sub@tile.example"] }, nowEastern());
  await finishSignIn(new URL(stubApprove(await startSignIn("http://127.0.0.1:3190/api/auth/ezbinder/callback", "josh"))).searchParams);
  if (over.google !== false) {
    connectGoogle({ kind: "gmail" });
    for (const slug of ["josh_work", "josh_personal", "christine"]) connectGoogle({ kind: "calendar", slug });
  }
  // Most tests are about the days after the first run.
  if (over.firstDone !== false) getDb().prepare("INSERT INTO app_settings (key, value) VALUES ('sweep_first_done_at', ?)").run(nowEastern(new Date(START.getTime() - 10 * DAY)));
}
export function tearDown(): void {
  kit.m.close();
  kit.v.close();
  vi.useRealTimers();
  vi.restoreAllMocks();
  for (const k of ["CC_LIVE_AI", "CC_CLAUDE_BIN", "CC_TEST_OFFSET_MS"]) delete process.env[k];
}

// ---- Claude's side ------------------------------------------------------------------------------------------

export function setAnswers(conversations: Record<string, Partial<Finding>>, rest: Record<string, unknown> = {}): void {
  fs.writeFileSync(path.join(kit.dir, "answers.json"), JSON.stringify({ conversations, ...rest }));
}
type Prompt = { conversations: { who: string; messages: { from: string; text: string; new?: boolean }[] }[]; [k: string]: unknown };
export const prompts = (): Prompt[] =>
  fs
    .readdirSync(kit.dir)
    .filter((f) => f.startsWith("prompt-"))
    .sort((a, b) => Number(a.slice(7, -5)) - Number(b.slice(7, -5)))
    .map((f) => JSON.parse(fs.readFileSync(path.join(kit.dir, f), "utf8")) as Prompt);

// ---- Messages in ----------------------------------------------------------------------------------------------

export const text = (who: string, words: string, over: object = {}) => kit.m.say(kit.m.chat(who), { text: words, at: ago(HOUR), ...over });
export const command = (words: string) => {
  later(MIN);
  return kit.m.say(kit.m.chat(ME), { mine: true, text: words, at: Date.now() });
};
let mails = 0;
export function mail(over: Partial<StubMessage> & { body: string }): StubMessage {
  const id = `mail${++mails}`;
  const m: StubMessage = { id, threadId: `t-${id}`, at: ago(HOUR), from: "Work Person <sub@tile.example>", to: "josh@work.example", subject: "Sample subject", ...over };
  stubMail().messages.push(m);
  return m;
}
export function event(cal: string, summary: string, start: string, end: string, over: Partial<StubEvent> = {}): void {
  const s = stubMail();
  (s.events[cal] ??= []).push({ id: `e${Math.random()}`, summary, start: { dateTime: `${start}:00-05:00` }, end: { dateTime: `${end}:00-05:00` }, ...over });
}

// ---- Running and looking -----------------------------------------------------------------------------------------

export async function sweep(): Promise<string> {
  await textsTick(now()); // who is who
  return sweepStep(now(), "sweep");
}
export async function readCommands(): Promise<void> {
  await followTexts(now());
  await commandsTick(now());
}
export const sent = () => {
  const f = path.join(kit.dir, "calls.jsonl");
  return fs.existsSync(f) ? fs.readFileSync(f, "utf8").trim().split("\n").map((l) => (JSON.parse(l) as { args: string[] }).args) : [];
};
export const toSelf = () => sent().filter((a) => a[1] === ME).map((a) => a[2]);
export const toOthers = () => sent().filter((a) => a[1] !== ME).map((a) => a.slice(1));
export const needs = () => listNeedsYou("josh", now(), "josh");
export const workEvents = () => stubMail().events[CALS.work] ?? [];
export const count = (table: string) => (getDb().prepare(`SELECT count(*) AS n FROM ${table}`).get() as { n: number }).n;
export const rawMail = (raw: string) => {
  const [head, body] = raw.split("\r\n\r\n");
  return { head, body: Buffer.from(body.replace(/\r\n/g, ""), "base64").toString("utf8") };
};

export const asks = (words: string, over: Partial<Finding> = {}): Partial<Finding> => ({ asks: words, needs_reply: true, reply_kind: "answer", draft: "Yes, that works", ...over });
export const time = (over: Partial<Finding["times"][number]> = {}): Finding["times"][number] => ({
  what: "Site visit", kind: "meeting", date: "2026-12-04", start: "14:00", end: null, place: null, agreed: "both", ...over,
});
