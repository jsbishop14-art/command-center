import { featureOn } from "@/lib/assistant/features";
import { hasConnection, WORK_CALENDAR } from "@/lib/feeds/google";
import { mayWriteCalendar } from "@/lib/mail/calendar";
import { WORK_MAIL } from "@/lib/mail/read";
import { allowedAddress, maySendMail } from "@/lib/mail/send";
import { showKey } from "@/lib/texts/keys";
import { getItem, listChanges, needsOf } from "./items";
import { deliveryPerson } from "./land";
import { AUTO_AFTER, kindRecords } from "./learn";
import { firstRunDone, reviewList } from "./run";
import { autoSpamOn, listSpam, mayAutoSpam } from "./spam";
import { lastSummary, summaryWords } from "./summary";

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
  } as const;
}
export type SweepSettingsView = ReturnType<typeof sweepSettings>;

export function homeSummary(): string | null {
  if (!featureOn("text_email_sweep") || !featureOn("text_approvals")) return null;
  const s = lastSummary();
  return s ? summaryWords(s, true).text : null;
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
    spam: listSpam().filter((s) => s.state !== "wrong").map((s) => ({ ...s, number: showKey(s.key) })),
  };
}
