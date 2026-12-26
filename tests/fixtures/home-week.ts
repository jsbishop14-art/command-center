import fs from "node:fs";
import path from "node:path";
import { getDb } from "../../src/lib/db";
import { scopesFor, writeBundle, type Target } from "../../src/lib/feeds/google";
import { setSetting } from "../../src/lib/kanban/state";
import { easternWallToDate, nowEastern, todayEastern } from "../../src/lib/kanban/time";
import { addNeedsYou } from "../../src/lib/needs/store";
import { dayLabel } from "../../src/lib/day/settings";
import { CallsDb, MessagesDb } from "./messages-db";

// CC20's invented week for the browser tests: the jobs of docs/mockup/HomeNew. Written straight into the
// tests' own database and stand-in files, so it stands whatever the time and the day of the week. Every
// person, job and number is made up.

const E2E = (f: string) => path.resolve(".e2e", f);
const MESSAGES = E2E("messages");
const KANBAN = path.resolve(process.env.CC_KANBAN_DIR || ".e2e/kanban");
const KEEP = E2E("kanban-before-cc20");
export const today = todayEastern(new Date());
export const plus = (n: number) => new Date(Date.parse(`${today}T12:00:00Z`) + n * 86_400_000).toISOString().slice(0, 10);
const wall = (d: string, t: string) => nowEastern(easternWallToDate(`${d}T${t}`));
const ago = (minutes: number) => nowEastern(new Date(Date.now() - minutes * 60_000));

type Rows = Record<string, unknown>[];
let saved: { table: string; rows: Rows }[];
let messages: MessagesDb | undefined;
let calls: CallsDb | undefined;

export function useTestDb(): void {
  process.env.CC_DB_PATH = path.resolve(process.env.CC_DB_PATH || ".e2e/cc.db");
  process.env.CC_SECRET_KEY ||= "0000000000000000000000000000000000000000000000000000000000000000"; // as in playwright.config.ts
}
export const switches = (keys: string[], on: boolean) => keys.forEach((k) => setSetting(`assistant_on_${k}`, on ? "1" : "0"));
export const HOME_ON = ["needs_you", "token_meters", "texts", "missed_calls", "text_email_sweep", "text_approvals", "morning_brief", "permits", "receipts", "statement_audit", "reminders", "shared_lists", "hand_over", "packages", "trips"];

function add(table: string, row: Record<string, unknown>): void {
  const k = Object.keys(row);
  getDb().prepare(`INSERT OR REPLACE INTO "${table}" (${k.join(", ")}) VALUES (${k.map((c) => `@${c}`).join(", ")})`).run(row);
}

