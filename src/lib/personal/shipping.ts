import { addDays } from "@/lib/ezbinder/dates";
import { maskNumbers, showsCard } from "@/lib/receipts/mask";
import { daysIn } from "./dates";
import { findTracking } from "./tracking";

// What one shipping email says (CC18 spec section 1). Code only, never Claude. Returns null for anything that
// is not plainly about a package on its way: an advertisement, an order not shipped yet, a return.

export type Status = "shipped" | "out" | "late" | "delivered" | "cancelled";
export type Shipping = { store: string; byCarrier: boolean; order: string; carrier: string; tracking: string; status: Status; expected: string | null };

const CARRIER_MAIL = /@(?:[\w-]+\.)*(ups|fedex|usps|dhl|ontrac)\.com$/i;
const CARRIER_NAME: Record<string, string> = { ups: "UPS", fedex: "FedEx", usps: "USPS", dhl: "DHL", ontrac: "OnTrac" };
const NOT_YET = /\b(once|when|after|if|until|will be|to be|as soon as|before)\b/i;

const IN_SUBJECT: [Status, RegExp][] = [
  ["cancelled", /\bcancell?(?:ed|ation)\b/i],
  ["late", /\bdelay(?:ed)?\b|\brunning late\b|\brescheduled\b|\b(?:new|updated|changed) (?:delivery|arrival)\b|\bdelivery (?:date )?(?:has )?(?:changed|update[d]?|exception)\b/i],
  ["out", /\bout for delivery\b|\barriving today\b/i],
  ["delivered", /\bdelivered\b|\bhas arrived\b/i],
  ["shipped", /\bshipped\b|\bon (?:its|the) way\b|\bin transit\b|\btracking\b|\bshipment\b|\bscheduled (?:for )?delivery\b|\barriving\b/i],
];
const IN_BODY: [Status, RegExp][] = [
  ["cancelled", /\b(?:package|parcel|order|shipment|delivery|items?)\b[^.\n]{0,60}\b(?:has been|was|were|is) cancell?ed\b/i],
  ["delivered", /\b(?:package|parcel|order|shipment|delivery|items?)\b[^.\n]{0,60}\b(?:has been|was|were) delivered\b/i],
  ["out", /\b(?:is|are) out for delivery\b/i],
  ["late", /\b(?:package|parcel|order|shipment|delivery|items?)\b[^.\n]{0,60}\b(?:is|has been|was|are) (?:delayed|running late|rescheduled)\b/i],
  ["shipped", /\b(?:package|parcel|order|shipment|delivery|items?)\b[^.\n]{0,60}\b(?:has shipped|have shipped|was shipped|has been shipped|is on (?:its|the) way|are on (?:their|the) way|is in transit)\b/i],
];
const RETURN = /\b(?:return|returned|returning|refund|exchange)\b/i;

function statusOf(subject: string, body: string): Status | null {
  if (!NOT_YET.test(subject)) for (const [s, re] of IN_SUBJECT) if (re.test(subject)) return s;
  for (const [s, re] of IN_BODY) {
    const m = re.exec(body);
    if (!m) continue;
    const start = Math.max(body.lastIndexOf(".", m.index), body.lastIndexOf("\n", m.index)) + 1;
    if (!NOT_YET.test(body.slice(start, m.index + m[0].length))) return s;
  }
  return null;
}

// The day it should come. Between two days it is the later one: it is not late before that.
const WHEN = /\b(?:arriv(?:es|ing|al)|expected|estimated|scheduled|deliver(?:y|ed|s)?(?: date| day| by| on| window)?|get it(?: by)?|new date)\b[^.\n]{0,20}\n?[^.\n]{0,60}/gi;
function expectedDay(words: string, day: string): string | null {
  for (const m of words.matchAll(WHEN)) {
    const days = daysIn(m[0], day).filter((d) => d >= addDays(day, -3) && d <= addDays(day, 120));
    if (days.length) return days[days.length - 1];
  }
  return null;
}

function orderOf(words: string): string {
  for (const m of words.matchAll(/\border\b\s*(?:number|num|no\.?|id|confirmation)?\s*(?:is|:)?\s*#?\s*([A-Z0-9][A-Z0-9-]{3,24})\b/gi)) {
    if ((m[1].match(/\d/g) ?? []).length >= 3 && !showsCard(m[1])) return m[1].toUpperCase();
  }
  return "";
}

const tidy = (s: string) => maskNumbers(s.replace(/[\u0000-\u001f<>]/g, " ").replace(/\s+/g, " ").trim()).slice(0, 50);
function storeOf(from: string, name: string, words: string): { store: string; byCarrier: boolean } {
  const carrier = CARRIER_MAIL.exec(from)?.[1].toLowerCase();
  if (carrier) {
    const m = /\b(?:package|shipment|order|parcel) from:? ([A-Z][\w&'’ -]{1,38}?)(?=[.,!\n]| (?:is|has|was|will|on|by)\b|$)/.exec(words);
    return { store: m ? tidy(m[1]) : `${CARRIER_NAME[carrier]} package`, byCarrier: true };
  }
  const clean = name.replace(/\b(?:orders?|shipping|shipments?|shipment[- ]tracking|tracking|order[- ]update|customer (?:service|care)|notifications?|no-?reply|support|store news)\b/gi, "").replace(/\.com\b/gi, "").replace(/[\s,|:-]+$/g, "");
  const host = from.split("@")[1]?.split(".").slice(-2)[0] ?? "";
  return { store: tidy(clean) || (host ? host[0].toUpperCase() + host.slice(1) : "A store"), byCarrier: false };
}

export function readShipping(m: { from: string; fromName: string; subject: string; body: string }, day: string): Shipping | null {
  if (RETURN.test(m.subject)) return null;
  const body = m.body.slice(0, 8000);
  const words = `${m.subject}\n${body}`;
  const status = statusOf(m.subject, body);
  if (!status) return null;
  const { carrier, tracking } = findTracking(words);
  const order = orderOf(words);
  const expected = status === "delivered" || status === "cancelled" ? null : expectedDay(words, day);
  // An advertisement can say "on its way" too. A real one has a number or a day.
  if (!tracking && !order && !expected && !CARRIER_MAIL.test(m.from)) return null;
  return { ...storeOf(m.from, m.fromName, words), order, carrier: carrier || (CARRIER_NAME[CARRIER_MAIL.exec(m.from)?.[1].toLowerCase() ?? ""] ?? ""), tracking, status, expected };
}
