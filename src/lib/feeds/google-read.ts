import { addDays } from "@/lib/ezbinder/dates";
import { easternWallToDate, nowEastern } from "@/lib/kanban/time";
import { googleCall, GoogleError } from "@/lib/mail/api";
import { INTAKE_MAIL, mailFile, mailMessage, mailSince, myMailAddress, parseAddress, WORK_MAIL } from "@/lib/mail/read";
import { allowedAddress } from "@/lib/mail/send";
import { dropMail, newWords } from "@/lib/sweep/filter";
import { sampleEvents, type FeedEvent } from "./calendars";
import { sampleIntakeMessages, sampleSentThreads, type IntakeMessage, type SentThread } from "./gmail";
import { accessTokenFor, feedLabel, hasConnection, liveGoogle, recordFeedProblem, RevokedError, targetKey, type Target } from "./google";

// What Home reads from Google: today's events, the threads Josh sent last, and the notes in the intake
// mailbox (CC19 spec section 5). Read only, with the permissions each connection already asks for. Without
// a real Google client the samples are shown instead, so no test or build session reaches Google. Every call
// goes through googleCall (mail/api.ts).

// ---- Calendars -----------------------------------------------------------------------------------------

type RawTime = { dateTime?: string; date?: string };
type RawEvent = { id: string; status?: string; summary?: string; location?: string; start?: RawTime; end?: RawTime };

// One connected account's own calendar on an Eastern date. Each account is connected by itself, so its
// calendar is always "primary"; the feed's name in Command Center means nothing to Google.
export async function readCalendarDay(feed: string, ymd: string): Promise<FeedEvent[]> {
  const from = easternWallToDate(`${ymd}T00:00`);
  const to = easternWallToDate(`${addDays(ymd, 1)}T00:00`);
  const out: FeedEvent[] = [];
  let page = "";
  do {
    const q = new URLSearchParams({ timeMin: from.toISOString(), timeMax: to.toISOString(), singleEvents: "true", orderBy: "startTime", maxResults: "250", timeZone: "America/New_York", ...(page ? { pageToken: page } : {}) });
    const r = await googleCall<{ items?: RawEvent[]; nextPageToken?: string }>({ kind: "calendar", slug: feed }, `https://www.googleapis.com/calendar/v3/calendars/primary/events?${q}`);
    for (const e of r.items ?? []) {
      if (e.status === "cancelled") continue;
      const allDay = !e.start?.dateTime;
      // An all-day event's end is the day after its last one.
      if (allDay && !(e.start?.date && e.start.date <= ymd && (e.end?.date ?? addDays(e.start.date, 1)) > ymd)) continue;
      const start = allDay ? from : new Date(e.start!.dateTime!);
      out.push({
        id: `${feed}:${e.id}`, // the same invitation can be on two calendars
        title: e.summary || "(no title)",
        startsAt: nowEastern(start < from ? from : start), // began before today: it is on from midnight
        endsAt: e.end?.dateTime ? nowEastern(new Date(e.end.dateTime)) : null,
        allDay,
        location: e.location || null,
      });
    }
    page = r.nextPageToken ?? "";
  } while (page);
  return out;
}

// A sign-in Google turned down raises a Problem and shows no events (the feed stays listed with a
// Reconnect button) rather than stopping the refresh.
export async function listCalendarEvents(feed: string, ymd: string): Promise<FeedEvent[]> {
  const t: Target = { kind: "calendar", slug: feed };
  if (!hasConnection(t)) return [];
  try {
    if (liveGoogle()) return await readCalendarDay(feed, ymd);
    await accessTokenFor(t, "google"); // exercises renewal and refusal on the stand-in too
    return sampleEvents(feed, ymd);
  } catch (e) {
    if (e instanceof RevokedError) recordFeedProblem(targetKey(t), feedLabel(t), "sign-in expired or was revoked", new Date().toISOString());
    else if (!(e instanceof GoogleError && e.status === 401)) throw e;
    return [];
  }
}

// ---- Awaiting reply -------------------------------------------------------------------------------------

export const SENT_DAYS = 30; // a thread quiet for longer is no longer waiting
const MAX_THREADS = 500;
const API = "https://gmail.googleapis.com/gmail/v1/users/me";

