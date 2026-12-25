import Link from "next/link";
import { featureOn } from "@/lib/assistant/features";
import { NAME } from "@/lib/personal/hand";
import { givenBy } from "@/lib/personal/hand-log";
import { span, upcomingTrips } from "@/lib/personal/trips";
import type { Role } from "@/lib/users";
import { whenLabel } from "@/lib/when";
import Press from "./Press";

const SAID = { done: "Done", skipped: "Skipped", back: "Taken back" } as const;

// On Home (CC18): confirmed trips, on every board, and what this person gave the other one.
export default function HomePersonal({ viewer }: { viewer: Role }) {
  const trips = featureOn("trips") ? upcomingTrips() : [];
  const given = featureOn("hand_over") ? givenBy(viewer) : [];
  return (
    <>
      {trips.length ? (
        <section className="card" data-testid="home-trips">
          <div className="gc-head">
            <h2>Trips</h2>
            <Link href="/trips" className="subtle">Open</Link>
          </div>
          {trips.map((t) => <div key={t.id}><b>{t.title}</b> · {span(t)}</div>)}
        </section>
      ) : null}
      {given.length ? (
        <section className="card" data-testid="home-given">
          <h2>Given to {NAME[given[0].taker]}</h2>
          {given.map((h) => (
            <div key={h.id} className="given-row" data-testid={`home-given-${h.kind}-${h.ref}`}>
              <span className="given-main">
                {h.title}
                <span className="subtle">{h.result ? `${SAID[h.result]} ${whenLabel(h.closedAt)}` : `Not done yet. Given ${whenLabel(h.at)}`}</span>
              </span>
              {h.result ? <Press what="hand-seen" fields={{ id: h.id }} testid={`hand-ok-${h.id}`}>OK</Press> : <Press what="take-back" fields={{ id: h.id }}>Take back</Press>}
            </div>
          ))}
        </section>
      ) : null}
    </>
  );
}
