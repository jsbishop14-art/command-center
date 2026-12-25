import { getDb } from "@/lib/db";
import { getSetting, setSetting } from "@/lib/kanban/state";
import { nowEastern, todayEastern } from "@/lib/kanban/time";
import { addDays, daysFrom } from "@/lib/ezbinder/dates";
import { featureOn } from "@/lib/assistant/features";
import { getAlertHours, SettingError, weekdayOf } from "@/lib/assistant/settings";
import { ConnectorError, readTool } from "@/lib/ezconnector/client";
import { cents, day, field, records, text, type Loose } from "@/lib/ezconnector/answer";
import { SignInError } from "@/lib/ezconnector/oauth";
import { GoogleError } from "@/lib/mail/api";
import { draftNew } from "@/lib/mail/send";
import { linkTo } from "@/lib/links";
import { addNeedsYou, getNeedsItem, openFrom, settleNeedsYou, updateNeedsYou, type NeedsItem } from "@/lib/needs/store";
import { maskNumbers } from "@/lib/receipts/mask";
import { money } from "@/lib/receipts/words";

// Overdue invoices and estimates with no answer (CC16 spec section 3), all by code, read from EZ Binder once
// a day. One item a week for each client. Draft reply makes a Gmail draft; nothing is ever sent from here.

export type Follow = "overdue_invoices" | "estimate_followups";
export type Due = { client: string; email: string; what: string; project: string; cents: number | null; date: string; days: number }; // date: due, or sent
const LABEL: Record<Follow, string> = { overdue_invoices: "Overdue invoice", estimate_followups: "Estimate with no answer" };

const DAYS_KEY = "estimate_days";
export const estimateDays = (): number => Number(getSetting(DAYS_KEY) ?? 7);
export function setEstimateDays(raw: string): number {
  const n = Number(raw.trim());
  if (!/^\d{1,3}$/.test(raw.trim()) || n < 1) throw new SettingError("Enter a number of days, 1 or more.");
  setSetting(DAYS_KEY, String(n));
  return n;
}

const clientOf = (r: Loose) => text(r, "client_name", "client.name", "client.full_name", "client.company_name", "client", "customer_name", "customer", "contact_name", "contact.name");
const emailOf = (r: Loose) => text(r, "client_email", "client.email", "customer_email", "contact_email", "email").toLowerCase();
const projectOf = (r: Loose) => text(r, "project_name", "project.name", "project");

export function overdueIn(answer: unknown, today: string): Due[] {
  return records(answer).flatMap((r) => {
    const late = Number(field(r, "days_past_due", "days_overdue") ?? NaN);
    const date = day(r, "due_date", "due_on", "due") ?? (late > 0 ? addDays(today, -late) : null);
    const owed = cents(r, "balance_due", "amount_due", "open_balance", "open_amount", "outstanding", "balance", "amount", "total");
    if (!date || date >= today || !owed || owed <= 0) return [];
    const number = text(r, "invoice_number", "number", "invoice.number", "invoice");
    return [{ client: clientOf(r) || projectOf(r) || "Client not named", email: emailOf(r), what: number ? `Invoice ${number}` : "Invoice", project: projectOf(r), cents: owed, date, days: daysFrom(date, today) }];
  });
}

const ANSWERED = /approv|accept|declin|reject|sign|void|cancel|convert|won|lost|expire|draft|archiv/i;
export function unansweredIn(answer: unknown, today: string, after: number): Due[] {
  return records(answer).flatMap((r) => {
    const date = day(r, "sent_at", "sent_date", "sent_on", "date_sent", "last_sent_at");
    if (!date || ANSWERED.test(text(r, "status", "state")) || daysFrom(date, today) < after) return [];
    const number = text(r, "estimate_number", "number");
    const title = text(r, "title", "name");
    return [{ client: clientOf(r) || projectOf(r) || "Client not named", email: emailOf(r), what: `Estimate${number ? ` ${number}` : ""}${title ? ` (${title})` : ""}`, project: projectOf(r), cents: cents(r, "total", "amount", "total_amount", "grand_total"), date, days: daysFrom(date, today) }];
  });
}

const read = (f: Follow): Due[] => JSON.parse(getSetting(`money_${f}`) ?? "[]") as Due[];
export const listDue = (f: Follow): Due[] => (featureOn(f) ? read(f) : []);

