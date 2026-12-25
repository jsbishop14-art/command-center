import Link from "next/link";
import { redirect } from "next/navigation";
import Press from "@/components/personal/Press";
import { featureOn } from "@/lib/assistant/features";
import { currentUser } from "@/lib/auth";
import { go } from "@/lib/links";
import { sharedLists } from "@/lib/personal/lists";
import { KIND_LABEL, PACKING, partName, partWhen, span, suggestedTrips, upcomingTrips, type Trip } from "@/lib/personal/trips";

export const dynamic = "force-dynamic";

// Trips (CC18 spec section 1). Both logins see confirmed ones. A suggestion comes from Josh's mailbox, so only
// he sees it and says whether it is his.
export default function TripsPage() {
  const user = currentUser();
  if (!user) redirect("/signin");
  if (!featureOn("trips")) redirect("/home");
  const mine = user.role === "josh";
  const asked = mine ? suggestedTrips() : [];
  const trips = upcomingTrips();
  const lists = featureOn("shared_lists") ? new Set(sharedLists().map((l) => l.id)) : null;
  return (
    <div className="card">
      <h1>Trips</h1>
      <p className="subtle">Made from confirmation emails when the sweep runs. Check the times with the airline before you leave.</p>
      {asked.map((t) => (
        <section key={t.id} className="trip asked" data-testid={`trip-asked-${t.id}`}>
          <h2>Is this your trip? {t.title}, {span(t)}</h2>
          <Parts t={t} mine />
          <div className="press">
            <Press what="trip-mine" fields={{ id: t.id }} kind="accent" testid={`trip-mine-${t.id}`}>It is mine</Press>
            <Press what="trip-not-mine" fields={{ id: t.id }} testid={`trip-not-mine-${t.id}`}>Not mine</Press>
          </div>
        </section>
      ))}
      {trips.length || asked.length ? null : <p data-testid="trips-none">No trips ahead.</p>}
      {trips.map((t) => (
        <section key={t.id} className="trip" data-testid={`trip-${t.id}`}>
          <h2>{t.title}, {span(t)}</h2>
          <Parts t={t} mine={mine} />
          <div className="press">
            {lists === null ? null : t.listId && lists.has(t.listId) ? (
              <Link className="btn ghost" href={`/lists?l=${t.listId}`} data-testid={`trip-list-${t.id}`}>Open the packing list</Link>
            ) : (
              <>
                <span>Add a packing list:</span>
                {Object.entries(PACKING).map(([k, p]) => <Press key={k} what="trip-packing" fields={{ id: t.id, list: k }} testid={`trip-pack-${k}-${t.id}`}>{p.label}</Press>)}
              </>
            )}
          </div>
          {mine ? <div className="press"><Press what="trip-not-mine" fields={{ id: t.id }} testid={`trip-not-mine-${t.id}`} sure="Take the whole trip away? It will not come back.">Not mine</Press></div> : null}
        </section>
      ))}
    </div>
  );
}

function Parts({ t, mine }: { t: Trip; mine: boolean }) {
  return (
    <>
      {t.parts.filter((p) => p.state !== "removed").map((p) => (
        <div key={p.id} className={`trip-part${p.state === "cancelled" ? " gone" : ""}`} data-testid={`trip-part-${p.id}`}>
          <span className="kb-chip">{KIND_LABEL[p.kind]}</span>
          <div className="personal-main">
            <b>{partName(p)}{p.state === "cancelled" ? " (cancelled)" : ""}</b>
            <span>{partWhen(p)}</span>
            {p.code ? <span>Confirmation <b className="mono">{p.code}</b></span> : null}
            {p.address ? <a href={go({ to: "place", id: p.id })} target="_blank" rel="noreferrer">{p.address}</a> : null}
            {p.traveler ? <span className="subtle">{p.traveler}</span> : null}
          </div>
          {mine && p.state === "booked" ? (
            <div className="press">
              {p.box === "gmail" ? <a className="btn ghost" href={go({ to: "mail", id: p.mailId })} target="_blank" rel="noreferrer">Open the email</a> : null}
              {t.parts.filter((x) => x.state === "booked").length > 1 ? <Press what="trip-part-remove" fields={{ id: p.id }} testid={`trip-part-remove-${p.id}`}>Not part of this trip</Press> : null}
            </div>
          ) : null}
        </div>
      ))}
    </>
  );
}
