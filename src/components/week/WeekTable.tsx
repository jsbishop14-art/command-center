import Link from "next/link";
import Panel from "@/components/Panel";
import { dayLabel } from "@/lib/day/settings";
import { weekRows, type WeekView } from "@/lib/week/view";
import { AskBody, EntryMore, Notices, shortTime, SOURCES, sourcesOf, underTitle, Dots } from "./parts";
import type { Entry } from "@/lib/week/join";

const dayName = (d: string) => new Date(`${d}T12:00:00Z`).toLocaleDateString("en-US", { weekday: "short", timeZone: "UTC" });
const DotRow = ({ entries }: { entries: Entry[] }) => (
  <span className="row">
    {sourcesOf(entries).map(([key, name]) => <i key={key} className={`src-dot ${key}`} role="img" aria-label={name} />)}
  </span>
);

// This week on the desktop (docs/mockup/HomeNew): a row for each job, then Work, Personal and Christine.
export default function WeekTable({ view, notes }: { view: WeekView; notes: Record<string, string> }) {
  const rows = weekRows(view, notes);
  return (
    <section className="card week-ahead desk-only" aria-label="This week" data-testid="week-desktop">
      <div className="week-head">
        <h2>This week</h2>
        <Dots from={SOURCES as [string, string][]} />
        <Link href="/schedule">Two weeks</Link>
      </div>
      <Notices list={view.notices} />
      <div className="week-scroll">
        <div>
          <div className="week-row days">
            <span />
            {view.days.map((d, n) => <span key={d.date} className={n ? undefined : "today"}>{dayName(d.date)} {Number(d.date.slice(8))}{n ? "" : ", today"}</span>)}
          </div>
          {rows.map((r) => (
            <div key={r.key} className="week-row" data-testid={`week-row-${r.key}`}>
              <div className="week-name">
                <b>{r.title}</b>
                {r.note ? <span>{r.note}</span> : null}
              </div>
              {r.cells.map((c) => (
                <div key={c.date} className="week-cell" data-date={c.date}>
                  {c.noCrew ? <div className="week-entry warn" data-week-nocrew={r.key.slice(4)}><b>No crew</b><span>Needs someone</span></div> : null}
                  {c.items.map((i) => {
                    const job = r.key.startsWith("job:");
                    const under = job ? i.who.join(", ") : underTitle(i);
                    return (
                      <Panel
                        key={i.key}
                        className={`week-entry${job ? " job" : ""}`}
                        attrs={{ "data-week-entry": i.key }}
                        title={i.title}
                        note={[dayLabel(c.date), i.jobName].filter(Boolean).join(", ")}
                        button={<><b>{i.start ? `${shortTime(i.start)} ` : ""}{i.title}</b>{under ? <span>{under}</span> : null}<DotRow entries={i.entries} /></>}
                      >
                        <EntryMore item={i} apart={view.apart} />
                      </Panel>
                    );
                  })}
                  {c.asks.map((q) => (
                    <Panel
                      key={`${q.a.key}|${q.b.key}`}
                      className="week-entry ask"
                      attrs={{ "data-week-ask": `${q.a.key}|${q.b.key}` }}
                      title="Same thing?"
                      note={`${dayLabel(c.date)}. Two entries that may be one. This changes only what Home shows.`}
                      button={<><b>Same thing?</b><span>2 entries</span><DotRow entries={[...q.a.entries, ...q.b.entries]} /></>}
                    >
                      <AskBody ask={q} />
                    </Panel>
                  ))}
                </div>
              ))}
            </div>
          ))}
        </div>
      </div>
    </section>
  );
}
