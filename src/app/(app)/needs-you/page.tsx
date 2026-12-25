import { redirect } from "next/navigation";
import { currentUser } from "@/lib/auth";
import { getBoard } from "@/lib/prefs";
import { featureOn } from "@/lib/assistant/features";
import { listNeedsYou, listSnoozed, searchHistory } from "@/lib/needs/store";
import { snoozeDefault } from "@/lib/needs/view";
import { whenLabel } from "@/lib/when";
import NeedsItemRow from "@/components/assistant/NeedsItemRow";

export const dynamic = "force-dynamic";

// Needs you (CC13 spec section 2): everything waiting on you for the chosen board, what is snoozed,
// and a searchable history. The board is the one picked in the top bar.
export default function NeedsYouPage({ searchParams }: { searchParams: { q?: string | string[] } }) {
  const user = currentUser();
  if (!user) redirect("/signin");
  if (!featureOn("needs_you")) redirect("/home");
  const board = getBoard(user.id, user.role);
  const q = typeof searchParams.q === "string" ? searchParams.q : "";
  const open = listNeedsYou(board, new Date(), user.role);
  const snoozed = listSnoozed(board, new Date(), user.role);
  const history = searchHistory(board, q, user.role);
  const until = snoozeDefault();
  return (
    <>
      <div className="card">
        <h1>Needs you</h1>
        <p className="subtle">
          Everything waiting on you, pinned first, then oldest first. An item leaves when you finish it, skip it or snooze it.
        </p>
        <div data-testid="needs-open">
          {open.length === 0 ? <p data-testid="needs-empty">Nothing needs you on this board.</p> : null}
          {open.map((i) => (
            <NeedsItemRow key={i.id} item={i} snoozeDefault={until} />
          ))}
        </div>
      </div>
      {snoozed.length > 0 ? (
        <div className="card" data-testid="needs-snoozed">
          <h2>Snoozed</h2>
          {snoozed.map((i) => (
            <NeedsItemRow key={i.id} item={i} snoozeDefault={until} />
          ))}
        </div>
      ) : null}
      <div className="card">
        <h2>History</h2>
        <form method="get" className="secret-row" role="search">
          <input type="search" name="q" defaultValue={q} aria-label="Search history" placeholder="Search history" data-testid="needs-search" />
          <button className="btn ghost" type="submit">Search</button>
        </form>
        <div className="problems-list" data-testid="needs-history">
          {history.length === 0 ? <p className="subtle">{q ? "Nothing in the history matches." : "Nothing finished or skipped yet."}</p> : null}
          {history.map((i) => (
            <div key={i.id} className="row">
              <div>{i.title}</div>
              <div className="subtle">
                {i.sourceLabel}
                {i.job ? ` · ${i.job}` : ""} · {i.status} {whenLabel(i.closedAt)}
                {i.closedBy === "app" ? " by Command Center" : ` by ${i.closedBy}`}
              </div>
            </div>
          ))}
        </div>
      </div>
    </>
  );
}
