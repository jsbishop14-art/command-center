import { featureOn } from "@/lib/assistant/features";
import { clearProblem, raiseProblem } from "@/lib/assistant/problems";
import type { JsonSchema } from "@/lib/claude/schema";
import { addDays } from "@/lib/ezbinder/dates";
import { getSetting, setSetting } from "@/lib/kanban/state";
import { easternStamp, todayEastern } from "@/lib/kanban/time";
import { GoogleError, googleReady } from "@/lib/mail/api";
import { mailMessage, myMailAddress, type Mail } from "@/lib/mail/read";
import { maskNumbers } from "@/lib/receipts/mask";
import { Directory } from "@/lib/texts/people";
import { daysIn } from "./dates";
import { BOXES, freshMail, seenMail, type Box } from "./packages";
import { isDate } from "./repeat";

// Travel confirmations for the sweep (CC18 spec section 1). Code picks the emails out. They go to Claude in
// the sweep's one batch, never in a call of their own. What comes back is checked here against the very words
// of the email: a code, a name, an address, a day or an hour that is not in it is dropped.

export type TravelMail = { box: Box; id: string; thread: string; at: number; from: string; subject: string; text: string };
export type Booking = {
  kind: "flight" | "hotel" | "car" | "other"; status: "booked" | "changed" | "cancelled"; code: string; name: string; from: string; to: string;
  address: string; traveler: string; start_date: string; start_time: string | null; end_date: string; end_time: string | null;
};
export type TravelReply = { id: string; bookings: Booking[] };

// ---- Finding them ------------------------------------------------------------------------------------------------------

