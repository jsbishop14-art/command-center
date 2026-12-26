import { Suspense } from "react";
import Panel from "@/components/Panel";
import NeedsItemRow from "@/components/assistant/NeedsItemRow";
import BriefSections from "@/components/day/BriefSections";
import LookupForm from "@/components/phone/LookupForm";
import CallRows from "@/components/texts/CallRows";
import { featureOn } from "@/lib/assistant/features";
import type { Board } from "@/lib/boards";
import { briefReady, morningBrief } from "@/lib/day/briefs";
import { clock, getDay, USES_DAY_SCREEN } from "@/lib/day/settings";
import { gmailConnected } from "@/lib/feeds/gmail";
import { awaitingItems, inboxNotes } from "@/lib/feeds/inbox-view";
import { nowEastern, todayEastern } from "@/lib/kanban/time";
import { go } from "@/lib/links";
import { snoozeDefault } from "@/lib/needs/view";
import { summaryPanel } from "@/lib/sweep/view";
import { mayUseTexts, missedCallsCount, missedCallsView } from "@/lib/texts/view";
import type { Role } from "@/lib/users";
import { whenLabel } from "@/lib/when";
import AwaitingReply from "./AwaitingReply";
import InboxNotes from "./InboxNotes";

const Count = ({ n }: { n: number }) => (n ? <span className="pill-count">{n}</span> : null);

async function Calls() {
  const calls = await missedCallsView();
  return calls.length ? <CallRows calls={calls} /> : <p>Nobody to call back.</p>;
}

// The buttons under the greeting (CC20). Each opens a panel over Home with the item's own working buttons and
// a link to its full screen. One whose feature is off is left out. The last summary and the missed calls are
// made from Josh's messages, so they are there only for him and only on his own board.
export default function Pills({ viewer, board, now }: { viewer: Role; board: Board; now: Date }) {
  const his = mayUseTexts(viewer) && board === "josh";
  const summary = his ? summaryPanel() : null;
  const notes = inboxNotes();
  const awaiting = awaitingItems(new Date(nowEastern(now)));
  const calls = his && (featureOn("missed_calls") || featureOn("voicemail")) ? missedCallsCount() : null;
  const until = snoozeDefault(now);
  const briefOn = featureOn("morning_brief");
  const ready = briefOn && briefReady(now);
  const brief = ready ? morningBrief(board === "bishops" ? viewer : board, viewer, now, board === "josh" ? viewer : null) : [];
  const today = new Date(`${todayEastern(now)}T12:00:00Z`).toLocaleDateString("en-US", { weekday: "long", month: "long", day: "numeric", timeZone: "UTC" });
  return (
    <div className="pills" role="group" aria-label="Look at">
      {summary ? (
        <Panel className="pill" testid="pill-summary" button="Last summary" title="Last summary" note={summary.at ? `${whenLabel(summary.at)}. ${summary.line}.` : "Nothing new has come in yet."} foot={{ label: "Open Summary", href: "/summary" }}>
          {summary.items.map((i) => <NeedsItemRow key={i.needs.id} item={i.needs} number={i.label} snoozeDefault={until} />)}
          {summary.done.length ? (
            <div className="brief-part">
              <h3>Done for you</h3>
              <ul>{summary.done.map((d, n) => <li key={n}>{d}</li>)}</ul>
            </div>
          ) : null}
          {summary.review ? <p>Your 60-day review list is on Summary. Nothing on it is done until you approve it.</p> : null}
        </Panel>
      ) : null}
      <Panel className="pill" testid="pill-inbox" button={<>Inbox notes<Count n={notes.length} /></>} title="Inbox notes" note={notes.length ? `${notes.length} note${notes.length === 1 ? "" : "s"}. Nothing becomes a card until you confirm it.` : undefined} foot={{ label: "Open Inbox", href: "/inbox" }}>
        <InboxNotes notes={notes} />
      </Panel>
      {briefOn ? (
        <Panel className="pill" testid="pill-brief" button="Morning brief" title="Morning brief" note={today} foot={USES_DAY_SCREEN.some(featureOn) ? { label: "Open Day", href: "/day" } : undefined}>
          {brief.length ? <BriefSections sections={brief} /> : <p>{ready ? "Nothing to say today." : `It is ready at ${clock(getDay().morningAt)}.`}</p>}
        </Panel>
      ) : null}
      <Panel className="pill" testid="pill-awaiting" button={<>Awaiting reply<Count n={awaiting.length} /></>} title="Awaiting reply" note={awaiting.length ? `${awaiting.length} email${awaiting.length === 1 ? "" : "s"} you sent that nobody has answered. Nudge writes a Gmail draft. It never sends.` : undefined} foot={{ label: "Open Awaiting reply", href: "/awaiting" }}>
        <AwaitingReply items={awaiting} gmailConnected={gmailConnected()} draftsHref={viewer === "josh" ? go({ to: "drafts" }) : null} />
      </Panel>
      {calls !== null ? (
        <Panel className="pill desk-only" testid="pill-calls" button={<>Missed calls<Count n={calls} /></>} title="Missed calls" note={`${calls} to call back, from the last 14 days.`} foot={{ label: "Open Missed calls", href: "/missed-calls" }}>
          {/* Read from this Mac after the rest of Home is on screen, so Home itself never waits. */}
          <Suspense fallback={<p className="subtle">Reading…</p>}><Calls /></Suspense>
        </Panel>
      ) : null}
      <Panel className="pill desk-only" testid="pill-lookup" button="Look up a number" title="Look up a number" note="See who a number belongs to before you call back." foot={{ label: "Open Phone lookup", href: "/phone" }}>
        <LookupForm />
      </Panel>
    </div>
  );
}
