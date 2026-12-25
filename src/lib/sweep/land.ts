import { createHash } from "node:crypto";
import { getDb } from "@/lib/db";
import { getSetting, setSetting } from "@/lib/kanban/state";
import { easternWallToDate, nowEastern, todayEastern } from "@/lib/kanban/time";
import { ActionError, addCard, moveCard } from "@/lib/kanban/actions-layer";
import { getAlertHours, SettingError } from "@/lib/assistant/settings";
import { ConnectorError, readTool, writeTool } from "@/lib/ezconnector/client";
import { SignInError } from "@/lib/ezconnector/oauth";
import { GoogleError } from "@/lib/mail/api";
import { addEvent, clashes, eventsBetween, mayWriteCalendar, openTimes, removeEvent, type CalEvent } from "@/lib/mail/calendar";
import { addNeedsYou, finishNeedsYou, settleNeedsYou, skipNeedsYou, snoozeNeedsYou, updateNeedsYou, type NeedsAction } from "@/lib/needs/store";
import { showKey } from "@/lib/texts/keys";
import { addPayment, paymentButtons, stillNeeds } from "@/lib/money/payments";
import { addChange, giveNumber, listChanges, settleThread, updateItem, type SweepItem } from "./items";
import { SWEEP_SOURCE } from "./kinds";
import { clock, timeLabel } from "./plan";
import { autoSpamOn, confirmSpam, markLikely, ON_IPHONE } from "./spam";

// Carries out one item (CC15 spec section 1, the table). Each does one thing, has Revert where it changed
// something, and says on the item when it could not be done. Nothing here sends a text or an email.

const TITLE: Record<SweepItem["kind"], string> = {
  question: "Needs a reply", waiting: "Time offered", lead: "New lead", unsure: "Not sure", cancel: "Cancelled",
  extra: "Extra work or bid", agreed: "Calendar", delivery: "Delivery", promise: "Promise", spam: "Likely spam", payment: "Payment",
};

const openText = (i: SweepItem): NeedsAction[] => (i.channel === "text" && i.kind !== "spam" ? [{ kind: "link", label: "Open the text", href: `/texts?t=${encodeURIComponent(i.thread)}` }] : []);

function buttons(i: SweepItem, draft: string | null, changed: boolean): NeedsAction[] {
  if (i.kind === "payment") return [...paymentButtons(), ...openText(i)];
  if (i.kind === "spam") return [{ kind: "run", label: "It is spam", run: "sweep-spam" }, { kind: "run", label: "Not spam", run: "sweep-not-spam" }];
  return [
    ...(draft && i.kind !== "extra" ? [{ kind: "run", label: "Send reply", run: "sweep-send" } as const] : []),
    ...(i.channel === "email" && ["question", "waiting", "lead", "unsure"].includes(i.kind) ? [{ kind: "run", label: "Draft reply", run: "sweep-draft" } as const] : []),
    ...(i.kind === "extra" ? [{ kind: "run", label: "Prepare it", run: "sweep-prepare" } as const] : []),
    ...(changed ? [{ kind: "run", label: "Revert", run: "sweep-revert" } as const] : []),
    ...openText(i),
  ];
}

// Puts the item on Needs you, for Josh only: it is made from his messages. `numbered` = he can answer it
// from the summary.
function ask(i: SweepItem, now: Date, over: { title?: string; detail?: string; draft?: string | null; changed?: boolean; numbered?: boolean } = {}): number {
  const draft = over.draft === undefined ? i.draft : over.draft;
  return getDb().transaction(() => {
    const { item } = addNeedsYou({
      source: SWEEP_SOURCE,
      sourceLabel: TITLE[i.kind],
      ref: String(i.id),
      title: over.title ?? i.title,
      detail: [over.detail, i.detail].filter(Boolean).join(". "),
      job: i.job,
      onlyJosh: true,
      locked: i.kind === "payment", // Skip it also lets go of what EZ Binder has prepared
      messageText: i.data.quote || null,
      draft: draft ?? null,
      actions: buttons(i, draft ?? null, over.changed ?? false),
      at: nowEastern(now),
    });
    updateItem(i.id, { state: "landed", needsId: item.id, draft: draft ?? null });
    if (over.numbered !== false) giveNumber(i.id, now);
    return item.id;
  })();
}

const done = (i: SweepItem, outcome: string) => updateItem(i.id, { state: "landed", outcome });

const plainError = (e: unknown): string => {
  if (e instanceof GoogleError || e instanceof ConnectorError || e instanceof SignInError || e instanceof SettingError) return e.message;
  throw e;
};

