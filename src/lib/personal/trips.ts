import { randomUUID } from "node:crypto";
import { getDb } from "@/lib/db";
import { featureOn } from "@/lib/assistant/features";
import { SettingError } from "@/lib/assistant/settings";
import { clock, dayLabel } from "@/lib/day/settings";
import { addDays } from "@/lib/ezbinder/dates";
import { nowEastern, todayEastern } from "@/lib/kanban/time";
import { linkTo } from "@/lib/links";
import { addNeedsYou, closeOwnItem, lastFrom, updateNeedsYou, type NeedsAction, type NeedsItem } from "@/lib/needs/store";
import type { Box } from "./packages";
import { addList, applyListOp } from "./lists";
import { checkedBookings, type Booking, type Part, type TravelMail } from "./travel";

// Trips (CC18 spec section 1). Bookings from confirmation emails are grouped by their code, their email
// thread, and days that touch. A new trip, and a booking that is not plainly part of a confirmed one, is only
// a suggestion until Josh says it is his: flights in his mail are not always his. What he said is not his is
// kept, so a later email about it never brings it back.

export const TRIP = "trip";
export type TripPart = {
  id: number; tripId: number; kind: Booking["kind"]; code: string; name: string; from: string; to: string; address: string; traveler: string;
  startDate: string; startTime: string | null; endDate: string; endTime: string | null; state: "booked" | "cancelled" | "removed"; box: Box; thread: string; mailId: string; mailAt: string;
};
export type Trip = { id: number; state: "suggested" | "confirmed" | "not_mine" | "cancelled"; title: string; starts: string; ends: string; listId: number | null; parts: TripPart[] };
type PartRow = { id: number; trip_id: number; kind: Booking["kind"]; code: string; name: string; from_place: string; to_place: string; address: string; traveler: string; start_date: string; start_time: string | null; end_date: string; end_time: string | null; state: TripPart["state"]; box: Box; thread: string; mail_id: string; mail_at: string };
const toPart = (r: PartRow): TripPart => ({ id: r.id, tripId: r.trip_id, kind: r.kind, code: r.code, name: r.name, from: r.from_place, to: r.to_place, address: r.address, traveler: r.traveler, startDate: r.start_date, startTime: r.start_time, endDate: r.end_date, endTime: r.end_time, state: r.state, box: r.box, thread: r.thread, mailId: r.mail_id, mailAt: r.mail_at });

export function allTrips(): Trip[] {
  const parts = (getDb().prepare("SELECT * FROM trip_parts ORDER BY start_date, COALESCE(start_time, '24'), id").all() as PartRow[]).map(toPart);
  return (getDb().prepare("SELECT id, state, title, starts, ends, list_id AS listId FROM trips ORDER BY starts, id").all() as Omit<Trip, "parts">[]).map((t) => ({ ...t, parts: parts.filter((p) => p.tripId === t.id) }));
}
export const getTrip = (id: number): Trip | null => allTrips().find((t) => t.id === id) ?? null;
// Confirmed and not over yet: both logins see these. Suggestions are Josh's.
export const upcomingTrips = (now: Date = new Date()): Trip[] => allTrips().filter((t) => t.state === "confirmed" && t.ends >= todayEastern(now));
export const suggestedTrips = (now: Date = new Date()): Trip[] => allTrips().filter((t) => t.state === "suggested" && t.ends >= todayEastern(now));

export const KIND_LABEL: Record<Booking["kind"], string> = { flight: "Flight", hotel: "Hotel", car: "Car", other: "Booking" };
export const span = (t: { starts: string; ends: string }): string => (t.starts === t.ends ? dayLabel(t.starts) : `${dayLabel(t.starts)} to ${dayLabel(t.ends)}`);
const at = (d: string, t: string | null) => `${dayLabel(d)}${t ? ` ${clock(t)}` : ""}`;
export const partWhen = (p: TripPart): string => (p.endDate !== p.startDate ? `${at(p.startDate, p.startTime)} to ${at(p.endDate, p.endTime)}` : `${at(p.startDate, p.startTime)}${p.endTime ? ` to ${clock(p.endTime)}` : ""}`);
export const partName = (p: TripPart): string => [p.name || KIND_LABEL[p.kind], p.from && p.to ? `${p.from} to ${p.to}` : p.kind === "flight" ? p.to : ""].filter(Boolean).join(", ");

