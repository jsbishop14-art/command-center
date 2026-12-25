import { getDb } from "@/lib/db";
import { featureOn, switchOn } from "@/lib/assistant/features";
import { SettingError } from "@/lib/assistant/settings";
import { isBoard, type Board } from "@/lib/boards";
import { dayLabel } from "@/lib/day/settings";
import { addDays } from "@/lib/ezbinder/dates";
import { nowEastern, todayEastern } from "@/lib/kanban/time";
import { AREAS, type Area } from "@/lib/kanban/types";
import { linkTo } from "@/lib/links";
import { addNeedsYou, closeOwnItem, getNeedsItem, removeNeedsYou, type NeedsAction } from "@/lib/needs/store";
import { closeHand, openHand } from "./hand-log";
import { noNumbers } from "./numbers";
import { firstDue, isDate, isRepeat, nextDue, repeatLabel, shortest, type Repeat } from "./repeat";

// Repeating reminders (CC18 spec section 1). When one is due, or its lead time before that, it becomes one
// Needs you item on its board. However that item is closed (Done or Skip on Home, on the touch screen's
// board, or here) the reminder moves to its next date, once.

export const REMINDER = "reminder";
export const WHO = ["josh", "christine", "either"] as const;
export type Who = (typeof WHO)[number];
export const WHO_LABEL: Record<Who, string> = { josh: "Josh", christine: "Christine", either: "Either of you" };

export type Reminder = {
  id: number; title: string; area: Area; board: Board; who: Who; repeat: Repeat; anchor: string; due: string; lead: number;
  notes: string; link: string; cents: number | null; lastDone: string | null; needsId: number | null; madeBy: string;
};
export type ReminderInput = Pick<Reminder, "title" | "area" | "board" | "who" | "repeat" | "due" | "lead" | "notes" | "link" | "cents">;
type Row = { id: number; title: string; area: Area; board: Board; who: Who; repeats: string; anchor: string; due: string; lead: number; notes: string; link: string; cents: number | null; last_done: string | null; needs_id: number | null; made_by: string };

const toReminder = (r: Row): Reminder => ({
  id: r.id, title: r.title, area: r.area, board: r.board, who: r.who, repeat: JSON.parse(r.repeats) as Repeat, anchor: r.anchor, due: r.due, lead: r.lead,
  notes: r.notes, link: r.link, cents: r.cents, lastDone: r.last_done, needsId: r.needs_id, madeBy: r.made_by,
});

export const listReminders = (): Reminder[] => (getDb().prepare("SELECT * FROM reminders WHERE removed_at IS NULL ORDER BY due, title COLLATE NOCASE").all() as Row[]).map(toReminder);
export function getReminder(id: number): Reminder | null {
  const r = getDb().prepare("SELECT * FROM reminders WHERE id = ? AND removed_at IS NULL").get(id) as Row | undefined;
  return r ? toReminder(r) : null;
}
function must(id: number): Reminder {
  const r = getReminder(id);
  if (!r) throw new SettingError("That reminder is no longer here.");
  return r;
}

export const money = (cents: number): string => (cents / 100).toLocaleString("en-US", { style: "currency", currency: "USD" });

// A web page he typed himself. Only https, and nothing signed in through the address.
function cleanLink(raw: string): string {
  if (!raw.trim()) return "";
  let u: URL;
  try {
    u = new URL(raw.trim());
  } catch {
    throw new SettingError("The link must be a web address that starts with https://");
  }
  if (u.protocol !== "https:" || u.username || u.password) throw new SettingError("The link must be a web address that starts with https://");
  return u.href.slice(0, 500);
}

function check(i: ReminderInput): ReminderInput {
  const title = i.title.trim().slice(0, 120);
  const notes = i.notes.trim().slice(0, 1000);
  if (!title) throw new SettingError("Give the reminder a title.");
  if (!AREAS.includes(i.area) || !isBoard(i.board) || !WHO.includes(i.who)) throw new SettingError("Choose the area, the board and who does it.");
  if (!isRepeat(i.repeat)) throw new SettingError("Choose how often it repeats, from 1 to 999.");
  if (!isDate(i.due)) throw new SettingError("Pick the next date.");
  if (!Number.isInteger(i.lead) || i.lead < 0 || i.lead > 365) throw new SettingError("Days ahead is a number from 0 to 365.");
  if (i.lead >= shortest(i.repeat)) throw new SettingError(`Days ahead must be less than the time between two of them (${shortest(i.repeat)} days).`);
  if (i.cents !== null && (!Number.isInteger(i.cents) || i.cents < 0 || i.cents > 100_000_000)) throw new SettingError("The amount must be a number, such as 120 or 120.50.");
  const link = cleanLink(i.link);
  noNumbers(title, notes);
  return { ...i, title, notes, link };
}

