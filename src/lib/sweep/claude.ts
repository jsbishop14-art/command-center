import fs from "node:fs";
import { askClaude, ClaudeError } from "@/lib/claude/run";
import { schemaError, type JsonSchema } from "@/lib/claude/schema";
import type { StartedBy } from "@/lib/claude/usage";
import { isInstalled } from "@/lib/installed";
import { liveAI } from "@/lib/sync/mode";
import { easternStamp } from "@/lib/kanban/time";
import type { Conversation } from "./collect";
import type { Method } from "@/lib/money/payments";
import { maskNumbers } from "@/lib/receipts/mask";
import { TRAVEL_RULES, TRAVEL_SCHEMA, travelInput, type Booking, type TravelMail, type TravelReply } from "@/lib/personal/travel";
import { REPLY_KIND_KEYS, type ReplyKind } from "./kinds";

// What the sweep asks Claude, in one batch, and the shape of the answer (CC15 spec section 1). Claude only
// describes each conversation. What happens with it is decided by code in plan.ts, and nothing in a
// message can add a field, a kind or an address that is not listed here.

export type Finding = {
  id: string;
  asks: string; // what is asked or said, in one plain sentence
  needs_reply: boolean;
  sure: boolean;
  spam: boolean;
  lead: boolean;
  payment: boolean;
  extra_work: "none" | "change_order" | "sub_bid";
  job: string | null;
  promises: { what: string; date: string | null }[];
  times: {
    what: string;
    kind: "meeting" | "delivery" | "cancellation";
    date: string;
    start: string | null;
    end: string | null;
    place: string | null;
    agreed: "both" | "them" | "me";
  }[];
  payments: { amount: number | null; method: Method | "unknown"; date: string | null }[];
  reply_kind: ReplyKind;
  draft: string;
};

const DATE = "^\\d{4}-\\d{2}-\\d{2}$";
const TIME = "^([01]\\d|2[0-3]):[0-5]\\d$";
const text = (maxLength: number, description?: string): JsonSchema => ({ type: "string", maxLength, ...(description ? { description } : {}) });
const yes = (description: string): JsonSchema => ({ type: "boolean", description });
const object = (properties: Record<string, JsonSchema>): JsonSchema => ({ type: "object", properties, required: Object.keys(properties), additionalProperties: false });

export const SWEEP_SCHEMA: JsonSchema = object({
  items: {
    type: "array",
    maxItems: 200,
    items: object({
      id: text(20, "the conversation's id, exactly as given"),
      asks: text(240, "what the new messages ask or say, one plain sentence"),
      needs_reply: yes("they are waiting for an answer from Josh"),
      sure: yes("false if anything about this conversation is unclear"),
      spam: yes("an unwanted sales or scam message"),
      lead: yes("somebody new asking about having work done"),
      payment: yes("money, an invoice, a deposit or a payment is mentioned"),
      extra_work: { type: "string", enum: ["none", "change_order", "sub_bid"], description: "a client wants work added or changed, or a sub gives a price" },
      job: { type: ["string", "null"], maxLength: 200, description: "the job it is about, exactly as in the jobs list, or null" },
      promises: {
        type: "array",
        maxItems: 5,
        items: object({ what: text(160, "what Josh said he would do"), date: { type: ["string", "null"], pattern: DATE, description: "the date he gave, or null" } }),
      },
      times: {
        type: "array",
        maxItems: 5,
        items: object({
          what: text(120, "a short name for it"),
          kind: { type: "string", enum: ["meeting", "delivery", "cancellation"] },
          date: { type: "string", pattern: DATE },
          start: { type: ["string", "null"], pattern: TIME, description: "24-hour, or null if no time was given" },
          end: { type: ["string", "null"], pattern: TIME },
          place: { type: ["string", "null"], maxLength: 160 },
          agreed: { type: "string", enum: ["both", "them", "me"], description: "both only if Josh and they each said yes; them if only they offered it; me if only Josh offered it" },
        }),
      },
      payments: {
        type: "array",
        maxItems: 3,
        items: object({
          amount: { type: ["number", "null"], description: "dollars, exactly as written, or null if not given" },
          method: { type: "string", enum: ["check", "ach", "cash", "zelle", "card_outside", "unknown"] },
          date: { type: ["string", "null"], pattern: DATE, description: "the date it was paid, or null" },
        }),
      },
      reply_kind: { type: "string", enum: REPLY_KIND_KEYS },
      draft: text(600, "Josh's reply to a text, or empty for an email or when no reply is needed"),
    }),
  },
});