const booked = (t: Trip) => t.parts.filter((p) => p.state === "booked");
const same = (a: string, b: string) => a.toLowerCase().replace(/[^a-z0-9]/g, "") === b.toLowerCase().replace(/[^a-z0-9]/g, "");
// "SAMPLE/JOSH MR" and "Josh Sample" are one person.
function samePerson(a: string, b: string): boolean {
  const names = (s: string) => new Set(s.toLowerCase().match(/[a-z]{2,}/g)?.filter((w) => !["mr", "mrs", "ms", "dr"].includes(w)) ?? []);
  const [x, y] = [names(a), names(b)];
  return Math.min(x.size, y.size) > 0 && [...x].filter((w) => y.has(w)).length >= Math.min(2, x.size, y.size);
}
const touches = (t: { starts: string; ends: string }, p: { start_date: string; end_date: string }) => p.start_date <= addDays(t.ends, 1) && p.end_date >= addDays(t.starts, -1);

// ---- From the sweep ----------------------------------------------------------------------------------------------------------

// Everything Claude found in one email, once code has checked it.
export function saveTravel(m: TravelMail, found: Booking[], now: Date): void {
  for (const b of checkedBookings(found, m)) saveBooking(b, m, now);
}

function saveBooking(b: Part, m: TravelMail, now: Date): void {
  const mailAt = nowEastern(new Date(m.at));
  const trips = allTrips();
  const known = trips.flatMap((t) => t.parts).filter((p) => p.kind === b.kind && (b.code ? p.code === b.code || (!p.code && p.thread === m.thread) : p.thread === m.thread));
  const newer = (p: TripPart) => m.at >= new Date(p.mailAt).getTime();

  if (b.status === "cancelled") {
    const route = known.filter((p) => (b.to && same(p.to, b.to)) || (b.start_date && p.startDate === b.start_date));
    for (const p of route.length ? route : known) {
      if (p.state !== "booked" || !newer(p)) continue;
      getDb().prepare("UPDATE trip_parts SET state = 'cancelled', mail_id = ?, mail_at = ? WHERE id = ?").run(m.id, mailAt, p.id);
      const trip = trips.find((t) => t.id === p.tripId)!;
      if (trip.state === "confirmed" && p.endDate >= todayEastern(now)) say(`Cancelled: ${partName(p)}`, `${trip.title}. It was ${partWhen(p)}.`, p.id, m, now);
      refresh(p.tripId, now);
    }
    return;
  }

  // One code can hold several flights: the same leg by its two places, then by its day.
  const old =
    known.find((p) => b.kind === "flight" && b.to && same(p.to, b.to) && same(p.from, b.from)) ??
    known.find((p) => p.startDate === b.start_date && (b.kind !== "flight" || !b.to || !p.to)) ??
    (b.kind !== "flight" ? known[0] : b.status === "changed" && known.length === 1 && (!b.to || !known[0].to) ? known[0] : undefined);
  const v = { code: b.code, name: b.name, from: b.from, to: b.to, address: b.address, traveler: b.traveler, sd: b.start_date, st: b.start_time, ed: b.end_date, et: b.end_time, box: m.box, thread: m.thread, mail: m.id, at: mailAt };
  if (old) {
    if (!newer(old)) return;
    // What the newer email leaves out stays, and so does its first thread: that is what a booking without a
    // code is known by. An hour stays only with its own day.
    getDb()
      .prepare(
        `UPDATE trip_parts SET code = CASE @code WHEN '' THEN code ELSE @code END, name = CASE @name WHEN '' THEN name ELSE @name END, from_place = CASE @from WHEN '' THEN from_place ELSE @from END,
           to_place = CASE @to WHEN '' THEN to_place ELSE @to END, address = CASE @address WHEN '' THEN address ELSE @address END, traveler = CASE @traveler WHEN '' THEN traveler ELSE @traveler END,
           start_time = COALESCE(@st, CASE start_date WHEN @sd THEN start_time END), end_time = COALESCE(@et, CASE WHEN end_date = @ed AND (@st IS NULL OR @st IS start_time) THEN end_time END), start_date = @sd, end_date = @ed,
           state = CASE state WHEN 'cancelled' THEN 'booked' ELSE state END, mail_id = @mail, mail_at = @at WHERE id = @id`,
      )
      .run({ ...v, id: old.id });
    refresh(old.tripId, now);
    const trip = getTrip(old.tripId)!;
    const p = trip.parts.find((x) => x.id === old.id)!;
    if (trip.state === "confirmed" && p.state === "booked" && (partWhen(p) !== partWhen(old) || old.state === "cancelled")) say(`Changed: ${partName(p)}`, `${trip.title}. Now ${partWhen(p)}. It was ${partWhen(old)}.`, p.id, m, now);
    return;
  }

  // New. It joins a trip already refused, or its own booking's trip, without asking again.
  const sameBooking = (t: Trip) => t.parts.some((p) => (b.code && p.code === b.code) || (p.thread === m.thread && p.box === m.box));
  const refused = trips.find((t) => t.state === "not_mine" && (sameBooking(t) || (touches(t, b) && t.parts.some((p) => samePerson(p.traveler, b.traveler)))));
  let trip = refused ?? trips.find((t) => (t.state === "confirmed" || t.state === "suggested") && sameBooking(t));
  if (!trip) {
    if (b.end_date < todayEastern(now)) return; // over already
    const near = trips.filter((t) => t.state === "suggested" && touches(t, b) && !t.parts.some((p) => p.traveler && b.traveler && !samePerson(p.traveler, b.traveler)));
    trip = near[0] ?? getTrip(Number(getDb().prepare("INSERT INTO trips (state, title, starts, ends, at) VALUES ('suggested', '', ?, ?, ?)").run(b.start_date, b.end_date, nowEastern(now)).lastInsertRowid))!;
    for (const t of near.slice(1)) merge(t, trip.id, now); // this booking joins two suggestions into one
  }
  getDb()
    .prepare("INSERT INTO trip_parts (trip_id, kind, code, name, from_place, to_place, address, traveler, start_date, start_time, end_date, end_time, box, thread, mail_id, mail_at) VALUES (@trip, @kind, @code, @name, @from, @to, @address, @traveler, @sd, @st, @ed, @et, @box, @thread, @mail, @at)")
    .run({ ...v, trip: trip.id, kind: b.kind });
  refresh(trip.id, now);
  if (trip.state === "confirmed") say(`Added to your trip: ${b.name || KIND_LABEL[b.kind]}`, `${trip.title}. Same booking as before.`, lastPart(trip.id), m, now);
}
const lastPart = (trip: number) => (getDb().prepare("SELECT max(id) AS id FROM trip_parts WHERE trip_id = ?").get(trip) as { id: number }).id;

