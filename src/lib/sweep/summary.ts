import { getDb } from "@/lib/db";
import { nowEastern, todayEastern } from "@/lib/kanban/time";
import { featureOn } from "@/lib/assistant/features";
import { outside, withoutLinks } from "@/lib/links";
import { clearProblem, raiseProblem } from "@/lib/assistant/problems";
import { alertsAllowed, getSweepSchedule, weekdayOf } from "@/lib/assistant/settings";
import { recapLines } from "@/lib/day/briefs";
import { GoogleError } from "@/lib/mail/api";
import { allowedAddress, MailRefused, maySendMail, sendMail } from "@/lib/mail/send";
import { sendToSelf } from "@/lib/texts/send";
import { myKey } from "@/lib/texts/settings";
import { whenLabel } from "@/lib/when";
import { findItems, needsOf, type SweepItem } from "./items";

// The summary after each run (CC15 spec section 1): a text to himself, an email to his own work address,
// and Home. Counts first, then numbered items. Nothing new means no summary.

export const TEXT_ITEMS = 10;
export const HELP = 'Reply 1 2 4 to send. "3 edit: new text" to change. "5 skip" to drop. "J6" reports spam.';

export type Counts = { need: number; spam: number; done: number; auto: number; review: number };
type State = "off" | "waiting" | "sending" | "sent" | "failed";
export type Summary = { id: number; at: string; counts: Counts; recap: number; textState: State; textAt: string | null; emailState: State; emailAt: string | null };
type Row = Omit<Summary, "counts"> & { counts: string };

const read = (sql: string, ...a: unknown[]): Summary[] =>
  (getDb().prepare(`SELECT id, at, counts, recap, text_state AS textState, text_at AS textAt, email_state AS emailState, email_at AS emailAt FROM sweep_summaries ${sql}`).all(...a) as Row[]).map((r) => ({ ...r, counts: JSON.parse(r.counts) as Counts }));

export const lastSummary = (): Summary | null => read("ORDER BY id DESC LIMIT 1")[0] ?? null;
// The first summary he was texted: before it nothing he texts himself can be a command.
export const firstTexted = (): Summary | null => read("WHERE text_state = 'sent' ORDER BY id LIMIT 1")[0] ?? null;

const AUTO_SENT = "Sent by itself";
export const autoSentLine = (i: SweepItem, words: string) => `${AUTO_SENT} to ${i.data.name}: "${words}"`;

// Makes the summary for everything that landed since the last one. Returns null when there is nothing.
export function makeSummary(now: Date, review = 0): Summary | null {
  const items = findItems("state = 'landed' AND summary_id IS NULL");
  if (!featureOn("text_approvals")) {
    // Not news any more by the time he switches the summary on.
    getDb().prepare("UPDATE sweep_items SET summary_id = 0 WHERE state = 'landed' AND summary_id IS NULL").run();
    return null;
  }
  const open = items.filter((i) => i.number !== null && needsOf(i)?.status === "open");
  const said = items.filter((i) => i.outcome);
  const counts: Counts = {
    need: open.filter((i) => i.kind !== "spam").length,
    spam: open.filter((i) => i.kind === "spam").length,
    auto: said.filter((i) => i.outcome.startsWith(AUTO_SENT)).length,
    done: said.filter((i) => !i.outcome.startsWith(AUTO_SENT)).length,
    review,
  };
  // The last sweep of the day carries the daily recap, once, even when nothing else is new (CC17).
  const recap = recapDue(now) && recapLines(now).length > 0;
  if (!recap && Object.values(counts).every((n) => n === 0)) return null;
  const address = allowedAddress("summary");
  if (address && !maySendMail()) {
    raiseProblem({ key: "sweep:mail", label: "Summary by email", reason: "Gmail has not given Command Center permission to send the summary. Disconnect and connect Gmail again in Settings.", linkHref: "/settings#accounts", linkLabel: "Open Settings" });
  }
  const id = getDb().transaction(() => {
    const r = getDb()
      .prepare("INSERT INTO sweep_summaries (at, counts, recap, text_state, email_state) VALUES (?, ?, ?, ?, ?)")
      .run(nowEastern(now), JSON.stringify(counts), recap ? 1 : 0, myKey() ? "waiting" : "off", address && maySendMail() ? "waiting" : "off");
    const mark = getDb().prepare("UPDATE sweep_items SET summary_id = ? WHERE id = ?");
    for (const i of items) mark.run(r.lastInsertRowid, i.id);
    return Number(r.lastInsertRowid);
  })();
  return read("WHERE id = ?", id)[0];
}

function recapDue(now: Date): boolean {
  if (!featureOn("daily_recap") || !featureOn("sweep_schedule")) return false;
  const [today, time] = [todayEastern(now), nowEastern(now).slice(11, 16)];
  const { days, times } = getSweepSchedule();
  if (!days.includes(weekdayOf(today)) || time < times[times.length - 1]) return false;
  return !getDb().prepare("SELECT 1 FROM sweep_summaries WHERE recap = 1 AND substr(at, 1, 10) = ?").get(today);
}

// ---- Words --------------------------------------------------------------------------------------------------

const plural = (n: number, one: string, many: string) => (n ? `${n} ${n === 1 ? one : many}` : "");
export function countsLine(c: Counts): string {
  return (
    [
      plural(c.need, "needs you", "need you"),
      plural(c.spam, "likely spam", "likely spam"),
      plural(c.auto, "reply sent by itself", "replies sent by themselves"),
      plural(c.done, "done for you", "done for you"),
      plural(c.review, "on your 60-day review list", "on your 60-day review list"),
    ]
      .filter(Boolean)
      .join(", ") || "Everything in it is handled"
  );
}