export function saveReminder(id: number | null, input: ReminderInput, by: string, now: Date = new Date()): Reminder {
  const i = check(input);
  const old = id === null ? null : must(id);
  const repeats = JSON.stringify(i.repeat);
  // The count starts again only when he changes the date or the repeat. Otherwise a bill on the 31st that
  // now stands at February 28 would stay on the 28th after a new title.
  const same = old && old.due === i.due && JSON.stringify(old.repeat) === repeats;
  const anchor = same ? old.anchor : i.due;
  const due = same ? old.due : firstDue(i.repeat, i.due);
  const v = { title: i.title, area: i.area, board: i.board, who: i.who, repeats, anchor, due, lead: i.lead, notes: i.notes, link: i.link, cents: i.cents };
  return getDb().transaction(() => {
    if (old) {
      if (old.needsId) removeNeedsYou(REMINDER, `${old.id}:${old.due}`); // shown again below as it now reads
      getDb().prepare("UPDATE reminders SET title=@title, area=@area, board=@board, who=@who, repeats=@repeats, anchor=@anchor, due=@due, lead=@lead, notes=@notes, link=@link, cents=@cents, needs_id=NULL WHERE id=@id").run({ ...v, id: old.id });
    } else {
      id = Number(getDb().prepare("INSERT INTO reminders (title, area, board, who, repeats, anchor, due, lead, notes, link, cents, made_by, at) VALUES (@title, @area, @board, @who, @repeats, @anchor, @due, @lead, @notes, @link, @cents, @by, @at)").run({ ...v, by, at: nowEastern(now) }).lastInsertRowid);
    }
    showDue(now);
    return must(id!);
  })();
}

export function removeReminder(id: number, now: Date = new Date()): void {
  const r = must(id);
  getDb().transaction(() => {
    if (r.needsId) removeNeedsYou(REMINDER, `${r.id}:${r.due}`);
    closeHand("reminder", r.id, "back", now);
    getDb().prepare("UPDATE reminders SET removed_at = ?, needs_id = NULL WHERE id = ?").run(nowEastern(now), id);
  })();
}

// Given to the other person, or taken back: it moves to the other board and the other name.
export function assignReminder(id: number, who: Who, board: Board, now: Date = new Date()): void {
  const r = must(id);
  saveReminder(id, { ...r, who, board }, r.madeBy, now);
}

function advance(r: Reminder, what: "done" | "skipped", by: string, at: string, now: Date): void {
  const day = at.slice(0, 10);
  const due = nextDue(r.repeat, r.anchor, r.due, day);
  getDb().prepare("INSERT INTO reminder_log (reminder_id, due, what, by, at) VALUES (?, ?, ?, ?, ?)").run(r.id, r.due, what, by, at);
  getDb().prepare("UPDATE reminders SET due = ?, needs_id = NULL, last_done = ? WHERE id = ?").run(due, what === "done" ? day : r.lastDone, r.id);
  closeHand("reminder", r.id, what, now);
}

// Done or Skip pressed on the Reminders page, whether or not its item is showing yet.
export function closeReminder(id: number, what: "done" | "skipped", by: string, now: Date = new Date()): Reminder {
  getDb().transaction(() => {
    settleReminders(now);
    const r = must(id);
    if (r.needsId) closeOwnItem(r.needsId, what === "done" ? "finished" : "skipped", by, nowEastern(now));
    advance(r, what, by, nowEastern(now), now);
    showDue(now);
  })();
  return must(id);
}

// Items closed on the Needs you list. Runs right after a press there and with the timer.
export function settleReminders(now: Date = new Date()): void {
  for (const r of listReminders()) {
    if (!r.needsId) continue;
    const item = getNeedsItem(r.needsId);
    if (!item || item.status === "open") continue;
    getDb().transaction(() => advance(r, item.status === "finished" ? "done" : "skipped", item.closedBy ?? "app", item.closedAt ?? nowEastern(now), now))();
  }
}