const INSTRUCTIONS = `You are given conversations from a contractor's (Josh's) work texts, email and voicemail (a transcript made by the phone, which may have mistakes). Return exactly one item for every conversation, with its id.
Look at the messages marked new; the others are only there for context. Messages from "me" are Josh's.
- Work out dates from each message's own date and time. All times are Eastern.
- promises: only what Josh himself said he would do, in a new message, and has not done yet.
- times: only a visit, meeting, call, delivery or cancellation with a date, from a new message or a new answer to one.
- payments: only money a client says they have paid or handed to Josh, in a new message. Never a bill, a price, a question about money, or money Josh pays.
- draft: for a text that needs a reply, the reply Josh would send. Short, plain, polite, in his style, no name at the end. Never state a price, a date or a fact that is not in the conversation; ask or say he will check instead. For an email or a voicemail leave it empty.
- examples show how Josh changed earlier drafts. Follow his style, not their facts.
- If you are not sure, set sure to false.`;

const clip = (s: string, n: number) => (s.length > n ? `${s.slice(0, n)}…` : s);
export type Examples = Partial<Record<ReplyKind, { draft: string; sent: string }[]>>;

// Only what is needed: who, their job, and a few trimmed messages. No numbers, addresses or thread ids.
export function batchInput(list: Conversation[], jobs: string[], examples: Examples, now: Date) {
  return {
    now: easternStamp(now).slice(0, 16),
    weekday: now.toLocaleDateString("en-US", { weekday: "long", timeZone: "America/New_York" }),
    jobs,
    ...(Object.keys(examples).length ? { examples } : {}),
    conversations: list.map((c, i) => ({
      id: `c${i + 1}`,
      channel: c.channel,
      who: c.known ? c.name : "someone not known yet",
      role: c.role,
      jobs: c.jobs,
      ...(c.subject ? { subject: clip(c.subject, 160) } : {}),
      messages: c.lines.map((l) => ({
        from: l.mine ? "me" : c.group ? l.from : "them",
        at: easternStamp(new Date(l.at)).slice(0, 16),
        ...(l.fresh ? { new: true } : {}),
        text: clip(maskNumbers(l.text), l.fresh ? 1500 : 400),
      })),
    })),
  };
}

const realDate = (d: string) => new Date(`${d}T12:00:00Z`).toISOString().slice(0, 10) === d;

// What the shape cannot say: every conversation answered once, none made up, and dates that exist. A
// reply that fails is refused whole, so a partial one changes nothing.
export function checkReply(count: number) {
  return (r: { items: Finding[] }): string | null => {
    const ids = new Set(r.items.map((i) => i.id));
    if (ids.size !== r.items.length) return "a conversation is answered twice";
    for (const id of ids) if (!/^c\d+$/.test(id) || Number(id.slice(1)) < 1 || Number(id.slice(1)) > count) return "an id that was not sent";
    if (ids.size !== count) return "a conversation is missing";
    for (const i of r.items) {
      const dates = [...i.times.map((t) => t.date), ...i.promises.flatMap((p) => (p.date ? [p.date] : [])), ...i.payments.flatMap((p) => (p.date ? [p.date] : []))];
      if (!dates.every((d) => !Number.isNaN(Date.parse(`${d}T12:00:00Z`)) && realDate(d))) return "a date that does not exist";
    }
    return null;
  };
}

// `travel` are confirmation emails for Trips (CC18). They ride in the same call, and without any the call is
// word for word what it was before.
export async function sortBatch(list: Conversation[], jobs: string[], examples: Examples, startedBy: StartedBy, now: Date, travel: TravelMail[] = []): Promise<{ items: Finding[]; travel: Booking[][] }> {
  const input = { ...batchInput(list, jobs, examples, now), ...(travel.length ? { travel: travelInput(travel) } : {}) };
  const schema = travel.length ? object({ ...SWEEP_SCHEMA.properties, travel: TRAVEL_SCHEMA }) : SWEEP_SCHEMA;
  const check = checkReply(list.length);
  let reply: { items: Finding[]; travel?: TravelReply[] };
  if (liveAI()) {
    reply = (await askClaude<{ items: Finding[]; travel?: TravelReply[] }>({ feature: "text_email_sweep", startedBy, job: "sorting", instructions: travel.length ? INSTRUCTIONS + TRAVEL_RULES : INSTRUCTIONS, input, schema, check, timeoutMs: 10 * 60_000 })).value;
  } else {
    if (isInstalled()) throw new ClaudeError("off", "Live Claude is not turned on.");
    reply = { items: stubFindings(list), ...(travel.length ? { travel: stubTravel(travel) } : {}) };
    const wrong = schemaError(schema, reply) ?? check(reply);
    if (wrong) throw new ClaudeError("invalid", `Claude's answer was not usable (${wrong}). Nothing was changed.`);
  }
  const by = new Map(reply.items.map((i) => [i.id, i]));
  const trips = new Map((reply.travel ?? []).map((t) => [t.id, t.bookings]));
  return { items: list.map((_, i) => by.get(`c${i + 1}`)!), travel: travel.map((_, i) => trips.get(`t${i + 1}`) ?? []) };
}

