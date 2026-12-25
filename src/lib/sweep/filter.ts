import { isAck, isReactionText } from "@/lib/texts/rules";

// What code settles before Claude is asked (CC15 spec section 1). Everything dropped here is never sent
// to Claude: login codes, bank alerts, newsletters, receipts (CC16), shipping (CC18) and automated mail.
// When it is not clear, the message is kept: Claude sorting one message too many costs a few tokens, a
// dropped question costs Josh a client.

export type Dropped = "code" | "bank" | "newsletter" | "receipt" | "shipping" | "automated";

const CODE =
  /\b(verification|security|login|log-?in|sign-?in|one[- ]?time|access|authentication|confirmation|passcode|2fa|otp)\b.{0,40}\b(code|pin|password|passcode)\b.{0,40}\b[a-z]?-?\d{4,8}\b|\b\d{4,8}\b.{0,30}\b(is your|your)\b.{0,40}\b(code|pin|passcode|otp)\b|\b(code|passcode|otp|pin)( is|:)\s*[a-z]?-?\d{4,8}\b.{0,80}\b(expires?|do ?n[o']t share|never share|valid for)\b|\b(do ?n[o']t|never) share (this|your|the) (code|pin|password)\b/is;
const BANK =
  /\b(account|acct|card|debit|credit)\b.{0,30}\b(ending|ends) (in|with)?\s*[x*.…-]*\d{3,4}\b|\bavailable balance\b|\blow balance\b|\b(fraud|account|card|transaction) alert\b|\bdirect deposit (posted|received)\b|\b(purchase|withdrawal|transaction|charge) of \$[\d,.]+ (at|was|on)\b|\bstatement is (ready|available)\b/i;
const SHIPPING =
  /\btracking (number|no\.?|#|id)\b|\b(your|the) (package|parcel|shipment|order)\b.{0,40}\b(has shipped|shipped|was shipped|is on (its|the) way|out for delivery|was delivered|has been delivered|has arrived)\b|\bout for delivery\b|\bshipment (notification|update)\b/i;
const RECEIPT = /\b(your|e-?|sales|purchase|payment|order) ?receipt\b|\breceipt (for|from) (your )?(order|purchase|payment|#)|\border (confirmation|#\s?\w*\d)|\bthank(s| you) for your (order|purchase|payment)\b|\bpayment (received|confirmation)\b/i;
const BULK_TEXT = /\b(reply|text|txt|send) (stop|end|quit|unsubscribe)\b|\bstop ?(to|2) ?(opt[- ]?out|end|quit|cancel|unsubscribe)\b|\b(msg|message)( ?& ?data)? rates may apply\b|\bunsubscribe\b/i;

// A text message. `own` is one Josh wrote: only a code he passed on is dropped.
export function dropText(text: string, own = false): Dropped | null {
  if (CODE.test(text)) return "code";
  if (own) return null;
  if (BANK.test(text)) return "bank";
  if (SHIPPING.test(text)) return "shipping";
  if (RECEIPT.test(text)) return "receipt";
  if (BULK_TEXT.test(text)) return "newsletter";
  return null;
}

export type MailHead = { from: string; subject: string; headers: Record<string, string>; labels: string[] };

const NO_REPLY = /^(no-?reply|do-?not-?reply|donotreply|notifications?|alerts?|mailer-daemon|postmaster|bounces?|news(letter)?|updates?|marketing|automated|receipts?|billing-noreply)([+._-].*)?@/i;

// An email from somebody else, by its headers first.
export function dropMail(m: MailHead, body: string): Dropped | null {
  const h = m.headers;
  const words = `${m.subject}\n${body.slice(0, 3000)}`;
  const machine =
    NO_REPLY.test(m.from) ||
    (!!h["auto-submitted"] && !/^no\b/i.test(h["auto-submitted"])) ||
    !!h["x-auto-response-suppress"] ||
    /^(auto|bulk|junk|list)/i.test(h["precedence"] ?? "");
  const bulk = !!h["list-unsubscribe"] || !!h["list-id"] || m.labels.some((l) => /^CATEGORY_(PROMOTIONS|SOCIAL|FORUMS)$/.test(l));
  if (CODE.test(words)) return "code";
  // The rest of the kinds are only certain when a machine or a mailing sent it: a sub writing "the tile
  // was delivered" is work.
  if (machine || bulk) return BANK.test(words) ? "bank" : SHIPPING.test(words) ? "shipping" : RECEIPT.test(words) ? "receipt" : bulk ? "newsletter" : "automated";
  if (/^(re: |fwd: )?(automatic reply|out of office|undeliverable|delivery status)/i.test(m.subject)) return "automated";
  if (RECEIPT.test(m.subject)) return "receipt";
  if (SHIPPING.test(m.subject)) return "shipping";
  return null;
}

const TIME_WORDS =
  /\b(today|tomorrow|tonight|noon|morning|afternoon|evening|mon|tues?|wed|thu|thurs?|fri|sat|sun|(mon|tues|wednes|thurs|fri|satur|sun)days?|jan(uary)?|feb(ruary)?|march|april?|june?|july?|aug(ust)?|sept?(ember)?|oct(ober)?|nov(ember)?|dec(ember)?)\b|\b\d{1,2}(:\d{2})? ?(am|pm|a|p|o'?clock)\b|\b\d{1,2}[:/]\d{1,2}\b|\bat \d{1,2}\b/i;
export const mentionsTime = (text: string) => TIME_WORDS.test(text);

// New messages that only say "ok" or "thanks" settle a conversation, unless they answer a day or time:
// then that "ok" may be the agreement that belongs on the calendar.
export function settledByCode(lines: { text: string; fresh: boolean }[]): boolean {
  const fresh = lines.filter((l) => l.fresh);
  if (!fresh.every((l) => !l.text.trim() || isAck(l.text) || isReactionText(l.text))) return false;
  if (!fresh.some((l) => l.text.trim())) return true;
  const before = lines.filter((l) => !l.fresh).slice(-2);
  return !before.some((l) => mentionsTime(l.text));
}

// The new part of an email: without the quoted thread below it and without a signature block.
export function newWords(body: string): string {
  const lines = body.replace(/\r\n?/g, "\n").split("\n");
  const end = lines.findIndex(
    (l, i) =>
      /^\s*>/.test(l) ||
      /^\s*-{2,}\s*(original|forwarded) message/i.test(l) ||
      /^-- ?$/.test(l) ||
      /^_{10,}$/.test(l.trim()) ||
      (/^\s*on .{6,200}$/i.test(l) && [l, `${l} ${lines[i + 1] ?? ""}`].some((x) => /wrote:\s*$/i.test(x))), // Gmail may wrap it
  );
  return (end < 0 ? lines : lines.slice(0, end)).join("\n").replace(/\n{3,}/g, "\n\n").trim();
}
