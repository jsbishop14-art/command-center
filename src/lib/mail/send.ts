import { getSetting, setSetting } from "@/lib/kanban/state";
import { randomBytes } from "node:crypto";
import { SettingError } from "@/lib/assistant/settings";
import { hasScope, MAIL_SEND } from "@/lib/feeds/google";
import { googleCall, GoogleError } from "./api";
import { mailReady, WORK_MAIL, type Mail } from "./read";

// THE ONLY PLACE COMMAND CENTER SENDS EMAIL (ASSISTANT-HANDOFF section 2). sendMail() refuses every
// address except the two Josh typed in Settings: his own work address, for summaries, and the accounting
// receipt address, for receipts he approved (CC16). A static test proves no other file asks
// Gmail to send. Everything else is a Gmail draft, which only Josh can send, from Gmail.

const API = "https://gmail.googleapis.com/gmail/v1/users/me";
const ONE_ADDRESS = /^[a-z0-9._%+-]+@[a-z0-9-]+(\.[a-z0-9-]+)+$/;

export type MailKind = "summary" | "receipt";
const SETTING: Record<MailKind, string> = { summary: "mail_work_address", receipt: "mail_receipt_address" };

export const allowedAddress = (kind: MailKind): string => getSetting(SETTING[kind]) ?? "";

export function setAllowedAddress(kind: MailKind, raw: string): string {
  const v = raw.trim().toLowerCase();
  if (v && !ONE_ADDRESS.test(v)) throw new SettingError("Enter one email address.");
  setSetting(SETTING[kind], v);
  return v;
}

export class MailRefused extends Error {}

export const maySendMail = () => mailReady() && hasScope(WORK_MAIL, MAIL_SEND);

export type Attached = { name: string; type: string; data: Buffer };

export async function sendMail(m: { kind: MailKind; to: string; subject: string; body: string; files?: Attached[] }): Promise<void> {
  const to = m.to.trim().toLowerCase();
  const allowed = Object.hasOwn(SETTING, m.kind) ? allowedAddress(m.kind) : "";
  // The exact address, one of them, with nothing else in the text that could add a second one.
  if (!allowed || !ONE_ADDRESS.test(to) || to !== allowed) throw new MailRefused("That address is not one Command Center may send to.");
  if (!maySendMail()) throw new GoogleError("Connect Gmail again in Settings so Command Center may send email.");
  await googleCall(WORK_MAIL, `${API}/messages/send`, { method: "POST", body: { raw: mime({ to, subject: m.subject, body: m.body, files: m.files }) } });
}

// A new draft to one person, not an answer to an email. Gmail keeps it until Josh sends or deletes it.
export async function draftNew(m: { to: string; subject: string; body: string }): Promise<void> {
  const to = m.to.trim().toLowerCase();
  if (!ONE_ADDRESS.test(to)) throw new GoogleError("That is not one email address.");
  await googleCall(WORK_MAIL, `${API}/drafts`, { method: "POST", body: { message: { raw: mime({ ...m, to }) } } });
}

// One draft in the same email conversation. Gmail keeps it until Josh sends or deletes it.
export async function draftReply(last: Mail, threadId: string, body: string): Promise<void> {
  if (!ONE_ADDRESS.test(last.replyTo)) throw new GoogleError("That email has no address to answer.");
  const subject = /^re:/i.test(last.subject) ? last.subject : `Re: ${last.subject}`;
  const references = [last.references, last.messageId].filter(Boolean).join(" ");
  const raw = mime({ to: last.replyTo, subject, body, headers: { "In-Reply-To": last.messageId, References: references } });
  await googleCall(WORK_MAIL, `${API}/drafts`, { method: "POST", body: { message: { threadId, raw } } });
}

// A header is one line, so words from an email can never add another header.
const oneLine = (s: string) => s.replace(/[\r\n\0]+/g, " ").trim();
const header = (s: string) => (/^[\x20-\x7e]*$/.test(s) ? s : `=?UTF-8?B?${Buffer.from(s, "utf8").toString("base64")}?=`);

const wrapped = (b: Buffer) => b.toString("base64").replace(/(.{76})/g, "$1\r\n");

function mime(m: { to: string; subject: string; body: string; headers?: Record<string, string>; files?: Attached[] }): string {
  const words = ["Content-Type: text/plain; charset=UTF-8", "Content-Transfer-Encoding: base64", "", wrapped(Buffer.from(m.body, "utf8"))];
  const edge = `cc-${randomBytes(12).toString("hex")}`;
  const parts = (m.files ?? []).map((f) => {
    const name = oneLine(f.name).replace(/[^\w .()-]/g, "_").slice(0, 80) || "receipt";
    const type = /^[a-z]+\/[a-z0-9.+-]+$/i.test(f.type) ? f.type : "application/octet-stream";
    return [`--${edge}`, `Content-Type: ${type}; name="${name}"`, `Content-Disposition: attachment; filename="${name}"`, "Content-Transfer-Encoding: base64", "", wrapped(f.data)];
  });
  const lines = [
    `To: ${oneLine(m.to)}`,
    `Subject: ${header(oneLine(m.subject).slice(0, 200))}`,
    ...Object.entries(m.headers ?? {}).filter(([, v]) => v).map(([k, v]) => `${k}: ${oneLine(v)}`),
    "MIME-Version: 1.0",
    ...(parts.length ? [`Content-Type: multipart/mixed; boundary="${edge}"`, "", `--${edge}`, ...words, ...parts.flat(), `--${edge}--`] : words),
  ];
  return Buffer.from(lines.join("\r\n"), "utf8").toString("base64url");
}
