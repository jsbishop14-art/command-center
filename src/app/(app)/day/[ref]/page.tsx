import Link from "next/link";
import { redirect } from "next/navigation";
import { currentUser } from "@/lib/auth";
import { featureOn } from "@/lib/assistant/features";
import { prepBrief } from "@/lib/day/facts";
import { timeOf } from "@/lib/day/plan";
import { dayLabel } from "@/lib/day/settings";
import { go } from "@/lib/links";
import { whenLabel } from "@/lib/when";

export const dynamic = "force-dynamic";

function Part({ title, testid, children }: { title: string; testid: string; children: React.ReactNode }) {
  return (
    <section className="brief-part" data-testid={testid}>
      <h3>{title}</h3>
      {children}
    </section>
  );
}
const List = ({ items }: { items: string[] }) => <ul>{items.map((t, i) => <li key={i}>{t}</li>)}</ul>;

// The prep brief for one meeting or site visit (CC17 spec section 2). A part with nothing in it is left out.
// Messages, money and promises are Josh's alone.
export default async function PrepPage({ params }: { params: { ref: string } }) {
  const user = currentUser();
  if (!user) redirect("/signin");
  if (!featureOn("prep_brief")) redirect("/day");
  const p = await prepBrief(params.ref, user.role);
  if (!p) {
    return (
      <div className="card" data-testid="prep-gone">
        <h1>No longer on the calendar</h1>
        <p>This appointment was moved, taken off or is over. <Link href="/day">Open the day</Link></p>
      </div>
    );
  }
  const s = p.stop;
  return (
    <div className="card" data-testid="prep">
      <p className="subtle"><Link href={`/day?d=${s.date}`}>Back to the day</Link></p>
      <h1>{s.title}</h1>
      <p>{dayLabel(s.date)}, {timeOf(s.start)} to {timeOf(s.end)}</p>
      {p.who.length ? <Part title="Who" testid="prep-who">{p.who.join(", ")}</Part> : null}
      {s.address || s.place ? (
        <Part title="Where" testid="prep-where">
          {s.address || s.place} {s.address ? <a href={go({ to: "map", id: s.ref })} target="_blank" rel="noreferrer">Open in Maps</a> : null}
        </Part>
      ) : null}
      {p.job ? (
        <Part title="Job" testid="prep-job">
          {[p.job.name, p.job.number].filter(Boolean).join(" · ")} <a href={go({ to: "job", id: p.job.id })} target="_blank" rel="noreferrer">Open in EZ Binder</a>
        </Part>
      ) : null}
      {p.messages?.some((t) => t.lines.length || t.problem) ? (
        <Part title="Last messages" testid="prep-messages">
          {p.messages.map((t) => (
            <div key={t.key}>
              <Link href={`/texts?t=${encodeURIComponent(t.key)}`}>{t.name}</Link>
              {t.problem ? <span className="subtle"> {t.problem}</span> : <List items={t.lines.map((l) => `${l.mine ? "You" : t.name}: ${l.text} (${whenLabel(l.at)})`)} />}
            </div>
          ))}
        </Part>
      ) : null}
      {p.promises?.length ? <Part title="Promises still open" testid="prep-promises"><List items={p.promises.map((x) => x.title)} /></Part> : null}
      {p.owed?.length ? <Part title="Money owed" testid="prep-owed"><List items={p.owed} /></Part> : null}
      {p.punch?.length ? <Part title={`Open punch items: ${p.punch.length}`} testid="prep-punch"><List items={p.punch} /></Part> : null}
      {p.log ? <Part title={`Last daily log, ${dayLabel(p.log.date)}`} testid="prep-log">{p.log.words || "No words in it."}</Part> : null}
      {p.permits.length ? (
        <Part title="Permits" testid="prep-permits">
          <List items={p.permits.map((x) => [x.number, x.stage, x.hold && `Hold: ${x.hold}`, x.nextAction && `Next: ${x.nextAction}`].filter(Boolean).join(" · "))} />
        </Part>
      ) : null}
      {p.job && (!p.punch || !p.logRead) ? <p className="subtle" data-testid="prep-missing">EZ Binder did not answer for everything, so something may be missing here.</p> : null}
      {p.readAt ? <p className="subtle">EZ Binder read {whenLabel(p.readAt)}.</p> : null}
    </div>
  );
}