export async function land(i: SweepItem, now: Date): Promise<void> {
  if (i.state !== "review") return;
  switch (i.kind) {
    case "promise":
      return promise(i, now);
    case "agreed":
    case "delivery":
      return agreed(i, now);
    case "lead":
      return lead(i, now);
    case "spam":
      return spam(i, now);
    case "cancel": {
      const at = i.data.start ? timeLabel(i.data.date!, i.data.start) : timeLabel(i.data.date!);
      ask(i, now, { detail: `Take it off your calendar yourself if it is there (${at})` });
      return;
    }
    case "question":
    case "waiting":
    case "unsure":
      settleThread(i.thread, i.id, now);
      ask(i, now);
      return;
    case "extra":
      ask(i, now, { draft: null });
      return;
    case "payment":
      ask(i, now, { draft: null, detail: stillNeeds(addPayment(i)) || "Press Prepare it to see what EZ Binder will record. Nothing is recorded yet" });
  }
}

// ---- Promises --------------------------------------------------------------------------------------------

function promise(i: SweepItem, now: Date): void {
  const date = i.data.date!;
  const until = easternWallToDate(`${date}T${getAlertHours().start}`);
  const due = until.getTime() <= now.getTime();
  const id = ask(i, now, { detail: `Reminder for ${timeLabel(date)}`, draft: null, changed: true, numbered: due });
  if (!due) snoozeNeedsYou(id, until, now);
  addChange(i.id, "reminder", String(id), `Reminder ${timeLabel(date)}: ${i.data.what}`, "", now);
  if (!due) updateItem(i.id, { outcome: `Reminder ${timeLabel(date)}: ${i.title}` });
}

// ---- Times both sides agreed ---------------------------------------------------------------------------------

export const eventId = (i: SweepItem) => `cc${createHash("sha256").update(i.ref).digest("hex").slice(0, 40)}`;
const span = (e: CalEvent) => `${e.title} (${e.calendar}, ${e.allDay ? "all day" : clock(nowEastern(new Date(e.start)).slice(11, 16))})`;

function related(e: CalEvent, i: SweepItem): boolean {
  const own = new Set(`${i.data.what} ${i.data.known ? i.data.name : ""} ${i.job ?? ""}`.toLowerCase().match(/[a-z]{4,}/g) ?? []);
  const generic = new Set(["meeting", "visit", "call", "delivery", "walkthrough", "with", "site", "appointment", "phone"]);
  return (e.title.toLowerCase().match(/[a-z]{4,}/g) ?? []).some((w) => own.has(w) && !generic.has(w));
}

async function agreed(i: SweepItem, now: Date): Promise<void> {
  const { date, start, end, place } = i.data as Required<typeof i.data>;
  const from = easternWallToDate(`${date}T${start}`).getTime();
  const to = easternWallToDate(`${date}T${end}`).getTime();
  const when = `${timeLabel(date, start)} to ${clock(end)}`;
  let overlap: CalEvent[];
  try {
    if (!mayWriteCalendar()) throw new GoogleError("Command Center cannot add to the Josh work calendar yet. Connect it again in Settings.");
    overlap = clashes(await eventsBetween(date, date), from, to);
  } catch (e) {
    ask(i, now, { title: `Agreed, not on your calendar: ${i.title}`, detail: plainError(e) });
    return;
  }
  // The same meeting with other people on it belongs to all of them. It is never changed.
  const shared = overlap.find((e) => e.guests > 0 && (e.start === from || related(e, i)));
  if (shared) {
    ask(i, now, { title: `Check your calendar: ${i.title}`, detail: `${span(shared)} has other guests, so nothing was changed` });
    return;
  }
  const id = eventId(i);
  const same = overlap.find((e) => e.id !== id && e.start === from && related(e, i));
  if (same && i.kind === "agreed") return done(i, `Already on your calendar: ${span(same)}`);
  // An earlier time from this same conversation that is still on the calendar.
  const earlier = listChanges("kind = 'calendar' AND reverted_at IS NULL AND item_id IN (SELECT id FROM sweep_items WHERE thread = ? AND id != ? AND json_extract(data, '$.date') >= ?)", i.thread, i.id, todayEastern(now));
  if (!same) {
    try {
      await addEvent({ id, title: i.job && !i.title.includes(i.job) ? `${i.data.what} · ${i.data.name} · ${i.job}` : `${i.data.what} · ${i.data.name}`, start: `${date}T${start}`, end: `${date}T${end}`, place: place ?? null });
    } catch (e) {
      ask(i, now, { title: `Agreed, not on your calendar: ${i.title}`, detail: plainError(e) });
      return;
    }
    addChange(i.id, "calendar", id, `${i.data.what} with ${i.data.name}, ${when}`, i.job ?? "", now);
  }
  const conflicts = overlap.filter((e) => e.id !== id && e !== same);
  const flags = [
    conflicts.length ? `Conflicts with ${conflicts.map(span).join(" and ")}` : "",
    earlier.length ? `Your calendar also still has ${earlier.map((c) => c.label).join(" and ")} from this conversation` : "",
  ].filter(Boolean);
  if (i.kind === "delivery") return delivery(i, now, when, flags);
  if (flags.length) ask(i, now, { title: `On your calendar, please check: ${i.title}`, detail: flags.join(". "), changed: true });
  else done(i, `On your calendar: ${i.data.what} with ${i.data.name}, ${when}`);
}