const clip = (s: string, n: number) => (s.length > n ? `${s.slice(0, n - 1)}…` : s);

// The links of an item, each whole and on its own line. A thread in the app is left out when answering the
// summary with the number is all there is to do.
function linkLines(i: SweepItem): string {
  const needs = needsOf(i);
  const bySending = !!needs?.draft && !!i.draft && i.channel === "text" && i.kind !== "extra";
  const hrefs = needs?.status === "open" ? needs.actions.flatMap((a) => (a.kind === "link" && !(bySending && a.href.startsWith("/texts")) ? [a.href] : [])) : (i.data.go ?? []);
  return [...new Set(hrefs.map(outside).filter(Boolean))].map((l) => `\n${l}`).join("");
}
export const label = (i: SweepItem) => `${i.kind === "spam" ? "J" : ""}${i.number}`;

function itemLines(i: SweepItem, full: boolean): string {
  const needs = needsOf(i)!;
  const head = `${label(i)}. ${clip(withoutLinks(needs.title), full ? 400 : 140)}${i.job ? ` (${i.job})` : ""}`;
  const draft = needs.draft && i.draft && i.kind !== "extra" ? `\n   Reply: "${clip(needs.draft, full ? 4000 : 220)}"` : "";
  const detail = needs.detail && (full || !draft) ? `\n   ${clip(withoutLinks(needs.detail), full ? 1000 : 120)}` : "";
  return head + draft + detail + linkLines(i);
}

// Put together from the items as they are now, so one he already closed in the app is not offered.
// The text holds fewer items rather than half a one, so a link is never cut short.
export function summaryWords(s: Summary, full: boolean): { text: string; counts: Counts } {
  let most = TEXT_ITEMS;
  let w = wordsWith(s, full, most);
  while (!full && w.text.length > MOST_CHARS && most > 1) w = wordsWith(s, full, --most);
  return w;
}
const MOST_CHARS = 4000;
function wordsWith(s: Summary, full: boolean, most: number): { text: string; counts: Counts } {
  const items = findItems("summary_id = ?", s.id);
  const open = items.filter((i) => i.number !== null && needsOf(i)?.status === "open").sort((a, b) => a.number! - b.number!);
  const said = items.filter((i) => i.outcome);
  const counts: Counts = { ...s.counts, need: open.filter((i) => i.kind !== "spam").length, spam: open.filter((i) => i.kind === "spam").length };
  const shown = full ? open : open.slice(0, most);
  const doneShown = full ? said : said.slice(0, Math.min(5, most));
  const nothing = Object.values(counts).every((n) => n === 0);
  const recap = s.recap ? recapLines(new Date(s.at)) : [];
  const text = [
    `Command Center, ${whenLabel(s.at)}: ${s.recap && nothing ? "nothing new" : countsLine(counts)}.`,
    counts.review ? `Your 60-day review list is ready. Nothing on it is done until you approve it in Command Center, Summary.` : "",
    ...shown.map((i) => itemLines(i, full)),
    open.length > shown.length ? `and ${open.length - shown.length} more in Command Center` : "",
    doneShown.length ? `Done for you:\n${doneShown.map((d) => `- ${clip(withoutLinks(d.outcome), full ? 1000 : 140)}${linkLines(d)}`).join("\n")}` : "",
    said.length > doneShown.length ? `and ${said.length - doneShown.length} more done, in Command Center` : "",
    ...(recap.length ? ["Daily recap", ...recap] : []),
    s.recap && open.length === 0 ? "" : full ? "Answer the text, or use Needs you in Command Center." : HELP,
  ];
  return { text: text.filter(Boolean).join("\n"), counts };
}

// ---- Sending ------------------------------------------------------------------------------------------------

// Called after a run and by the timer. A text waits for alert hours; the email does not. Each is marked
// before it goes, so a crash can lose one but never repeat one.
const g = globalThis as unknown as { __ccSummaryBusy?: boolean };
export async function sendSummaries(now: Date = new Date()): Promise<void> {
  if (!featureOn("text_approvals") || g.__ccSummaryBusy) return;
  g.__ccSummaryBusy = true;
  try {
    for (const s of read("WHERE text_state = 'waiting' OR email_state = 'waiting' ORDER BY id")) {
      const claim = (what: "text" | "email", state: State) =>
        getDb().prepare(`UPDATE sweep_summaries SET ${what}_state = ?, ${what}_at = ? WHERE id = ?`).run(state, nowEastern(now), s.id);
      const nothingLeft = (c: Counts) => Object.values(c).every((n) => n === 0);
      if (s.textState === "waiting" && alertsAllowed(now)) {
        const w = summaryWords(s, false);
        if (nothingLeft(w.counts) && !s.recap) claim("text", "off");
        else {
          claim("text", "sending");
          const state = await sendToSelf(w.text, now, "summary");
          // Not confirmed counts as sent: he may well have it, and his answers must then count.
          claim("text", state === "failed" || state === null ? "failed" : "sent");
        }
      }
      if (s.emailState === "waiting") {
        const w = summaryWords(s, true);
        claim("email", "sending");
        try {
          await sendMail({ kind: "summary", to: allowedAddress("summary"), subject: `Command Center summary: ${s.recap && nothingLeft(w.counts) ? "daily recap" : countsLine(w.counts)}`, body: w.text });
          claim("email", "sent");
          clearProblem("sweep:mail");
        } catch (e) {
          if (!(e instanceof GoogleError || e instanceof MailRefused)) throw e;
          claim("email", "failed");
          raiseProblem({ key: "sweep:mail", label: "Summary by email", reason: `The summary was not emailed. ${e.message}`, linkHref: "/settings#accounts", linkLabel: "Open Settings" });
        }
      }
    }
  } finally {
    g.__ccSummaryBusy = false;
  }
}