function say(title: string, detail: string, part: number, m: TravelMail, now: Date): void {
  addNeedsYou({ source: TRIP, sourceLabel: "Trips", ref: `change:${part}:${m.id}`, title, detail, actions: [{ kind: "link", label: "Open trips", href: "/trips" }, ...mailLink(m.box, m.id)], at: nowEastern(now) });
}
// The email opens in his work mail only. The intake mailbox is another account.
const mailLink = (box: Box, id: string): NeedsAction[] => (box === "gmail" ? [linkTo({ to: "mail", id })] : []);

function merge(from: Trip, to: number, now: Date): void {
  getDb().prepare("UPDATE trip_parts SET trip_id = ? WHERE trip_id = ?").run(to, from.id);
  const item = lastFrom(TRIP, `suggest:${from.id}`);
  if (item) closeOwnItem(item.id, "finished", "app", nowEastern(now));
  getDb().prepare("DELETE FROM trips WHERE id = ?").run(from.id);
}

// Its days, its name and its suggestion follow from its bookings.
function refresh(id: number, now: Date): void {
  const t = getTrip(id);
  if (!t) return;
  const live = booked(t);
  if (!live.length) {
    if (t.state === "suggested" || t.state === "confirmed") getDb().prepare("UPDATE trips SET state = 'cancelled' WHERE id = ?").run(id);
  } else {
    const starts = live.map((p) => p.startDate).sort()[0];
    const ends = live.map((p) => p.endDate).sort().at(-1)!;
    const first = live.find((p) => p.kind === "flight" && p.to) ?? live.find((p) => p.kind === "hotel") ?? live[0];
    const title = (first.to || first.name || KIND_LABEL[first.kind]).slice(0, 60);
    getDb().prepare("UPDATE trips SET starts = ?, ends = ?, title = ?, state = CASE state WHEN 'cancelled' THEN 'suggested' ELSE state END WHERE id = ?").run(starts, ends, title, id);
  }
  suggest(getTrip(id)!, now);
}

function suggest(t: Trip, now: Date): void {
  const ref = `suggest:${t.id}`;
  const item = lastFrom(TRIP, ref);
  if (t.state !== "suggested") {
    if (item) closeOwnItem(item.id, "finished", "app", nowEastern(now));
    return;
  }
  const title = `Is this your trip? ${t.title}, ${span(t)}`;
  const who = [...new Set(booked(t).map((p) => p.traveler).filter(Boolean))];
  const detail = `${booked(t).map((p) => `${partName(p)}, ${partWhen(p)}`).join(". ")}.${who.length ? ` Name on it: ${who.join(", ")}.` : ""}`;
  const newest = [...t.parts].sort((a, b) => a.mailAt.localeCompare(b.mailAt)).at(-1)!;
  const actions: NeedsAction[] = [{ kind: "run", label: "It is mine", run: "trip-mine", josh: true }, { kind: "run", label: "Not mine", run: "trip-not-mine", josh: true }, ...mailLink(newest.box, newest.mailId)];
  if (item?.status === "open") updateNeedsYou(item.id, { title, detail, actions });
  else addNeedsYou({ source: TRIP, sourceLabel: "Trips", ref, title, detail, actions, locked: true, onlyJosh: true, at: nowEastern(now) });
}

