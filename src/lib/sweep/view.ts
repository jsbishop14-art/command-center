import { featureOn } from "@/lib/assistant/features";
import { go } from "@/lib/links";
import type { NeedsItem } from "@/lib/needs/store";
import { hasConnection, WORK_CALENDAR } from "@/lib/feeds/google";
import { mayWriteCalendar } from "@/lib/mail/calendar";
import { WORK_MAIL } from "@/lib/mail/read";
import { allowedAddress, maySendMail } from "@/lib/mail/send";
import { showKey } from "@/lib/texts/keys";
import { findItems, getItem, listChanges, needsOf } from "./items";
import { deliveryPerson } from "./land";
import { AUTO_AFTER, kindRecords } from "./learn";
import { reportRow } from "./report";
import { firstRunDone, reviewList } from "./run";
import { selfTest, TEST_COMMAND } from "./self-test";
import { autoSpamOn, listSpam, mayAutoSpam } from "./spam";
import { countsLine, label, lastSummary, summaryWords } from "./summary";

// What Settings, Home and the Summary screen show about the sweep. Home and Summary are Josh's only.

export function sweepSettings(now: Date = new Date()) {
  return {
    work: allowedAddress("summary"),
    receipt: allowedAddress("receipt"),
    person: deliveryPerson(),
    // A connection made before this build cannot send or add events until it is connected again.
    mail: !hasConnection(WORK_MAIL) ? "none" : maySendMail() ? "ready" : "again",
    calendar: !hasConnection({ kind: "calendar", slug: WORK_CALENDAR }) ? "none" : mayWriteCalendar() ? "ready" : "again",
    kinds: kindRecords(),
    autoAfter: AUTO_AFTER,
    autoSpam: { on: autoSpamOn(), ready: mayAutoSpam(now) },
    selfTests: (["text", "voicemail"] as const).map((k) => ({ kind: k, label: k === "text" ? "Report spam in Messages" : "Report spam voicemail", command: TEST_COMMAND[k], last: selfTest(k) })),
  } as const;
}
export type SweepSettingsView = ReturnType<typeof sweepSettings>;

export function homeSummary(): string | null {
  if (!featureOn("text_email_sweep") || !featureOn("text_approvals")) return null;
  const s = lastSummary();
  return s ? summaryWords(s, true).text : null;
}

// The last summary as Home's panel shows it: the items still open, numbered as in his text, each with its own
// buttons, and what was done for him. null while either switch is off.
export function summaryPanel(): { at: string; line: string; items: { label: string; needs: NeedsItem }[]; done: string[]; review: number } | null {
  if (!featureOn("text_email_sweep") || !featureOn("text_approvals")) return null;
  const s = lastSummary();
  if (!s) return { at: "", line: "", items: [], done: [], review: 0 };
  const of = findItems("summary_id = ?", s.id);
  const items = of
    .filter((i) => i.number !== null)
    .sort((a, b) => a.number! - b.number!)
    .flatMap((i) => {
      const needs = needsOf(i);
      return needs?.status === "open" ? [{ label: label(i), needs }] : [];
    });
  const { counts } = summaryWords(s, true);
  return { at: s.at, line: countsLine(counts), items, done: of.filter((i) => i.outcome).map((i) => i.outcome), review: counts.review };
}

export function summaryPage() {
  return {
    words: homeSummary(),
    approvalsOn: featureOn("text_approvals"),
    firstRunDone: firstRunDone(),
    review: reviewList().map((i) => ({ id: i.id, title: i.title, detail: i.detail, job: i.job, kind: i.kind, quote: i.data.quote, draft: i.draft })),
    changes: listChanges()
      .filter((c) => c.kind !== "reminder" || c.revertedAt || needsOf(getItem(c.itemId)!)?.status === "open")
      .slice(0, 50),
    spam: listSpam().filter((s) => s.state !== "wrong").map((s) => {
      const item = findItems("kind = 'spam' AND json_extract(data, '$.key') = ?", s.key).pop();
      const vm = item?.data.voicemail;
      const report = reportRow(vm ? "voicemail" : "text", vm ? String(vm) : s.key);
      const reported = report?.state === "reported" ? "Reported to Apple" : report?.why === "It was already deleted" ? "Already deleted on your devices" : null;
      return { ...s, number: showKey(s.key), reported, href: reported ? null : go(vm ? { to: "voicemail", id: vm } : { to: "text", id: s.key }) };
    }),
  };
}
