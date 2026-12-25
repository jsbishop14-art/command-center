// The short list of reply kinds drafts are learned by (CC15 spec section 3). Only the ones marked auto
// can ever be switched to send by themselves. Safe to use in the browser.

export const REPLY_KINDS = {
  confirm_time: { label: "Confirming a time", auto: true },
  acknowledge_delivery: { label: "Acknowledging a delivery", auto: true },
  acknowledge: { label: "Saying it was received", auto: true },
  answer: { label: "Answering a question", auto: false },
  offer_visit: { label: "Offering a visit", auto: false },
  other: { label: "Anything else", auto: false },
} as const;

export type ReplyKind = keyof typeof REPLY_KINDS;
export const REPLY_KIND_KEYS = Object.keys(REPLY_KINDS) as ReplyKind[];
export const AUTO_KINDS = REPLY_KIND_KEYS.filter((k) => REPLY_KINDS[k].auto);
export const isReplyKind = (v: unknown): v is ReplyKind => typeof v === "string" && Object.hasOwn(REPLY_KINDS, v);

// Every Needs you item the sweep makes carries this as its source.
export const SWEEP_SOURCE = "sweep";