// ---- Deliveries ------------------------------------------------------------------------------------------

const PERSON_KEY = "sweep_delivery_person";
export const deliveryPerson = (): string => getSetting(PERSON_KEY) ?? "";
export function setDeliveryPerson(raw: string): string {
  const v = raw.trim().replace(/\s+/g, " ");
  if (v.length > 100) throw new SettingError("Enter one name.");
  setSetting(PERSON_KEY, v);
  return v;
}

type Loose = Record<string, unknown>;
const str = (v: unknown) => (typeof v === "string" ? v : "");
// The person's id on the job's team, by name. The contract says the answer holds member ids.
async function memberId(projectId: string, name: string): Promise<string | null> {
  const answer = await readTool<unknown>("get_project_team", { project_id: projectId });
  const list = Array.isArray(answer) ? answer : (Object.values((answer ?? {}) as Loose).find(Array.isArray) as unknown[] | undefined);
  const hits = ((list ?? []) as Loose[]).filter((m) => {
    const said = str(m.name) || str(m.full_name) || str(m.display_name) || [str(m.first_name), str(m.last_name)].filter(Boolean).join(" ");
    return said.trim().toLowerCase() === name.toLowerCase();
  });
  return hits.length === 1 ? str(hits[0].member_id) || str(hits[0].user_id) || str(hits[0].id) || null : null;
}

async function delivery(i: SweepItem, now: Date, when: string, flags: string[]): Promise<void> {
  const detail = (s: string) => [s, ...flags].filter(Boolean).join(". ");
  const not = `Delivery to add in EZ Binder: ${i.title}`;
  const person = deliveryPerson();
  if (!i.data.projectId) return void ask(i, now, { title: not, detail: detail("No job matched, so only your calendar has it"), changed: true });
  if (!person) return void ask(i, now, { title: not, detail: detail("Choose the delivery person in Settings first. Only your calendar has it"), changed: true });
  let member: string | null;
  try {
    member = await memberId(i.data.projectId, person);
  } catch (e) {
    return void ask(i, now, { title: not, detail: detail(`${plainError(e)} Only your calendar has it`), changed: true });
  }
  if (!member) return void ask(i, now, { title: not, detail: detail(`${person} is not on this job's team in EZ Binder. Only your calendar has it`), changed: true });
  // The item comes first: if anything stops half way it is there, saying to look in EZ Binder.
  const id = ask(i, now, { title: `Check EZ Binder: ${i.title}`, detail: detail("The appointment was being added when Command Center stopped"), changed: true, numbered: false });
  try {
    await writeTool(
      "create_appointment",
      { title: i.data.what, day: i.data.date, start_time: i.data.start, end_time: i.data.end, project_id: i.data.projectId, member_ids: [member], ...(i.data.place ? { location: i.data.place } : {}), internal_notes: `Added by Command Center from ${i.data.name}` },
      { kind: "confirmed-delivery", itemId: id },
    );
  } catch (e) {
    updateNeedsYou(id, { detail: detail(`${plainError(e)} Look in EZ Binder before adding it. Your calendar has it`) });
    giveNumber(i.id, now);
    return;
  }
  const undo = `To undo it in EZ Binder, open ${i.job}, find the appointment on ${when} and delete it`;
  updateNeedsYou(id, { detail: detail(`Added to your calendar and to ${i.job} in EZ Binder for ${person}. ${undo}`) });
  if (flags.length) giveNumber(i.id, now);
  else {
    finishNeedsYou(id, "app", nowEastern(now));
    updateItem(i.id, { outcome: `Delivery on your calendar and in EZ Binder: ${i.data.what}, ${when}, ${i.job}` });
  }
  getDb().prepare("UPDATE sweep_changes SET note = ? WHERE item_id = ? AND kind = 'calendar'").run(undo, i.id);
}

