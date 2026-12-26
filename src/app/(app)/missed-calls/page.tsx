import { notFound, redirect } from "next/navigation";
import { currentUser } from "@/lib/auth";
import { featureOn } from "@/lib/assistant/features";
import { mayUseTexts, missedCallsView } from "@/lib/texts/view";
import CallRows from "@/components/texts/CallRows";

export const dynamic = "force-dynamic";

// Missed calls (CC14 spec section 1): who to call back. Josh only, like Texts.
export default async function MissedCallsPage() {
  const user = currentUser();
  if (!user) redirect("/signin");
  if (!mayUseTexts(user.role)) notFound();
  if (!featureOn("missed_calls") && !featureOn("voicemail")) redirect("/home");
  const calls = await missedCallsView();
  return (
    <div className="card">
      <h1>Missed calls</h1>
      <p className="subtle">{featureOn("voicemail") ? "Calls and voicemails from" : "From"} the last 14 days. Calling or texting back takes a number off the list.</p>
      <div data-testid="missed-calls">
        {calls.length === 0 ? <p data-testid="calls-empty">Nobody to call back.</p> : null}
        <CallRows calls={calls} />
      </div>
    </div>
  );
}
