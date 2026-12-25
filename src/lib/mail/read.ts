import type { Target } from "@/lib/feeds/google";
import { googleCall, GoogleError, googleReady } from "./api";

// Reading Josh's work Gmail for the sweep (CC15). Read only. Words are passed straight on and never kept.

export const WORK_MAIL: Target = { kind: "gmail" };
export const INTAKE_MAIL: Target = { kind: "intake" }; // notes sent in; the default everywhere here is his work mail
const API = "https://gmail.googleapis.com/gmail/v1/users/me";

export type Mail = {
  id: string;
  at: number;
  mine: boolean;
  from: string; // the bare address, lower case
  fromName: string;
  to: string[]; // everyone it went to, To and Cc
  replyTo: string;
  subject: string;
  messageId: string;
  references: string;
  headers: Record<string, string>; // lower-case names
  labels: string[];
  body: string;
  files: MailFile[];
};
export type MailFile = { part: string; name: string; type: string; size: number };
export type MailThread = { id: string; messages: Mail[] };

export const mailReady = () => googleReady(WORK_MAIL);

export async function myMailAddress(box: Target = WORK_MAIL): Promise<string> {
  return (await googleCall<{ emailAddress: string }>(box, `${API}/profile`)).emailAddress.toLowerCase();
}

const MAX_MESSAGES = 2000;

// Every message since a moment, newest first, as message and thread ids. `words` narrows it as Gmail's own
// search box would.
export async function mailSince(sinceMs: number, words = "", box: Target = WORK_MAIL): Promise<{ id: string; threadId: string }[]> {
  const out: { id: string; threadId: string }[] = [];
  let page = "";
  do {
    const q = new URLSearchParams({ q: `after:${Math.floor(sinceMs / 1000)} -in:chats -in:spam -in:trash -in:drafts${words ? ` ${words}` : ""}`, maxResults: "100", ...(page ? { pageToken: page } : {}) });
    const r = await googleCall<{ messages?: { id: string; threadId: string }[]; nextPageToken?: string }>(box, `${API}/messages?${q}`);
    out.push(...(r.messages ?? []));
    page = r.nextPageToken ?? "";
  } while (page && out.length < MAX_MESSAGES);
  return out;
}

export async function mailThread(id: string, me: string): Promise<MailThread> {
  const r = await googleCall<{ messages?: Raw[] }>(WORK_MAIL, `${API}/threads/${encodeURIComponent(id)}?format=full`);
  return { id, messages: (r.messages ?? []).filter((m) => !(m.labelIds ?? []).some((l) => l === "DRAFT" || l === "TRASH")).map((m) => toMail(m, me)) };
}

// One message, or null when it is no longer there.
export async function mailMessage(id: string, me: string, box: Target = WORK_MAIL): Promise<Mail | null> {
  try {
    return toMail(await googleCall<Raw>(box, `${API}/messages/${encodeURIComponent(id)}?format=full`), me);
  } catch (e) {
    if (e instanceof GoogleError && e.status === 404) return null;
    throw e;
  }
}

// One attached file. It is found again by its place in the message, because Gmail gives a new id each time.
export async function mailFile(id: string, part: string, box: Target = WORK_MAIL): Promise<Buffer | null> {
  const m = await googleCall<Raw>(box, `${API}/messages/${encodeURIComponent(id)}?format=full`);
  const find = (p: Part | undefined): Part | null => (!p ? null : p.partId === part ? p : (p.parts ?? []).map(find).find(Boolean) ?? null);
  const body = find(m.payload)?.body;
  if (body?.data) return Buffer.from(body.data, "base64url");
  if (!body?.attachmentId) return null;
  const r = await googleCall<{ data?: string }>(box, `${API}/messages/${encodeURIComponent(id)}/attachments/${encodeURIComponent(body.attachmentId)}`);
  return r.data ? Buffer.from(r.data, "base64url") : null;
}

type Part = { partId?: string; filename?: string; mimeType?: string; body?: { data?: string; attachmentId?: string; size?: number }; parts?: Part[]; headers?: { name: string; value: string }[] };
type Raw = { id: string; internalDate?: string; labelIds?: string[]; payload?: Part };

function toMail(m: Raw, me: string): Mail {
  const headers: Record<string, string> = {};
  for (const h of m.payload?.headers ?? []) headers[h.name.toLowerCase()] ??= h.value;
  const from = parseAddress(headers.from ?? "");
  return {
    id: m.id,
    at: Number(m.internalDate ?? 0),
    mine: from.address === me || (m.labelIds ?? []).includes("SENT"),
    from: from.address,
    fromName: from.name,
    to: addresses(`${headers.to ?? ""},${headers.cc ?? ""}`),
    replyTo: parseAddress(headers["reply-to"] ?? "").address || from.address,
    subject: headers.subject ?? "",
    messageId: headers["message-id"] ?? "",
    references: headers.references ?? "",
    headers,
    labels: m.labelIds ?? [],
    body: bodyOf(m.payload),
    files: filesOf(m.payload),
  };
}

const filesOf = (p: Part | undefined): MailFile[] =>
  !p ? [] : [...(p.filename && p.partId !== undefined ? [{ part: p.partId, name: p.filename, type: p.mimeType ?? "", size: p.body?.size ?? 0 }] : []), ...(p.parts ?? []).flatMap(filesOf)];

const ADDRESS = /[^\s<>,;:"]+@[^\s<>,;:"]+\.[^\s<>,;:"]+/;
export function parseAddress(raw: string): { name: string; address: string } {
  const inside = /<([^>]*)>\s*$/.exec(raw)?.[1] ?? raw;
  const address = (ADDRESS.exec(inside)?.[0] ?? "").toLowerCase();
  const name = raw.replace(/<[^>]*>\s*$/, "").replace(/^[\s"']+|[\s"']+$/g, "");
  return { address, name: name.toLowerCase() === address ? "" : name };
}
const addresses = (list: string) => [...new Set((list.match(new RegExp(ADDRESS, "g")) ?? []).map((a) => a.toLowerCase()))];

function bodyOf(p: Part | undefined): string {
  const find = (part: Part | undefined, type: string): string | null => {
    if (!part) return null;
    if (part.mimeType === type && part.body?.data) return Buffer.from(part.body.data, "base64url").toString("utf8");
    for (const c of part.parts ?? []) {
      const got = find(c, type);
      if (got !== null) return got;
    }
    return null;
  };
  const plain = find(p, "text/plain");
  return (plain ?? htmlText(find(p, "text/html") ?? "")).slice(0, 20_000);
}

function htmlText(html: string): string {
  return html
    .replace(/<(style|script|head)\b[\s\S]*?<\/\1>/gi, " ")
    .replace(/<(br|\/p|\/div|\/tr|\/li)\b[^>]*>/gi, "\n")
    .replace(/<blockquote\b[\s\S]*/i, "")
    .replace(/<[^>]+>/g, " ")
    .replace(/&nbsp;/g, " ")
    .replace(/&lt;/g, "<")
    .replace(/&gt;/g, ">")
    .replace(/&quot;/g, '"')
    .replace(/&#39;/g, "'")
    .replace(/&amp;/g, "&")
    .replace(/[ \t]+/g, " ");
}