// ---- Leads ----------------------------------------------------------------------------------------------

export const timesInWords = (list: string[]) => {
  const said = list.map((t) => `${timeLabel(t.slice(0, 10), t.slice(11, 16)).replace(",", "").replace(",", " at")}`);
  return said.length < 2 ? said.join("") : `${said.slice(0, -1).join(", ")} or ${said[said.length - 1]}`;
};

async function lead(i: SweepItem, now: Date): Promise<void> {
  let times: string[] = [];
  let note = "";
  try {
    times = await openTimes(todayEastern(now));
    if (times.length === 0) note = "No open times: connect the Josh work calendar in Settings";
  } catch (e) {
    note = `Open times could not be read. ${plainError(e)}`;
  }
  const offer = times.length ? `I could come take a look ${timesInWords(times)}. Do any of those work for you?` : "";
  const draft = i.draft ? [i.draft, offer].filter(Boolean).join(" ") : null;
  // The board is Christine's to see too, so the card says who and where from, never what the text said.
  let card = "";
  try {
    const c = addCard(
      "claude",
      { title: `Lead: ${i.data.known || i.channel === "email" ? i.data.name : showKey(i.data.key)}`, stage: "next", boards: ["josh"], area: "business", source: i.channel === "email" ? "email" : "sms", source_ref: `sweep:${i.channel}:${i.thread}`, notes: "Found by the sweep. Josh's Needs you list has the message and a first reply." },
      { at: nowEastern(now), run: `sweep-${i.id}` },
    );
    card = c.id;
  } catch (e) {
    if (!(e instanceof ActionError)) throw e;
    if (e.code !== "duplicate") note = [note, "The card could not be made"].filter(Boolean).join(". ");
  }
  settleThread(i.thread, i.id, now);
  ask(i, now, { draft, detail: [times.length ? `Open times: ${times.map((t) => timeLabel(t.slice(0, 10), t.slice(11, 16))).join("; ")}` : "", card ? `Card ${card}` : "", note].filter(Boolean).join(". "), changed: !!card });
  if (card) addChange(i.id, "card", card, `Card ${card}: lead`, "", now);
}

// ---- Spam ------------------------------------------------------------------------------------------------

function spam(i: SweepItem, now: Date): void {
  if (!markLikely(i.data.key, now)) return done(i, "");
  if (autoSpamOn()) {
    confirmSpam(i.data.key, "app", now);
    return done(i, `Hidden as spam: ${i.data.name}`);
  }
  ask(i, now, { draft: null, detail: `Hidden from Texts and Missed calls. ${ON_IPHONE}` });
}

// ---- Revert ----------------------------------------------------------------------------------------------

export async function revertChange(id: number, by: string, now: Date = new Date()): Promise<string> {
  const c = listChanges("id = ?", id)[0];
  if (!c) throw new SettingError("That change was not found.");
  if (c.revertedAt) return "Already reverted.";
  let said = "Reverted.";
  if (c.kind === "calendar") {
    try {
      await removeEvent(c.target);
    } catch (e) {
      if (!(e instanceof GoogleError)) throw e;
      if (e.status !== 404 && e.status !== 410) throw new SettingError(e.message); // 404: he deleted it himself
    }
    said = c.note.startsWith("To undo") ? `Off your calendar. ${c.note}.` : "Off your calendar.";
  } else if (c.kind === "card") {
    try {
      moveCard("josh", c.target, "discarded", undefined, { at: nowEastern(now) });
    } catch (e) {
      if (!(e instanceof ActionError)) throw e;
      throw new SettingError("The card could not be moved. Look on the Kanban.");
    }
    said = `${c.target} is discarded.`;
  } else {
    skipNeedsYou(Number(c.target), by, nowEastern(now));
    said = "The reminder is gone.";
  }
  getDb().prepare("UPDATE sweep_changes SET reverted_at = ? WHERE id = ? AND reverted_at IS NULL").run(nowEastern(now), id);
  return said;
}

export async function revertItem(i: SweepItem, by: string, now: Date = new Date()): Promise<string> {
  const said: string[] = [];
  for (const c of listChanges("item_id = ? AND reverted_at IS NULL", i.id)) said.push(await revertChange(c.id, by, now));
  // A lead still needs its answer after the card is gone; the others are over.
  if (i.kind !== "lead" && i.needsId !== null) settleNeedsYou(SWEEP_SOURCE, String(i.id), nowEastern(now));
  return said.join(" ") || "Already reverted.";
}