const keyOf = (client: string) => client.toLowerCase().replace(/[^a-z0-9]+/g, " ").trim() || "client";
const monday = (d: string) => addDays(d, -((weekdayOf(d) + 6) % 7));
const said = (d: string) => new Date(`${d}T12:00:00Z`).toLocaleDateString("en-US", { month: "short", day: "numeric", timeZone: "UTC" });
const lineOf = (f: Follow, d: Due) => `${d.what}${d.cents === null ? "" : `, ${money(d.cents)}`}, ${f === "overdue_invoices" ? "due" : "sent"} ${said(d.date)}`;

const DRAFT_RUN = "money-draft";
const asked = (i: NeedsItem) => !i.actions.some((a) => a.kind === "run" && a.run === DRAFT_RUN);

// Oldest first, by client. An item still open from last week is the same reminder, so it is brought up to date
// in place; one he closed this week does not come back until next week.
export function raise(f: Follow, list: Due[], now: Date): void {
  const week = monday(todayEastern(now));
  const by = new Map<string, Due[]>();
  for (const d of [...list].sort((a, b) => a.date.localeCompare(b.date))) by.set(keyOf(d.client), [...(by.get(keyOf(d.client)) ?? []), d]);
  const open = openFrom(f);
  const clientIn = (i: NeedsItem) => i.sourceRef.slice(0, -11);
  for (const i of open) if (!by.has(clientIn(i))) settleNeedsYou(f, i.sourceRef, nowEastern(now));
  for (const [key, dues] of by) {
    const [first] = dues;
    const total = dues.reduce((t, d) => t + (d.cents ?? 0), 0);
    const title = f === "overdue_invoices" ? `${first.client} is ${first.days} day${first.days === 1 ? "" : "s"} past due: ${money(total)}` : `No answer from ${first.client} for ${first.days} days: ${dues.length === 1 ? first.what : `${dues.length} estimates`}`;
    const detail = dues.map((d) => lineOf(f, d)).join("; ");
    const jobs = [...new Set(dues.map((d) => d.project).filter(Boolean))];
    const has = open.find((i) => clientIn(i) === key);
    if (has) {
      updateNeedsYou(has.id, { title, detail: asked(has) ? `${detail}. ${DRAFTED}` : detail });
      continue;
    }
    const ref = `${key}:${week}`;
    if (getDb().prepare("SELECT 1 FROM needs_you WHERE source = ? AND source_ref = ?").get(f, ref)) continue;
    addNeedsYou({ source: f, sourceLabel: LABEL[f], ref, title, detail, job: jobs.length === 1 ? jobs[0] : null, actions: [{ kind: "run", label: "Draft reply", run: DRAFT_RUN, josh: true }, { kind: "link", label: "Open in Money", href: `/money#${f}` }], at: nowEastern(now) });
  }
}
const DRAFTED = "The reminder is already written";

const tried: Partial<Record<Follow, number>> = {};
export const resetFollowupsForTest = (): void => {
  for (const k of Object.keys(tried)) delete tried[k as Follow];
};

// On the timer: once a day, after alert hours start, and again half an hour later if EZ Binder did not answer.
export async function followUpTick(now: Date = new Date()): Promise<void> {
  if (!featureOn("needs_you")) return;
  const today = todayEastern(now);
  if (nowEastern(now).slice(11, 16) < getAlertHours().start) return;
  for (const f of ["overdue_invoices", "estimate_followups"] as const) {
    if (!featureOn(f) || getSetting(`money_checked_${f}`) === today || now.getTime() - (tried[f] ?? 0) < 30 * 60_000) continue;
    tried[f] = now.getTime();
    try {
      await checkNow(f, now);
    } catch (e) {
      if (!(e instanceof ConnectorError || e instanceof SignInError)) throw e;
    }
  }
}

