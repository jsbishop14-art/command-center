import type { Message } from "./script";

// Who is waiting on whom, by code only (CC14 spec section 1). No Claude. The last run of messages from
// one side decides: if it holds a question or a request nobody answered, the other side is waiting.
// "Ok", "thanks", reactions and plain statements settle a thread.

export type Waiting = {
  wait: "you" | "them" | "none";
  // The message that started the wait: its time and row. Later messages in the same run do not restart it.
  since: number | null;
  row: number | null;
  reason: string;
};

const ACK_WORDS = new Set(
  ("ok okay okey k kk thanks thank you u thx tks ty tysm so very much got it sounds good great perfect awesome cool nice will do yes yep yup yeah ya sure " +
    "no nope np problem worries you're youre your welcome yw cheers done roger 10-4 copy that thats that's fine works for me all set understood noted appreciate " +
    "it excellent wonderful sweet absolutely definitely of course right on again man sir buddy bro have a one day night weekend lol haha ha see then too").split(" "),
);

const plain = (s: string) => s.toLowerCase().replace(/[’‘]/g, "'").replace(/https?:\/\/\S+/g, " ").replace(/\s+/g, " ").trim();

// A reaction that reached this Mac as words, from a phone without iMessage: Liked “See you at 3”
const REACTION_TEXT = /^(liked|loved|disliked|laughed at|emphasized|questioned|reacted \S+ to|\p{Extended_Pictographic}\S* to|removed an? .{1,20} from)\s+["“].*["”]$/su;

export function isReactionText(text: string): boolean {
  return REACTION_TEXT.test(text.trim().toLowerCase());
}

// "Ok", "thanks so much", a thumbs up on its own.
export function isAck(text: string): boolean {
  const t = plain(text);
  if (t.includes("?")) return false;
  const words = t.replace(/[^a-z0-9'\- ]/g, " ").split(/\s+/).filter(Boolean);
  if (words.length === 0) return true; // only emoji or punctuation
  return words.length <= 8 && words.every((w) => ACK_WORDS.has(w));
}

// The question is closed by the person who asked it.
const TAKEN_BACK = /\b(never ?mind|nvm|disregard|ignore (that|my last)|no need|don't worry about it|figured it out|found it|all set|wrong (person|number)|forget (it|about it))\b/;

const REQUEST =
  /\b(please|pls|plz|can (you|u|we|i)|could (you|u|we|i)|would (you|u)|will (you|u)|are (you|u|we)|do (you|u|we)|did (you|u)|have you|when (can|will|are|is|do)|what time|let me know|lmk|call me|text me|email me|ring me|give me a (call|ring|shout)|send (me|us|over|it)|get back to me|get me|i need|we need|need (you|to know|a|an|the|your|some)|waiting (on|for) (you|your)|(i'd|i would|we'd|we would) like|looking for|any (update|news|word|idea|chance)|remind me|don't forget|make sure|bring (me|the|your)|confirm (if|that|the|you)|check (on|if|with))\b/;
const QUESTION_START = /^(hey |hi |hello |good (morning|afternoon|evening) |josh |and |so |also |but |,)*(who|what|what's|whats|when|when's|where|where's|which|why|how|how's|hows|is|are|can|could|would|should|did|does|do)\b(?! (a|not|n't)\b)/;

export function isAsk(text: string): boolean {
  const t = plain(text);
  if (!t || isReactionText(text)) return false;
  if (t.includes("?")) return true;
  if (isAck(text)) return false;
  const parts = t.split(/[.!\n;]+/).map((p) => p.trim());
  return parts.some((p) => !TAKEN_BACK.test(p) && (REQUEST.test(p) || QUESTION_START.test(p.replace(/,/g, ""))));
}

const NONE = (reason: string): Waiting => ({ wait: "none", since: null, row: null, reason });

export function judge(messages: Message[]): Waiting {
  // Reactions apply to the message they are on; the last one from each side stands.
  const reactions = new Map<string, { mine: boolean; reaction: string }[]>();
  for (const m of messages) {
    if (m.kind !== "reaction" || !m.target) continue;
    const others = (reactions.get(m.target) ?? []).filter((r) => r.mine !== m.mine);
    reactions.set(m.target, m.removed ? others : [...others, { mine: m.mine, reaction: m.reaction ?? "" }]);
  }
  // A text of his that Messages could not deliver was never asked or answered.
  const said = messages.filter((m) => m.kind === "text" && !m.failed && !isReactionText(m.text));
  const last = said[said.length - 1];
  if (!last) return NONE("Nothing to answer");

  const run: Message[] = [];
  for (let i = said.length - 1; i >= 0 && said[i].mine === last.mine; i--) run.unshift(said[i]);
  let asked: Message | null = null;
  for (const m of run) {
    if (TAKEN_BACK.test(plain(m.text)) && !m.text.includes("?")) asked = null;
    else if (!asked && isAsk(m.text)) asked = m;
  }
  if (!asked) {
    if (!last.text) return NONE(last.files?.length ? "A photo or file, no question" : "No question in it");
    return NONE(isAck(last.text) ? "Ok or thanks" : last.mine ? "You replied" : "No question in it");
  }
  // A thumbs up from the other side on the question, or on anything after it, is an answer. A
  // question mark is not.
  const answered = run
    .slice(run.indexOf(asked))
    .flatMap((m) => reactions.get(m.guid) ?? [])
    .some((r) => r.mine !== last.mine && r.reaction !== "questioned");
  if (answered) return NONE("Answered with a reaction");
  return { wait: last.mine ? "them" : "you", since: asked.at, row: asked.row, reason: last.mine ? "You asked" : "They asked" };
}
