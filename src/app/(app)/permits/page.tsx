import Link from "next/link";
import { redirect } from "next/navigation";
import { currentUser } from "@/lib/auth";
import { featureOn } from "@/lib/assistant/features";
import { listAssistantProblems } from "@/lib/assistant/problems";
import { dayLabel } from "@/lib/day/settings";
import { go } from "@/lib/links";
import { blockedCities } from "@/lib/permits/city";
import { trackerReady } from "@/lib/permits/sheet";
import { listPermits, onHold, permitsReadAt, type Permit } from "@/lib/permits/store";
import { whenLabel } from "@/lib/when";
import { cityAgainAction, readPermitsAction } from "./actions";

export const dynamic = "force-dynamic";

// Every open permit in the tracker (CC17 spec section 1), with what the city's public page says beside it.
export default function PermitsPage() {
  const user = currentUser();
  if (!user) redirect("/signin");
  if (!featureOn("permits")) redirect("/home");
  const list = listPermits();
  const read = permitsReadAt();
  const problem = listAssistantProblems().find((p) => p.key === "permits:sheet");
  const blocked = blockedCities();
  return (
    <div className="card">
      <div className="gc-head">
        <h1>Permits · <span data-testid="permits-count">{list.length}</span> open</h1>
        {trackerReady() ? <form action={readPermitsAction}><button className="btn ghost" type="submit" data-testid="permits-read">Read the tracker now</button></form> : null}
      </div>
      <p className="subtle">
        {trackerReady() ? (read ? `Tracker read ${whenLabel(read)}. ` : "The tracker has not been read yet. ") : <>Connect the permit tracker and choose its sheet in <Link href="/settings#jobs-day">Settings</Link>. </>}
        The tracker is the record. &ldquo;City says&rdquo; is a test: it reads the city&rsquo;s public page twice a day and never writes to the tracker.
      </p>
      {problem ? <p className="error" role="alert">{problem.reason}</p> : null}
      {list.map((p) => <PermitRow key={p.key} p={p} />)}
      {blocked.length ? (
        <div data-testid="cities-blocked">
          <h3>City sites that cannot be read</h3>
          {blocked.map((c) => (
            <form key={c.host} action={cityAgainAction} className="secret-row">
              <input type="hidden" name="host" value={c.host} />
              <span className="label">{c.host}<span className="subtle" style={{ display: "block", fontWeight: 400 }}>Not available: {c.why}. Found {whenLabel(c.at)}.</span></span>
              <button className="btn ghost" type="submit" data-testid={`city-again-${c.host}`}>Try again</button>
            </form>
          ))}
        </div>
      ) : null}
    </div>
  );
}

function PermitRow({ p }: { p: Permit }) {
  const hold = onHold(p);
  const facts = [p.stage && `Stage: ${p.stage}`, p.waitingOn && `Waiting on: ${p.waitingOn}`, p.nextAction && `Next: ${p.nextAction}`, p.due && `Due ${dayLabel(p.due)}`, p.expires && `Expires ${dayLabel(p.expires)}`].filter(Boolean);
  return (
    <div className="stop" data-testid={`permit-${p.key}`}>
      <span className="title">{[p.client, p.number].filter(Boolean).join(" · ") || p.address}</span>
      <span className="subtle">{p.address}</span>
      <span>{facts.join(" · ")}</span>
      {hold ? <strong className="error">Hold: {hold}</strong> : null}
      <span className="subtle" data-testid="city-says">
        City says: {p.cityStatus ? `${p.cityStatus}, ${whenLabel(p.cityAt)}` : ""}
        {p.cityNote ? `${p.cityStatus ? ". " : ""}${p.cityNote}` : p.cityStatus ? "" : p.link ? "not read yet" : "no city link in the tracker"}
      </span>
      {p.link ? <a href={go({ to: "permit", id: p.key })} target="_blank" rel="noreferrer" data-testid="permit-city">Open the city&rsquo;s page</a> : null}
    </div>
  );
}