export const describe = (r: Reminder): string =>
  [`Due ${dayLabel(r.due)}`, repeatLabel(r.repeat), ...(r.cents ? [money(r.cents)] : []), `Who: ${WHO_LABEL[r.who]}${givenBy(r.id)}`].join(". ") + "." + (r.notes ? ` ${r.notes}` : "");
const givenBy = (id: number): string => {
  const h = openHand("reminder", id);
  return h ? `, given by ${h.giver === "josh" ? "Josh" : "Christine"}` : "";
};

function showDue(now: Date): void {
  if (!featureOn("reminders") || !switchOn("needs_you")) return;
  const today = todayEastern(now);
  for (const r of listReminders()) {
    if (r.needsId || today < addDays(r.due, -r.lead)) continue;
    const page: NeedsAction = { kind: "link", label: "Open reminders", href: "/reminders" };
    const { item } = addNeedsYou({
      source: REMINDER, sourceLabel: "Reminder", ref: `${r.id}:${r.due}`, title: r.title, detail: describe(r), board: r.board,
      actions: [...(r.link ? [linkTo({ to: "reminder", id: r.id })] : []), page], at: nowEastern(now),
    });
    getDb().prepare("UPDATE reminders SET needs_id = ? WHERE id = ?").run(item.id, r.id);
  }
}

export function remindersTick(now: Date = new Date()): void {
  if (!featureOn("reminders")) return;
  settleReminders(now);
  showDue(now);
}

// Starters to pick from. Each only fills in the form; nothing is added until he saves it.
export type Template = { key: string; group: string; title: string; area: Area; who: Who; repeat: Repeat; lead: number; notes: string };
const every = (n: number, unit: "day" | "week" | "month" | "year"): Repeat => ({ kind: "every", n, unit });
export const TEMPLATES: Template[] = [
  { key: "bill", group: "Bills and renewals", title: "Pay a monthly bill", area: "personal", who: "either", repeat: every(1, "month"), lead: 5, notes: "" },
  { key: "month-end", group: "Bills and renewals", title: "Month end paperwork", area: "business", who: "josh", repeat: { kind: "last_day" }, lead: 3, notes: "" },
  { key: "license", group: "Bills and renewals", title: "Renew contractor license", area: "business", who: "josh", repeat: every(2, "year"), lead: 60, notes: "" },
  { key: "liability", group: "Bills and renewals", title: "Renew liability insurance", area: "business", who: "josh", repeat: every(1, "year"), lead: 45, notes: "" },
  { key: "registration", group: "Bills and renewals", title: "Renew vehicle registration", area: "personal", who: "either", repeat: every(1, "year"), lead: 30, notes: "" },
  { key: "birthday", group: "Birthdays and gifts", title: "Birthday: name", area: "family", who: "either", repeat: every(1, "year"), lead: 14, notes: "Gift ideas:" },
  { key: "anniversary", group: "Birthdays and gifts", title: "Anniversary", area: "family", who: "either", repeat: every(1, "year"), lead: 14, notes: "" },
  { key: "ac-filter", group: "Home and vehicles", title: "Change the AC filter", area: "personal", who: "josh", repeat: { kind: "after", n: 2, unit: "month" }, lead: 0, notes: "Filter size:" },
  { key: "smoke", group: "Home and vehicles", title: "Test the smoke alarms", area: "personal", who: "josh", repeat: every(6, "month"), lead: 0, notes: "" },
  { key: "oil", group: "Home and vehicles", title: "Truck oil change", area: "personal", who: "josh", repeat: { kind: "after", n: 5, unit: "month" }, lead: 7, notes: "" },
  { key: "trash", group: "Home and vehicles", title: "Trash to the curb", area: "personal", who: "either", repeat: { kind: "weekday", day: 1 }, lead: 0, notes: "" },
  { key: "dentist", group: "Appointments", title: "Book the dentist", area: "family", who: "either", repeat: { kind: "after", n: 6, unit: "month" }, lead: 14, notes: "" },
  { key: "physical", group: "Appointments", title: "Book a yearly physical", area: "family", who: "either", repeat: { kind: "after", n: 1, unit: "year" }, lead: 30, notes: "" },
  { key: "vet", group: "Appointments", title: "Vet visit", area: "family", who: "either", repeat: every(1, "year"), lead: 14, notes: "" },
];
