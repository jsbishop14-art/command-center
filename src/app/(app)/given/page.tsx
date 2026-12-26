import { redirect } from "next/navigation";
import Press from "@/components/personal/Press";
import { featureOn } from "@/lib/assistant/features";
import { currentUser } from "@/lib/auth";
import { NAME } from "@/lib/personal/hand";
import { givenBy } from "@/lib/personal/hand-log";
import { whenLabel } from "@/lib/when";

export const dynamic = "force-dynamic";

const SAID = { done: "Done", skipped: "Skipped", back: "Taken back" } as const;

// Handed over (CC18, a tab of its own since CC20): what this person gave the other one, and how it ended.
export default function GivenPage() {
  const user = currentUser();
  if (!user) redirect("/signin");
  if (!featureOn("hand_over")) redirect("/home");
  const given = givenBy(user.role);
  return (
    <div className="card" data-testid="given">
      <h1>Handed over</h1>
      <p className="subtle">What you gave {NAME[user.role === "josh" ? "christine" : "josh"]}. It stays here until it is done and you press OK, or you take it back.</p>
      {given.length === 0 ? <p data-testid="given-none">Nothing handed over.</p> : null}
      {given.map((h) => (
        <div key={h.id} className="given-row" data-testid={`given-${h.kind}-${h.ref}`}>
          <span className="given-main">
            {h.title}
            <span className="subtle">{h.result ? `${SAID[h.result]} ${whenLabel(h.closedAt)}` : `Not done yet. Given ${whenLabel(h.at)}`}</span>
          </span>
          {h.result ? <Press what="hand-seen" fields={{ id: h.id }} testid={`hand-ok-${h.id}`}>OK</Press> : <Press what="take-back" fields={{ id: h.id }}>Take back</Press>}
        </div>
      ))}
    </div>
  );
}