type RawMessage = { id: string; internalDate?: string; labelIds?: string[]; snippet?: string; payload?: { headers?: { name: string; value: string }[] } };
const header = (m: RawMessage, name: string) => m.payload?.headers?.find((h) => h.name.toLowerCase() === name)?.value ?? "";
const plain = (s: string) => s.replace(/&lt;/g, "<").replace(/&gt;/g, ">").replace(/&quot;/g, '"').replace(/&#39;/g, "'").replace(/&amp;/g, "&");
const people = (list: string) => list.split(/,(?=(?:[^"]*"[^"]*")*[^"]*$)/).map(parseAddress).filter((p) => p.address);

// Threads whose last message is Josh's own. An automatic answer (out of office) is not an answer.
export async function readSentThreads(now: Date): Promise<SentThread[]> {
  const me = await myMailAddress();
  const own = new Set([me, allowedAddress("summary"), allowedAddress("receipt")]);
  const ids: string[] = [];
  let page = "";
  do {
    const q = new URLSearchParams({ q: `in:sent after:${Math.floor(now.getTime() / 1000) - SENT_DAYS * 86_400}`, maxResults: "100", ...(page ? { pageToken: page } : {}) });
    const r = await googleCall<{ threads?: { id: string }[]; nextPageToken?: string }>(WORK_MAIL, `${API}/threads?${q}`);
    ids.push(...(r.threads ?? []).map((t) => t.id));
    page = r.nextPageToken ?? "";
  } while (page && ids.length < MAX_THREADS);
  const want = new URLSearchParams([["format", "metadata"], ...["From", "To", "Subject", "Auto-Submitted"].map((h) => ["metadataHeaders", h])]);
  const out: SentThread[] = [];
  for (let i = 0; i < ids.length; i += 5) {
    const threads = await Promise.all(ids.slice(i, i + 5).map((id) => googleCall<{ id: string; messages?: RawMessage[] }>(WORK_MAIL, `${API}/threads/${encodeURIComponent(id)}?${want}`)));
    for (const t of threads) {
      const said = (t.messages ?? []).filter((m) => !(m.labelIds ?? []).some((l) => l === "DRAFT" || l === "TRASH") && !/^auto-/i.test(header(m, "auto-submitted")));
      const last = said.sort((a, b) => Number(a.internalDate) - Number(b.internalDate)).pop();
      if (!last || !((last.labelIds ?? []).includes("SENT") || parseAddress(header(last, "from")).address === me)) continue;
      const to = people(header(last, "to")).find((p) => !own.has(p.address));
      if (!to) continue; // a note to himself, or Command Center's own mail
      out.push({ id: t.id, to: to.address, toName: to.name, subject: header(last, "subject"), lastMessageAt: new Date(Number(last.internalDate)).toISOString(), snippet: plain(last.snippet ?? "") });
    }
  }
  return out;
}

// ---- Notes sent to the intake mailbox -----------------------------------------------------------------------

const INTAKE_DAYS = 30; // intake.ts makes one note per message however often it is read
// The phone companies' text-to-email addresses.
const BY_TEXT = /@(vtext|vzwpix|mypixmessages|txt\.att|mms\.att|tmomail|messaging\.sprintpcs|pm\.sprint|msg\.fi\.google|mymetropcs|email\.uscc|mms\.uscc|sms\.cricketwireless|mms\.cricketwireless|vmobl|myboostmobile|text\.republicwireless)\.?(net|com)?$/i;

export async function readIntakeMessages(now: Date): Promise<IntakeMessage[]> {
  const me = await myMailAddress(INTAKE_MAIL);
  const out: IntakeMessage[] = [];
  const list = await mailSince(now.getTime() - INTAKE_DAYS * 86_400_000, "", INTAKE_MAIL);
  for (let i = 0; i < list.length; i += 5) {
    for (const m of await Promise.all(list.slice(i, i + 5).map((x) => mailMessage(x.id, me, INTAKE_MAIL)))) {
      if (!m || m.mine) continue;
      const sms = BY_TEXT.test(m.from);
      let body = newWords(m.body);
      // Some phone companies put a text's words in an attached text file.
      const file = sms && !body ? m.files.find((f) => f.type === "text/plain") : undefined;
      if (file) body = (await mailFile(m.id, file.part, INTAKE_MAIL))?.toString("utf8").trim() ?? "";
      // Google's own notices and newsletters are not notes.
      if (!sms && dropMail({ from: m.from, subject: m.subject, headers: m.headers, labels: m.labels }, body)) continue;
      const text = (sms ? [body] : [m.subject, body]).map((s) => s.trim()).filter(Boolean).join("\n");
      if (text) out.push({ id: m.id, via: sms ? "sms" : "email", from: m.from, text, receivedAt: nowEastern(new Date(m.at)) });
    }
  }
  return out;
}

// ---- Kept between refreshes -----------------------------------------------------------------------------------

// Refresh reads Gmail and fills these; the screens show them.
const g = globalThis as unknown as { __ccGmail?: { sent: SentThread[]; intake: IntakeMessage[] } };
const kept = () => (g.__ccGmail ??= { sent: [], intake: [] });
export const listSentThreads = (now: Date): SentThread[] => (liveGoogle() ? kept().sent : sampleSentThreads(now));
export const listIntakeMessages = (): IntakeMessage[] => (liveGoogle() ? kept().intake : sampleIntakeMessages());

export async function prefetchGmailLive(now: Date): Promise<void> {
  if (!liveGoogle()) return;
  const errors: unknown[] = [];
  const read = async (t: Target, go: () => Promise<void>) => {
    if (!hasConnection(t)) return;
    try {
      await go();
    } catch (e) {
      if (!(e instanceof GoogleError && e.status === 401)) errors.push(e); // 401 already raised its Problem
    }
  };
  if (!hasConnection(WORK_MAIL)) kept().sent = [];
  if (!hasConnection(INTAKE_MAIL)) kept().intake = [];
  await read(WORK_MAIL, async () => void (kept().sent = await readSentThreads(now)));
  await read(INTAKE_MAIL, async () => void (kept().intake = await readIntakeMessages(now)));
  if (errors.length) throw errors[0]; // one mailbox failing does not stop the other
}