// ---- The two buttons -------------------------------------------------------------------------------------

type Words = { text: string };
const WORDS = (max: number): JsonSchema => object({ text: text(max) });

async function write(feature: string, instructions: string, input: unknown, max: number, stub: string): Promise<string> {
  if (!liveAI()) {
    if (isInstalled()) throw new ClaudeError("off", "Live Claude is not turned on.");
    return stub;
  }
  const check = (v: Words) => (v.text.trim() ? null : "it is empty");
  return (await askClaude<Words>({ feature, startedBy: "button", job: "drafting", instructions, input, schema: WORDS(max), check })).value.text.trim();
}

const talk = (c: Conversation) => ({ who: c.name, role: c.role, jobs: c.jobs, subject: c.subject ?? "", messages: c.lines.map((l) => ({ from: l.mine ? "me" : "them", at: easternStamp(new Date(l.at)).slice(0, 16), text: clip(l.text, 3000) })) });

// Draft reply. It always ends at "Thanks," with no name: Gmail adds his signature.
export async function writeEmailReply(c: Conversation, openTimes: string[], examples: Examples): Promise<string> {
  const said = await write(
    "draft_reply",
    `Write Josh's reply to the last email in this conversation. Josh is a contractor. Short, plain and polite, in his style. Answer what was asked from what is in the conversation only: never state a price, a date or a fact that is not there; say he will check instead. If open_times is not empty, offer those times for a visit. End with "Thanks," on its own line and no name.`,
    { ...talk(c), open_times: openTimes, examples },
    4000,
    "Hi,\n\nI will check on this and get back to you.\n\nThanks,",
  );
  return endAtThanks(said);
}

export function endAtThanks(text: string): string {
  const body = text.replace(/\r\n?/g, "\n").trimEnd();
  const at = body.search(/\n\s*(thanks|thank you|best|regards|sincerely|kind regards|best regards)\s*[,.!]?\s*(\n.{0,60}){0,2}$/i);
  return `${(at >= 0 ? body.slice(0, at) : body.replace(/\s*thanks[,.!]?$/i, "")).trimEnd()}\n\nThanks,`;
}

// Prepare it: words for Josh to copy into EZ Binder. Nothing is sent or entered.
export function writeExtraWork(c: Conversation, what: "change_order" | "sub_bid"): Promise<string> {
  return write(
    "prepare_it",
    what === "change_order"
      ? `Write the text of a change order for this conversation: a short title line, then the scope added or changed as a list, then "Price:" and "Added days:". Use only what is in the conversation. Where something is not stated, write [to fill in]. Never invent a price.`
      : `Write up this subcontractor's bid for Josh's records: a short title line, who it is from, the scope as a list, the price and what is left out. Use only what is in the conversation. Where something is not stated, write [to fill in]. Never invent a price.`,
    talk(c),
    4000,
    what === "change_order" ? "Change order\n- [to fill in]\nPrice: [to fill in]\nAdded days: [to fill in]" : "Bid\nFrom: [to fill in]\n- [to fill in]\nPrice: [to fill in]",
  );
}

// ---- The stand-in ----------------------------------------------------------------------------------------

// Used everywhere except where live Claude is on. CC_STUB_SWEEP names a JSON file of invented answers:
// { "words in the conversation": { ...fields } }. Anything else comes back as nothing to do.
export const NOTHING: Omit<Finding, "id"> = {
  asks: "Nothing asked",
  needs_reply: false,
  sure: true,
  spam: false,
  lead: false,
  payment: false,
  extra_work: "none",
  job: null,
  promises: [],
  times: [],
  payments: [],
  reply_kind: "other",
  draft: "",
};

// The bookings of an invented confirmation email are under "travel" in the same file, by words in it.
const stubAnswers = (): Record<string, unknown> => {
  const file = process.env.CC_STUB_SWEEP;
  return file && fs.existsSync(file) ? (JSON.parse(fs.readFileSync(file, "utf8")) as Record<string, unknown>) : {};
};
function stubTravel(list: TravelMail[]): TravelReply[] {
  const answers = (stubAnswers().travel ?? {}) as Record<string, Booking[]>;
  return list.map((m, i) => ({ id: `t${i + 1}`, bookings: Object.entries(answers).find(([words]) => `${m.subject}\n${m.text}`.includes(words))?.[1] ?? [] }));
}

function stubFindings(list: Conversation[]): Finding[] {
  const { travel: _travel, ...rest } = stubAnswers();
  const answers = rest as Record<string, Partial<Finding>>;
  return list.map((c, i) => {
    const said = c.lines.filter((l) => l.fresh).map((l) => l.text).join("\n");
    const hit = Object.entries(answers).find(([words]) => said.includes(words));
    return { ...NOTHING, ...(hit?.[1] ?? {}), id: `c${i + 1}` };
  });
}
