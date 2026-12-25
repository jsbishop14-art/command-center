import { createHash } from "node:crypto";
import { getDb } from "@/lib/db";
import { getSetting, setSetting } from "@/lib/kanban/state";
import { easternWallToDate, nowEastern, todayEastern } from "@/lib/kanban/time";
import { ActionError, addCard, moveCard } from "@/lib/kanban/actions-layer";
import { getAlertHours, SettingError } from "@/lib/assistant/settings";
import { changeAppointment, type Appointment } from "@/lib/ezconnector/appointments";
import { ConnectorError, readTool } from "@/lib/ezconnector/client";
import { SignInError } from "@/lib/ezconnector/oauth";
import { go, jobPlace, linkTo, type Place } from "@/lib/links";
import { GoogleError } from "@/lib/mail/api";
import { addEvent, clashes, eventsBetween, mayWriteCalendar, openTimes, removeEvent, type CalEvent } from "@/lib/mail/calendar";
import { addNeedsYou, finishNeedsYou, settleNeedsYou, skipNeedsYou, snoozeNeedsYou, updateNeedsYou, type NeedsAction } from "@/lib/needs/store";
import { showKey } from "@/lib/texts/keys";
import { addPayment, paymentButtons, stillNeeds } from "@/lib/money/payments";
import { addChange, findItems, getItem, giveNumber, listChanges, needsOf, settleThread, updateItem, type Change, type SweepItem } from "./items";
import { SWEEP_SOURCE } from "./kinds";
import { clock, timeLabel } from "./plan";
import { canReport, reportToApple } from "./report";
import { autoSpamOn, confirmSpam, markLikely, ON_IPHONE } from "./spam";

// Carries out one item (CC15 spec section 1, the table). Each does one thing, has Revert where it changed
// something, and says on the item when it could not be done. Nothing here sends a text or an email.

const TITLE: Record<SweepItem["kind"], string> = {
  question: "Needs a reply", waiting: "Time offered", lead: "New lead", unsure: "Not sure", cancel: "Cancelled",
  extra: "Extra work or bid", agreed: "Calendar", delivery: "Delivery", promise: "Promise", spam: "Likely spam", payment: "Payment",
};

// Where he reports it himself.
const spamPlace = (i: SweepItem): Place => (i.data.voicemail ? { to: "voicemail", id: i.data.voicemail } : { to: "text", id: i.thread });
const spamKind = (i: SweepItem) => (i.data.voicemail ? "voicemail" : "text");

const openIt = (i: SweepItem): NeedsAction[] =>
  i.kind === "spam" ? [] : i.data.voicemail ? [linkTo({ to: "voicemail", id: i.data.voicemail })] : i.channel === "email" ? [linkTo({ to: "mail", id: i.thread })] : [{ kind: "link", label: "Open the text", href: `/texts?t=${encodeURIComponent(i.thread)}` }];

function buttons(i: SweepItem, draft: string | null, changed: boolean, links: NeedsAction[]): NeedsAction[] {
  if (i.kind === "payment") return [...paymentButtons(), ...openIt(i)];
  if (i.kind === "spam") return [{ kind: "run", label: changed ? "Try the report again" : "It is spam", run: "sweep-spam" }, { kind: "run", label: "Not spam", run: "sweep-not-spam" }, ...links];
  return [
    ...(draft && i.kind !== "extra" ? [{ kind: "run", label: "Send reply", run: "sweep-send" } as const] : []),
    ...(i.channel === "email" && ["question", "waiting", "lead", "unsure"].includes(i.kind) ? [{ kind: "run", label: "Draft reply", run: "sweep-draft" } as const] : []),
    ...(i.kind === "extra" ? [{ kind: "run", label: "Prepare it", run: "sweep-prepare" } as const] : []),
    ...(changed ? [{ kind: "run", label: "Revert", run: "sweep-revert" } as const] : []),
    ...(i.kind === "extra" ? [linkTo(jobPlace(i.data.projectId))] : []),
    ...links,
    ...openIt(i),
  ];
}