const WORDS = '{itinerary "confirmation number" "confirmation code" "record locator" "booking reference" "reservation number" "e-ticket" "your flight" "your stay" "your reservation" "your trip" "rental car" "car rental"}';
const FIRST_LOOK = 180 * 86_400_000; // trips are booked long before
const MOST_READ = 60;
const MOST_ASKED = 15;
const TRAVEL = /\b(flights?|airlines?|airways|hotel|resort|inn|suites|lodge|your stay|check-?in|car rental|rental car|vehicle class|pick-?up location|cruise|train|vacation rental)\b/i;
const CONFIRMS = /\b(confirm(?:ed|ation)|itinerary|e-?ticket|record locator|booking (?:reference|number|id)|reservation (?:number|#|code)|(?:flight|reservation|booking|trip|stay)\b[^.\n]{0,60}\b(?:cancell?ed|changed|updated))\b/i;

export const looksLikeTravel = (m: Pick<Mail, "subject" | "body">): boolean => {
  const words = `${m.subject}\n${m.body.slice(0, 8000)}`;
  return TRAVEL.test(words) && CONFIRMS.test(words) && daysIn(words, "2026-01-01").length > 0;
};

export type Collected = { ask: TravelMail[]; done: { box: Box; id: string }[]; finish: () => void };

// What to ask about now. `done` are emails that are not about travel. finish() moves the starting point on,
// once everything here is saved.
export async function collectTravel(now: Date): Promise<Collected> {
  const ask: TravelMail[] = [];
  const done: Collected["done"] = [];
  const reached: string[] = [];
  if (!featureOn("trips")) return { ask, done, finish: () => {} };
  try {
    const people = new Directory();
    for (const [box, target] of BOXES) {
      if (!googleReady(target)) continue;
      const key = `trips_since_${box}`;
      const fresh = await freshMail("trip", box, Number(getSetting(key) ?? now.getTime() - FIRST_LOOK), WORDS);
      const me = fresh.length ? await myMailAddress(target) : "";
      let left = Math.max(0, fresh.length - MOST_READ);
      for (const { id, threadId } of fresh.slice(0, MOST_READ)) {
        if (ask.length >= MOST_ASKED) {
          left++;
          continue;
        }
        const m = await mailMessage(id, me, target);
        if (!m || m.mine || people.person(`e:${m.from}`).standing === "hidden" || !looksLikeTravel(m)) done.push({ box, id });
        else ask.push({ box, id, thread: threadId, at: m.at, from: m.fromName || m.from, subject: maskNumbers(m.subject).slice(0, 160), text: maskNumbers(m.body).replace(/\n{3,}/g, "\n\n").slice(0, 6000) });
      }
      if (!left) reached.push(key);
    }
    clearProblem("trips:read");
  } catch (e) {
    if (!(e instanceof GoogleError)) throw e;
    raiseProblem({ key: "trips:read", label: "Trips", reason: `${e.message} Nothing was lost: the next sweep reads it again.` });
    return { ask: [], done, finish: () => {} }; // the texts and emails of this sweep still go on
  }
  return { ask, done, finish: () => reached.forEach((k) => setSetting(k, String(now.getTime() - 86_400_000))) };
}
export const markTravel = (list: { box: Box; id: string }[], now: Date): void => list.forEach((m) => seenMail("trip", m.box, m.id, now));

// ---- What Claude is asked, added to the sweep's batch only when there is some --------------------------------------------

const str = (maxLength: number, description: string): JsonSchema => ({ type: "string", maxLength, description });
const object = (properties: Record<string, JsonSchema>): JsonSchema => ({ type: "object", properties, required: Object.keys(properties), additionalProperties: false });
export const TRAVEL_SCHEMA: JsonSchema = {
  type: "array",
  maxItems: 30,
  items: object({
    id: str(20, "the travel email's id, exactly as given"),
    bookings: {
      type: "array",
      maxItems: 10,
      items: object({
        kind: { type: "string", enum: ["flight", "hotel", "car", "other"] },
        status: { type: "string", enum: ["booked", "changed", "cancelled"] },
        code: str(60, "confirmation code, or empty"),
        name: str(120, "airline and flight number, hotel, or rental company"),
        from: str(120, "where a flight leaves from, or empty"),
        to: str(120, "where a flight goes, or the city of a stay, or empty"),
        address: str(240, "the address given, or empty"),
        traveler: str(120, "the person travelling, or empty"),
        start_date: str(20, "YYYY-MM-DD: departure, check-in or pick-up; empty if not given"),
        start_time: { type: ["string", "null"], maxLength: 10, description: "24-hour HH:MM, or null" },
        end_date: str(20, "YYYY-MM-DD: arrival, check-out or drop-off; empty if not given"),
        end_time: { type: ["string", "null"], maxLength: 10 },
      }),
    },
  }),
};
export const TRAVEL_RULES = `
- travel: emails about flights, hotels, rental cars and similar. Return one entry for each, with its id and every booking in it, one per flight leg. Copy codes, names and addresses exactly as written and leave anything not given empty. status is changed or cancelled only if the email says so. An email that confirms no booking gets an empty list.`;
export const travelInput = (list: TravelMail[]) => list.map((m, i) => ({ id: `t${i + 1}`, at: easternStamp(new Date(m.at)).slice(0, 16), from: m.from, subject: m.subject, text: m.text }));

// ---- Checking the answer --------------------------------------------------------------------------------------------------

export type Part = Omit<Booking, "status"> & { status: Booking["status"] };
const tokens = (s: string) => s.toLowerCase().match(/[a-z0-9]+/g) ?? [];

export function checkedBookings(list: Booking[], m: TravelMail): Part[] {
  const words = `${m.from}\n${m.subject}\n${m.text}`;
  const have = new Set(tokens(words));
  const day = todayEastern(new Date(m.at));
  const days = daysIn(words, day);
  const said = (s: string, max: number): string => {
    const clean = maskNumbers(s.replace(/\s+/g, " ").trim()).slice(0, max);
    const t = tokens(clean);
    return t.length && t.every((x) => have.has(x)) ? clean : "";
  };
  const time = (t: string | null): string | null => {
    if (!t || !/^([01]\d|2[0-3]):[0-5]\d$/.test(t)) return null;
    const h = Number(t.slice(0, 2));
    const half = h < 12 ? "a" : "p";
    const shown = [...words.toLowerCase().matchAll(/(?<!\d)(\d{1,2}):(\d{2})(?::\d{2})?(?:\s*(a|p)(?:\.?m)?\b)?|(?<!\d)(\d{1,2})\s*(a|p)\.?m\b/g)];
    const hit = shown.some((x) => {
      const [hour, min, ap] = x[1] ? [Number(x[1]), x[2], x[3]] : [Number(x[4]), "00", x[5]];
      return min === t.slice(3) && (ap ? (hour % 12 || 12) === (h % 12 || 12) && ap === half : hour === h);
    });
    return hit ? t : h === 12 && t === "12:00" && /\bnoon\b/i.test(words) ? t : null;
  };
  return list.flatMap((b): Part[] => {
    const code = /^[a-z0-9-]{4,24}$/i.test(b.code.trim()) && words.toLowerCase().includes(b.code.trim().toLowerCase()) ? maskNumbers(b.code.trim().toUpperCase()) : "";
    const part = { ...b, code, name: said(b.name, 80), from: said(b.from, 80), to: said(b.to, 80), address: said(b.address, 160), traveler: said(b.traveler, 80), start_time: time(b.start_time), end_time: time(b.end_time) };
    const ok = (d: string) => isDate(d) && days.includes(d) && d >= addDays(day, -2) && d <= addDays(day, 500);
    if (b.status === "cancelled") return [{ ...part, start_date: ok(b.start_date) ? b.start_date : "", end_date: "" }]; // it may name only the code
    if (!ok(b.start_date) || (!part.name && !part.code && !part.to)) return [];
    const nights = isDate(b.end_date) ? Math.round((Date.parse(b.end_date) - Date.parse(b.start_date)) / 86_400_000) : 0;
    const counted = nights > 0 && nights < 60 && [...words.matchAll(/(?<!\d)(\d{1,2})[ -](?:nights?|days?)\b/gi)].some((x) => Number(x[1]) === nights);
    return [{ ...part, end_date: isDate(b.end_date) && b.end_date >= b.start_date && (ok(b.end_date) || counted) ? b.end_date : b.start_date }];
  });
}
