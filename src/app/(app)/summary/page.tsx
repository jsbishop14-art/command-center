import Link from "next/link";
import { notFound, redirect } from "next/navigation";
import { currentUser } from "@/lib/auth";
import { featureOn } from "@/lib/assistant/features";
import { summaryPage } from "@/lib/sweep/view";
import { mayUseTexts } from "@/lib/texts/view";
import { whenLabel } from "@/lib/when";
import SummaryButton from "@/components/sweep/SummaryButton";

export const dynamic = "force-dynamic";

// Summary (CC15 spec section 1): the last summary, the first run's review list, what the sweep changed
// with Revert, and the numbers hidden as spam. Made from Josh's messages, so it is his alone.
export default function SummaryPage() {
  const user = currentUser();
  if (!user) redirect("/signin");
  if (!mayUseTexts(user.role)) notFound();
  if (!featureOn("text_email_sweep")) redirect("/home");
  const v = summaryPage();
  return (
    <>
      <div className="card" data-testid="summary-last">
        <h1>Summary</h1>
        {v.words ? (
          <>
            <pre className="summary-words">{v.words}</pre>
            <p><Link href="/needs-you">Open Needs you</Link></p>
          </>
        ) : (
          <p className="subtle">
            {!v.approvalsOn ? "The summary is off in Settings. What the sweep finds is still on Needs you." : v.firstRunDone ? "Nothing new has come in since the sweep started." : "The sweep has not run yet."}
          </p>
        )}
      </div>

      {v.review.length ? (
        <div className="card" id="review" data-testid="review-list">
          <h2>Review list · {v.review.length}</h2>
          <p className="subtle">From the last 60 days. Nothing here is done until you approve it. Approving never sends a reply: drafts wait on Needs you.</p>
          <div className="needs-actions">
            <SummaryButton what="approve-all" accent>Approve all</SummaryButton>
            <SummaryButton what="drop-all">Drop all</SummaryButton>
          </div>
          {v.review.map((i) => (
            <div key={i.id} className="needs-row" data-testid={`review-${i.id}`}>
              <div className="needs-main">
                <div className="title">{i.title}</div>
                {i.detail ? <div>{i.detail}</div> : null}
                {i.quote ? <blockquote className="needs-quote">{i.quote}</blockquote> : null}
                {i.draft ? <div className="subtle">Draft reply: {i.draft}</div> : null}
                {i.job ? <div className="subtle">{i.job}</div> : null}
              </div>
              <div className="needs-actions">
                <SummaryButton what="approve" id={i.id} accent>Approve</SummaryButton>
                <SummaryButton what="drop" id={i.id}>Drop</SummaryButton>
              </div>
            </div>
          ))}
        </div>
      ) : null}

      <div className="card" data-testid="sweep-changes">
        <h2>Changed for you</h2>
        {v.changes.length === 0 ? <p className="subtle">No calendar, card or reminder changes yet.</p> : null}
        {v.changes.map((c) => (
          <div key={c.id} className="needs-row" data-testid={`change-${c.kind}`}>
            <div className="needs-main">
              <div className="title">{c.label}</div>
              <div className="subtle">{[c.note, whenLabel(c.at)].filter(Boolean).join(" · ")}</div>
            </div>
            <div className="needs-actions">
              {c.revertedAt ? <span className="subtle">Reverted</span> : <SummaryButton what="revert" id={c.id}>Revert</SummaryButton>}
            </div>
          </div>
        ))}
      </div>

      {v.spam.length ? (
        <div className="card" data-testid="spam-list">
          <h2>Hidden as spam</h2>
          <p className="subtle">These numbers are off Texts and Missed calls. Command Center deletes nothing itself. Where it could not report one to Apple, the link opens it so you can.</p>
          {v.spam.map((s) => (
            <div key={s.key} className="needs-row" data-testid={`spam-${s.key}`}>
              <div className="needs-main">
                <div className="title">{s.number}</div>
                <div className="subtle">{s.state === "likely" ? "Likely spam, waiting for you" : `Confirmed${s.decidedBy === "app" ? " by itself" : ""}`} · {whenLabel(s.foundAt)}{s.reported ? ` · ${s.reported}` : ""}</div>
              </div>
              <div className="needs-actions">{s.href ? <a className="btn ghost" href={s.href} target="_blank" rel="noreferrer">Report it on your iPhone</a> : null}<SummaryButton what="not-spam" k={s.key}>Not spam</SummaryButton></div>
            </div>
          ))}
        </div>
      ) : null}
    </>
  );
}