// Puts the item on Needs you, for Josh only: it is made from his messages. `numbered` = he can answer it
// from the summary.
function ask(i: SweepItem, now: Date, over: { title?: string; detail?: string; draft?: string | null; changed?: boolean; numbered?: boolean; links?: NeedsAction[] } = {}): number {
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
      actions: buttons(i, draft ?? null, over.changed ?? false, over.links ?? []),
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
      const stands = standing(i, now);
      if (stands) takeOver(i, stands, now);
      ask(i, now, {
        detail: [`Take it off your calendar yourself if it is there (${at})`, stands ? `EZ Binder has the delivery on ${slotLabel(stands.slot)}, so delete it there` : ""].filter(Boolean).join(". "),
        links: [linkTo({ to: "calendar", id: i.data.date! }), ...(stands ? [linkTo({ to: "appointment", id: i.id })] : [])],
      });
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
  const when = slotLabel({ date, start, end });
  const day = linkTo({ to: "calendar", id: date });
  const stands = i.kind === "delivery" ? standing(i, now) : null;
  // The time that is already in EZ Binder, or already waiting for him: nothing new.
  if (stands?.holder.kind === "delivery" && sameTime(stands.holder.data as Slot, { date, start, end })) return done(i, "");
  // A moved delivery is his to change in EZ Binder whatever the calendar says.
  const stop = (title: string, why: string): void => {
    if (stands) deliveryMoved(i, now, when, [`Your calendar: ${why}`], stands, false);
    else ask(i, now, { title, detail: why, links: [day] });
  };
  let overlap: CalEvent[];
  try {
    if (!mayWriteCalendar()) throw new GoogleError("Command Center cannot add to the Josh work calendar yet. Connect it again in Settings.");
    overlap = clashes(await eventsBetween(date, date), from, to);
  } catch (e) {
    return stop(`Agreed, not on your calendar: ${i.title}`, plainError(e));
  }
  // The same meeting with other people on it belongs to all of them. It is never changed.
  const shared = overlap.find((e) => e.guests > 0 && (e.start === from || related(e, i)));
  if (shared) return stop(`Check your calendar: ${i.title}`, `${span(shared)} has other guests, so nothing was changed`);
  const id = eventId(i);
  const same = overlap.find((e) => e.id !== id && e.start === from && related(e, i));
  if (same && i.kind === "agreed") return done(i, `Already on your calendar: ${span(same)}`);
  // An earlier time from this same conversation that is still on the calendar.
  const earlier = listChanges("kind = 'calendar' AND reverted_at IS NULL AND item_id IN (SELECT id FROM sweep_items WHERE thread = ? AND id != ? AND json_extract(data, '$.date') >= ?)", i.thread, i.id, todayEastern(now));
  if (!same) {
    try {
      await addEvent({ id, title: i.job && !i.title.includes(i.job) ? `${i.data.what} · ${i.data.name} · ${i.job}` : `${i.data.what} · ${i.data.name}`, start: `${date}T${start}`, end: `${date}T${end}`, place: place ?? null });
    } catch (e) {
      return stop(`Agreed, not on your calendar: ${i.title}`, plainError(e));
    }
    addChange(i.id, "calendar", id, `${i.data.what} with ${i.data.name}, ${when}`, i.job ?? "", now);
  }
  const conflicts = overlap.filter((e) => e.id !== id && e !== same && !earlier.some((c) => c.target === e.id));
  const flags = [
    conflicts.length ? `Conflicts with ${conflicts.map(span).join(" and ")}` : "",
    earlier.length ? `Your calendar also still has ${earlier.map((c) => c.label).join(" and ")} from this conversation` : "",
  ].filter(Boolean);
  const old = getItem(earlier[0]?.itemId ?? 0)?.data.date;
  const days = flags.length ? [day, ...(old && old !== date ? [linkTo({ to: "calendar", id: old }, "Open the old day")] : [])] : [];
  if (stands) return deliveryMoved(i, now, when, flags, stands, !same, days);
  if (i.kind === "delivery") return delivery(i, now, when, flags, days);
  if (flags.length) ask(i, now, { title: `On your calendar, please check: ${i.title}`, detail: flags.join(". "), changed: true, links: days });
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

type Slot = { date: string; start: string; end: string };
const slotLabel = (s: Slot) => `${timeLabel(s.date, s.start)} to ${clock(s.end)}`;
const sameTime = (a: Slot, b: Slot) => a.date === b.date && a.start === b.start;
const slotOf = (d: SweepItem["data"]): Slot => ({ date: d.date!, start: d.start!, end: d.end! });

// What is being delivered, without the words every delivery has. "Vanity delivery" and "the vanities" match.
const PLAIN = new Set(["deliv", "drop", "dropo", "arriv", "order", "from", "with", "today", "being"]);
const things = (s: string) => (s.toLowerCase().match(/[a-z]{4,}/g) ?? []).map((w) => w.slice(0, 5)).filter((w) => !PLAIN.has(w));

type Standing = { holder: SweepItem; appointment: Appointment; slot: Slot };
// The appointment EZ Binder already has for this same delivery, and the time it has there as far as the app
// knows. In the same conversation it is the same delivery unless the words say another thing; in another
// conversation only when the job and the thing are both the same.
function standing(i: SweepItem, now: Date): Standing | null {
  const today = todayEastern(now);
  const mine = things(i.data.what ?? "");
  for (const x of findItems("id != ? AND state = 'landed' AND kind IN ('delivery', 'cancel') AND (thread = ? OR json_extract(data, '$.projectId') = ?)", i.id, i.thread, i.data.projectId ?? "").reverse()) {
    const d = x.data;
    if (d.gone || (x.kind === "delivery" && !d.start)) continue;
    const theirs = things(d.what ?? "");
    const shared = mine.some((w) => theirs.includes(w));
    if (x.thread === i.thread ? (x.kind === "delivery" && x.upto === i.upto) || !(shared || !mine.length || !theirs.length) || (!!i.data.projectId && !!d.projectId && d.projectId !== i.data.projectId) : !shared) continue;
    const n = needsOf(x);
    const his = n?.status === "finished" && n.closedBy === "josh";
    if (x.kind === "cancel" && (!d.appointment || his)) continue; // he deleted it
    // An item that said "add it" or "move it", and he marked it done: EZ Binder has what the item said.
    const slot = x.kind === "delivery" && his && (d.moved || !d.appointment) ? slotOf(d) : d.appointment;
    if (!slot || slot.date < today) continue;
    return { holder: x, appointment: d.appointment ?? { id: "", link: "", ...slot }, slot: { date: slot.date, start: slot.start, end: slot.end } };
  }
  return null;
}

// One item at a time speaks for an appointment. The one before it is over.
function takeOver(i: SweepItem, s: Standing, now: Date): void {
  updateItem(s.holder.id, { data: { ...s.holder.data, gone: true } });
  settleNeedsYou(SWEEP_SOURCE, String(s.holder.id), nowEastern(now));
  i.data = { ...i.data, projectId: i.data.projectId ?? s.holder.data.projectId, appointment: { ...s.appointment, ...s.slot } };
  updateItem(i.id, { data: i.data });
}

// The time changed (CC19 spec section 4): one item with the old and the new, and never a second appointment.
function deliveryMoved(i: SweepItem, now: Date, when: string, flags: string[], s: Standing, onCalendar: boolean, days: NeedsAction[] = []): void {
  takeOver(i, s, now);
  const link = linkTo({ to: "appointment", id: i.id });
  if (sameTime(s.slot, slotOf(i.data))) {
    const back = `Delivery is on ${when}, as EZ Binder has it: ${i.data.what}`;
    if (flags.length) ask(i, now, { title: `Check your calendar: ${i.title}`, detail: [back, ...flags].join(". "), changed: onCalendar, links: days });
    else done(i, back);
    return;
  }
  i.data = { ...i.data, moved: true };
  updateItem(i.id, { data: i.data });
  ask(i, now, {
    title: `Delivery moved, change it in EZ Binder: ${i.data.what} with ${i.data.name}`,
    detail: [`Was ${slotLabel(s.slot)}. Now ${when}`, s.appointment.unsure ? "EZ Binder never confirmed the first one, so look whether it is there" : "", "If this is a second delivery, add it there instead", ...flags].filter(Boolean).join(". "),
    changed: onCalendar,
    links: [link, ...days],
  });
}

async function delivery(i: SweepItem, now: Date, when: string, flags: string[], days: NeedsAction[]): Promise<void> {
  const detail = (s: string) => [s, ...flags].filter(Boolean).join(". ");
  const not = `Delivery to add in EZ Binder: ${i.title}`;
  const links = [linkTo(jobPlace(i.data.projectId)), ...days];
  // An earlier time in this conversation that never got into EZ Binder is not to be added any more.
  for (const x of findItems("id != ? AND thread = ? AND kind = 'delivery' AND state = 'landed'", i.id, i.thread)) {
    const [a, b] = [things(x.data.what ?? ""), things(i.data.what ?? "")];
    if (x.upto !== i.upto && !x.data.appointment && (!a.length || !b.length || a.some((w) => b.includes(w)))) settleNeedsYou(SWEEP_SOURCE, String(x.id), nowEastern(now));
  }
  const person = deliveryPerson();
  if (!i.data.projectId) return void ask(i, now, { title: not, detail: detail("No job matched, so only your calendar has it"), changed: true, links });
  if (!person) return void ask(i, now, { title: not, detail: detail("Choose the delivery person in Settings first. Only your calendar has it"), changed: true, links });
  let member: string | null;
  try {
    member = await memberId(i.data.projectId, person);
  } catch (e) {
    return void ask(i, now, { title: not, detail: detail(`${plainError(e)} Only your calendar has it`), changed: true, links });
  }
  if (!member) return void ask(i, now, { title: not, detail: detail(`${person} is not on this job's team in EZ Binder. Only your calendar has it`), changed: true, links });
  // The item comes first: if anything stops half way it is there, saying to look in EZ Binder.
  const slot = slotOf(i.data);
  const keep = (appointment: Appointment | null) => updateItem(i.id, { data: (i.data = { ...i.data, appointment }) });
  keep({ id: "", link: "", ...slot, unsure: true });
  const id = ask(i, now, { title: `Check EZ Binder: ${i.title}`, detail: detail("The appointment was being added when Command Center stopped"), changed: true, numbered: false, links: [linkTo({ to: "appointment", id: i.id }), ...days] });
  try {
    const made = await changeAppointment({ do: "add", what: i.data.what!, projectId: i.data.projectId, member, place: i.data.place ?? null, from: i.data.name, itemId: id, ...slot });
    if (made.by === "app") keep(made.appointment);
  } catch (e) {
    if (e instanceof ConnectorError && e.refused) keep(null);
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

async function spam(i: SweepItem, now: Date): Promise<void> {
  if (!markLikely(i.data.key, now)) return done(i, "");
  if (autoSpamOn()) {
    confirmSpam(i.data.key, "app", now);
    const r = canReport(spamKind(i)) ? await reportToApple(spamKind(i), spamRef(i), i.data.key, now) : null;
    if (r?.ok) return done(i, `Hidden as spam: ${i.data.name}. ${r.said}`);
    if (r?.why) {
      ask(i, now, { draft: null, title: `${ON_IPHONE.replace(/\.$/, "")}: ${i.data.name}`, detail: `It is hidden, but not reported. ${r.why}`, changed: true, links: [linkTo(spamPlace(i))] });
      return;
    }
    updateItem(i.id, { data: { ...i.data, go: [go(spamPlace(i))] } });
    return done(i, `Hidden as spam: ${i.data.name}. ${ON_IPHONE}`);
  }
  const on = canReport(spamKind(i));
  ask(i, now, { draft: null, detail: `Hidden from Texts and Missed calls. ${on ? "Confirm it and it is reported to Apple" : ON_IPHONE.replace(/\.$/, "")}`, links: on ? [] : [linkTo(spamPlace(i))] });
}
const spamRef = (i: SweepItem) => (i.data.voicemail ? String(i.data.voicemail) : i.data.key);

// He says it is spam. Reported to Apple here when that switch is on and it can be proved; otherwise the step
// is his, and the link comes with the answer. A report that did not work keeps the item open with the link.
export async function reportSpam(i: SweepItem, by: string, now: Date): Promise<{ said: string; link: string | null }> {
  confirmSpam(i.data.key, by, now);
  const link = linkTo(spamPlace(i));
  const href = go(spamPlace(i));
  if (!canReport(spamKind(i))) {
    finishNeedsYou(i.needsId!, by, nowEastern(now));
    return { said: ON_IPHONE, link: href };
  }
  const r = await reportToApple(spamKind(i), spamRef(i), i.data.key, now);
  if (r.ok) {
    finishNeedsYou(i.needsId!, by, nowEastern(now));
    return { said: `${r.said}.`, link: null };
  }
  const words = ON_IPHONE.replace(/\.$/, "");
  updateNeedsYou(i.needsId!, { title: `${words}: ${i.data.name}`, detail: `It is hidden, but not reported. ${r.why}`, actions: buttons(i, null, true, [link]) });
  return { said: `${r.why ? `${r.why}. ` : ""}${ON_IPHONE}`, link: href };
}

// ---- Revert ----------------------------------------------------------------------------------------------

export async function revertChange(id: number, by: string, now: Date = new Date()): Promise<string> {
  const c = listChanges("id = ?", id)[0];
  if (!c) throw new SettingError("That change was not found.");
  if (c.revertedAt) return "Already reverted.";
  const said = await undo(c, by, now);
  return [said, c.kind === "calendar" ? handBack(getItem(c.itemId)!, now) : ""].filter(Boolean).join(" ");
}

async function undo(c: Change, by: string, now: Date): Promise<string> {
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
  getDb().prepare("UPDATE sweep_changes SET reverted_at = ? WHERE id = ? AND reverted_at IS NULL").run(nowEastern(now), c.id);
  return said;
}

// What Revert cannot do itself in EZ Binder becomes a new numbered item with the link.
function handBack(i: SweepItem, now: Date): string {
  const a = i.data.appointment;
  if (i.kind !== "delivery" || i.state !== "landed" || !a || i.data.gone) return "";
  const n = needsOf(i);
  const his = n?.status === "finished" && n.closedBy === "josh";
  settleNeedsYou(SWEEP_SOURCE, String(i.id), nowEastern(now));
  const add = (title: string, detail: string) => {
    ask(i, now, { title: `${title}: ${i.data.what} with ${i.data.name}`, detail, draft: null, links: [linkTo({ to: "appointment", id: i.id })] });
    updateItem(i.id, { outcome: "", summaryId: null }); // news for the next summary
    return "It is on Needs you, with the link.";
  };
  if (!i.data.moved) {
    updateItem(i.id, { data: (i.data = { ...i.data, gone: true }) });
    return add("Delete the delivery in EZ Binder", `It is there on ${slotLabel(a)}${a.unsure ? ", if it was added at all" : ""}`);
  }
  // EZ Binder still has the old time, unless he already changed it as the item asked.
  const [now_, old] = [slotLabel(slotOf(i.data)), slotLabel(a)];
  updateItem(i.id, { data: (i.data = { ...i.data, moved: false, date: a.date, start: a.start, end: a.end }) });
  return his ? add("Change the delivery back in EZ Binder", `Back to ${old}, from ${now_}`) : `EZ Binder was not changed: it has ${old}.`;
}

export async function revertItem(i: SweepItem, by: string, now: Date = new Date()): Promise<string> {
  const said: string[] = [];
  for (const c of listChanges("item_id = ? AND reverted_at IS NULL", i.id)) said.push(await undo(c, by, now));
  // A lead still needs its answer after the card is gone; the others are over.
  if (i.kind !== "lead" && i.needsId !== null) settleNeedsYou(SWEEP_SOURCE, String(i.id), nowEastern(now));
  if (said.length) said.push(handBack(getItem(i.id)!, now));
  return said.filter(Boolean).join(" ") || "Already reverted.";
}