// ---- Josh's answers -----------------------------------------------------------------------------------------------------------

export const tripOfItem = (item: NeedsItem): number => Number(/^suggest:(\d+)$/.exec(item.sourceRef)?.[1] ?? 0);
const open = (id: number, states: Trip["state"][]): Trip => {
  const t = getTrip(id);
  if (!t || !states.includes(t.state)) throw new SettingError("That trip is no longer here.");
  return t;
};

export function confirmTrip(id: number, now: Date = new Date()): string {
  const t = open(id, ["suggested"]);
  return getDb().transaction(() => {
    const into = allTrips().find((x) => x.state === "confirmed" && x.ends >= todayEastern(now) && touches(x, { start_date: t.starts, end_date: t.ends }));
    if (into) {
      merge(t, into.id, now);
      refresh(into.id, now);
      return `Added to your trip: ${getTrip(into.id)!.title}.`;
    }
    getDb().prepare("UPDATE trips SET state = 'confirmed', decided_at = ? WHERE id = ?").run(nowEastern(now), id);
    suggest(getTrip(id)!, now);
    return "Confirmed. It now shows for both of you.";
  })();
}
export function refuseTrip(id: number, now: Date = new Date()): string {
  open(id, ["suggested", "confirmed"]);
  getDb().prepare("UPDATE trips SET state = 'not_mine', decided_at = ? WHERE id = ?").run(nowEastern(now), id);
  suggest(getTrip(id)!, now);
  return "Taken away. It will not come back.";
}
// One booking that is not part of the trip. It stays away, whatever later emails say about it.
export function removePart(id: number, now: Date = new Date()): void {
  const p = allTrips().flatMap((t) => t.parts).find((x) => x.id === id && x.state === "booked");
  if (!p) throw new SettingError("That booking is no longer here.");
  getDb().prepare("UPDATE trip_parts SET state = 'removed' WHERE id = ?").run(id);
  refresh(p.tripId, now);
}

// ---- Packing list ----------------------------------------------------------------------------------------------------------------

const BASICS = ["Phone charger", "Wallet and ID", "Medicine", "Toothbrush and toothpaste", "Deodorant", "Underwear", "Socks", "Shirts", "Pants", "Pajamas", "Shoes"];
export const PACKING: Record<string, { label: string; items: string[] }> = {
  basics: { label: "Basics", items: BASICS },
  beach: { label: "Beach", items: [...BASICS, "Swimsuits", "Sunscreen", "Sunglasses", "Hats", "Sandals", "Beach towels"] },
  cold: { label: "Cold weather", items: [...BASICS, "Coats", "Gloves", "Warm hats", "Boots", "Sweaters", "Lip balm"] },
  work: { label: "Work trip", items: [...BASICS, "Laptop and charger", "Work clothes", "Business cards", "Notebook", "Tape measure"] },
};

export function addPacking(id: number, key: string, by: string, now: Date = new Date()): number {
  const t = open(id, ["confirmed"]);
  if (!featureOn("shared_lists")) throw new SettingError("Turn on Shared lists in Settings first.");
  if (!Object.hasOwn(PACKING, key)) throw new SettingError("Pick a packing list.");
  if (t.listId && getDb().prepare("SELECT 1 FROM lists WHERE id = ? AND removed_at IS NULL").get(t.listId)) return t.listId; // already there
  return getDb().transaction(() => {
    const day = dayLabel(t.starts).split(" ").slice(1).join(" ");
    const list = addList(`Packing ${day}: ${t.title}`, by, now);
    for (const text of PACKING[key].items) applyListOp({ op: "add", list, key: randomUUID(), text }, by, now);
    getDb().prepare("UPDATE trips SET list_id = ? WHERE id = ?").run(list, id);
    return list;
  })();
}

// A suggestion nobody answered is over when the trip is.
export function tripsTick(now: Date = new Date()): void {
  if (!featureOn("trips")) return;
  for (const t of allTrips()) {
    if (t.state !== "suggested" || t.ends >= todayEastern(now)) continue;
    getDb().prepare("UPDATE trips SET state = 'cancelled' WHERE id = ?").run(t.id);
    suggest(getTrip(t.id)!, now);
  }
}