export async function checkNow(f: Follow, now: Date): Promise<void> {
  const today = todayEastern(now);
  const list = f === "overdue_invoices" ? overdueIn(await readTool<unknown>("list_open_receivables"), today) : unansweredIn(await sentEstimates(), today, estimateDays());
  const clean = list.map((d) => ({ ...d, client: maskNumbers(d.client), what: maskNumbers(d.what) })).sort((a, b) => a.date.localeCompare(b.date));
  setSetting(`money_${f}`, JSON.stringify(clean));
  setSetting(`money_checked_${f}`, today);
  raise(f, clean, now);
}
// The contract names the status filter but not its values. If "sent" is turned down, all are read and sorted here.
async function sentEstimates(): Promise<unknown> {
  try {
    return await readTool<unknown>("list_estimates", { status: "sent" });
  } catch (e) {
    if (!(e instanceof ConnectorError && e.refused)) throw e;
    return readTool<unknown>("list_estimates");
  }
}

// ---- Draft reply ------------------------------------------------------------------------------------------------

export function reminder(f: Follow, dues: Due[]): { subject: string; body: string } {
  const list = dues.map((d) => `- ${lineOf(f, d)}${d.project ? ` (${d.project})` : ""}`).join("\n");
  return f === "overdue_invoices"
    ? { subject: dues.length === 1 ? `${dues[0].what} is past due` : "Past due invoices", body: `Hi,\n\nThis is a reminder that ${dues.length === 1 ? "this invoice is" : "these invoices are"} past due:\n${list}\n\nPlease let me know when we can expect payment, or if you have any questions.\n\nThanks,` }
    : { subject: dues.length === 1 ? `Following up on ${dues[0].what.replace(/^Estimate/, "estimate")}` : "Following up on your estimates", body: `Hi,\n\nI wanted to follow up on ${dues.length === 1 ? "the estimate" : "the estimates"} I sent you:\n${list}\n\nDo you have any questions, or would you like to go ahead?\n\nThanks,` };
}

const ADDRESS = /^[a-z0-9._%+-]+@[a-z0-9-]+(\.[a-z0-9-]+)+$/;
const busy = new Set<number>();

export async function draftReminder(needsId: number, by: string): Promise<string> {
  if (by !== "josh") throw new SettingError("Only Josh can do that.");
  const item = getNeedsItem(needsId);
  if (!item || item.status !== "open" || !(item.source in LABEL)) throw new SettingError("That item is already closed.");
  if (busy.has(needsId)) throw new SettingError("It is being written.");
  busy.add(needsId);
  try {
    const f = item.source as Follow;
    const dues = read(f).filter((d) => keyOf(d.client) === item.sourceRef.slice(0, -11));
    if (!dues.length) throw new SettingError("EZ Binder no longer lists that one.");
    const { subject, body } = reminder(f, dues);
    const actions = item.actions.filter((a) => !(a.kind === "run" && a.run === DRAFT_RUN));
    const to = dues.map((d) => d.email).find((e) => ADDRESS.test(e)) ?? (await emailFor(dues[0].client));
    if (!to) {
      updateNeedsYou(needsId, { detail: `${item.detail}. ${DRAFTED}, but EZ Binder has no email address for this client, so copy it from here`, draft: body, actions: [...actions, linkTo({ to: "drafts" }), linkTo({ to: "ezbinder" })] });
      return "Written, but there is no email address for this client. Copy it from the item.";
    }
    try {
      await draftNew({ to, subject, body });
    } catch (e) {
      if (!(e instanceof GoogleError)) throw e;
      throw new SettingError(e.message);
    }
    updateNeedsYou(needsId, { detail: `${item.detail}. ${DRAFTED}: a draft is in Gmail, "${subject}". Read it and send it from there`, actions: [...actions, linkTo({ to: "drafts" })] });
    return "The draft is in Gmail. Nothing was sent.";
  } finally {
    busy.delete(needsId);
  }
}

// Only when EZ Binder has exactly one contact by that very name.
async function emailFor(client: string): Promise<string | null> {
  if (client.length < 2) return null;
  try {
    const hits = records(await readTool<unknown>("search_contacts", { query: client.slice(0, 80) })).filter((r) => {
      const names = [text(r, "name", "full_name", "display_name"), [text(r, "first_name"), text(r, "last_name")].join(" "), text(r, "company_name", "company")];
      return names.some((n) => keyOf(n) === keyOf(client));
    });
    const email = hits.length === 1 ? text(hits[0], "email").toLowerCase() : "";
    return ADDRESS.test(email) ? email : null;
  } catch (e) {
    if (e instanceof ConnectorError || e instanceof SignInError) return null;
    throw e;
  }
}