export function seedHomeWeek(): void {
  useTestDb();
  const names = getDb().prepare("SELECT name FROM sqlite_master WHERE type = 'table' AND name NOT LIKE 'sqlite_%'").all() as { name: string }[];
  saved = names.map((t) => ({ table: t.name, rows: getDb().prepare(`SELECT * FROM "${t.name}"`).all() as Rows }));
  fs.rmSync(KEEP, { recursive: true, force: true });
  fs.cpSync(KANBAN, KEEP, { recursive: true, preserveTimestamps: true });

  // The three calendars, through the Google stand-in: the app reads them itself every 10 minutes.
  for (const slug of ["josh_work", "josh_personal", "christine"]) {
    const t: Target = { kind: "calendar", slug };
    writeBundle(t, { accessToken: "stub", refreshToken: "stub", expiry: "2099-01-01T00:00:00Z", scope: scopesFor(t).join(" "), account: "x@home.example" }, "test");
  }
  const LABEL: Record<string, [string, string]> = { josh_work: ["Josh work", "josh"], josh_personal: ["Josh personal", "josh"], christine: ["Christine", "christine"] };
  const events: Record<string, unknown[]> = { "cal:josh_work": [], "cal:josh_personal": [], "cal:christine": [] };
  getDb().prepare("DELETE FROM day_events").run();
  const event = (calendar: string, id: string, title: string, d: number, from: string, to: string, place = "") => {
    const [start, end] = [wall(plus(d), from), wall(plus(d), to)];
    events[`cal:${calendar}`].push({ id, summary: title, start: { dateTime: start }, end: { dateTime: end }, location: place });
    add("day_events", { calendar, id, owner: LABEL[calendar][1], label: LABEL[calendar][0], title, place, start_at: start, end_at: end, all_day: 0, guests: 0 });
  };
  event("josh_work", "w1", "Hollis cabinet walk", 0, "09:00", "09:45");
  event("josh_work", "w2", "Marsh bath tile delivery", 0, "11:30", "12:00", "Side door, Sample Town");
  event("josh_work", "w3", "Oakley framing inspection", 0, "13:00", "14:00");
  event("christine", "c1", "Dentist", 0, "15:15", "16:00");
  event("josh_work", "w4", "Tanner windows walk", 1, "08:30", "09:30");
  event("josh_personal", "p1", "School concert", 1, "18:00", "19:30");
  event("christine", "c2", "School concert", 1, "18:00", "19:30");
  event("josh_work", "w5", "Tanner measure", 2, "10:00", "11:00");
  event("josh_personal", "p2", "Lunch with Sam", 3, "12:00", "13:00");
  event("christine", "c3", "Basketball", 4, "09:00", "10:00");
  event("josh_work", "w6", "Permit office call", 6, "14:00", "14:30");
  fs.writeFileSync(E2E("google.json"), JSON.stringify({ events }));
  setSetting("day_synced", nowEastern());

  getDb().prepare("DELETE FROM week_ez").run();
  const HOLLIS = ["job-hollis", "Hollis kitchen"], MARSH = ["job-marsh", "Marsh bath"], OAKLEY = ["job-oakley", "Oakley addition"], TANNER = ["job-tanner", "Tanner windows"];
  let n = 0;
  const ez = (kind: string, [job_id, job_name]: string[], title: string, d: number, who = "", start: string | null = null, end: string | null = null) =>
    add("week_ez", { id: `${kind}-${++n}`, kind, job_id, job_name, title, place: "", who, from_date: plus(d), to_date: plus(d), start_time: start, end_time: end });
  ez("task", HOLLIS, "Cabinets", 0);
  ez("crew", HOLLIS, "", 0, "Luis\nMarco");
  ez("task", MARSH, "Tile delivery", 0, "", "11:30", "12:00");
  ez("inspection", OAKLEY, "Framing inspection", 0, "", "13:05");
  ez("task", HOLLIS, "Counter template", 1);
  ez("crew", HOLLIS, "", 1, "Luis");
  ez("task", TANNER, "Order check", 2, "", "10:00");
  // Nobody is on the schedule for this one: the next weekday, since a weekend is never flagged.
  const weekday = [1, 2, 3].find((d) => ![0, 6].includes(new Date(`${plus(d)}T12:00:00Z`).getUTCDay()))!;
  ez("task", MARSH, "Tile", weekday);
  ez("task", OAKLEY, "Roof dry-in", 5);
  ez("crew", OAKLEY, "", 5, "Roofers");
  setSetting("week_ez_at", nowEastern());

  add("permits", { key: "marsh", client: "Marsh bath", address: "14 Sample Oak St", number: "", stage: "Issued", hold: "", waiting_on: "", next_action: "", due: null, expires: plus(9), link: "", at: nowEastern() });
  add("ezb_money", { id: 1, open_ar_cents: 4218000, received_week_cents: 1150000, open_invoice_count: 6, over_30_cents: 432000, as_of: today, fetched_at: nowEastern() });
  add("claude_plan_usage", { id: 1, pct: 35, resets_at: null, read_at: nowEastern() });

  // Needs you, in the order Home must put them: the pinned one, what is due, then the oldest.
  getDb().prepare("DELETE FROM needs_you").run();
  const text = addNeedsYou({ source: "urgent-text", sourceLabel: "Urgent text", ref: "p:5615550111#1", title: "Dana Hollis has waited 2 hours", job: "Hollis kitchen", messageText: "Can we still switch the backsplash to the green tile, or is it too late?", onlyJosh: true, at: ago(125), actions: [{ kind: "link", label: "Open the text", href: "/texts" }, { kind: "run", label: "No reply needed", run: "texts-no-reply" }] }).item;
  addNeedsYou({ source: "crew_check", sourceLabel: "Crew schedule", ref: plus(1), title: "Nobody is on the crew schedule for tomorrow", job: "Marsh bath", at: ago(60), actions: [{ kind: "link", label: "Open schedule", href: "/schedule" }] });
  addNeedsYou({ source: "receipt", sourceLabel: "Receipt", ref: "9001", title: "Confirm a receipt", detail: "$186.40, likely Oakley addition", at: ago(300), actions: [{ kind: "link", label: "Open receipts", href: "/receipts" }] });
  addNeedsYou({ source: "permits", sourceLabel: "Permits", ref: `marsh:expires:${plus(9)}`, title: `Permit Marsh bath expires ${dayLabel(plus(9))}`, at: ago(200), actions: [{ kind: "link", label: "Open Permits", href: "/permits" }] });
  addNeedsYou({ source: "reminder", sourceLabel: "Reminder", ref: `9001:${today}`, title: "Furnace filter is due", detail: "Repeating reminder", at: ago(400) });
  addNeedsYou({ source: "missing_logs", sourceLabel: "Daily logs", ref: "x", title: "No daily log for yesterday", job: "Oakley addition", at: ago(30) });

  // The last summary: one open item, one done.
  add("sweep_summaries", { id: 900, at: ago(120), counts: JSON.stringify({ need: 1, spam: 0, auto: 0, done: 1, review: 0 }), recap: 0, text_state: "off", email_state: "off" });
  const item = { state: "landed", channel: "text", thread: "p:5615550111", data: "{}", at: ago(120), summary_id: 900 };
  const swept = addNeedsYou({ source: "sweep", sourceLabel: "Question", ref: "text:900", title: "Tile supplier moved the delivery to 11:30", job: "Marsh bath", onlyJosh: true, at: ago(20), actions: [{ kind: "link", label: "Open schedule", href: "/schedule" }] }).item;
  add("sweep_items", { ...item, id: 900, ref: "text:900", kind: "question", title: swept.title, number: 1, needs_id: swept.id });
  add("sweep_items", { ...item, id: 901, ref: "text:901", kind: "appointment", title: "Framing inspection", outcome: "Added the framing inspection to your work calendar" });
  void text;

  // A missed call to give back, in the stand-in for this Mac's call history.
  fs.rmSync(MESSAGES, { recursive: true, force: true });
  messages = new MessagesDb(path.join(MESSAGES, "chat.db"));
  calls = new CallsDb(path.join(MESSAGES, "calls.db"));
  messages.say(messages.chat("+15615550111"), { text: "PRIVATEWORDS about the tile", at: Date.now() - 3 * 3_600_000 });
  calls.call("+15615550193", Date.now() - 3_600_000);
  add("texts_calls", { key: "p:5615550193", kind: "unknown", call_id: 1, at: ago(60), count: 1 });
  switches(HOME_ON, true);
}

export function restoreHomeWeek(): void {
  messages?.close();
  calls?.close();
  const db = getDb();
  db.pragma("foreign_keys = OFF");
  db.transaction(() => {
    for (const { table, rows } of saved) {
      db.prepare(`DELETE FROM "${table}"`).run();
      for (const r of rows) db.prepare(`INSERT INTO "${table}" (${Object.keys(r).map((k) => `"${k}"`).join(", ")}) VALUES (${Object.keys(r).map(() => "?").join(", ")})`).run(...Object.values(r));
    }
  })();
  db.pragma("foreign_keys = ON");
  fs.rmSync(KANBAN, { recursive: true, force: true, maxRetries: 20, retryDelay: 100 }); // the app may be writing a card
  fs.cpSync(KEEP, KANBAN, { recursive: true, preserveTimestamps: true });
  fs.rmSync(KEEP, { recursive: true, force: true });
  fs.rmSync(E2E("google.json"), { force: true });
}
