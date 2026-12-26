import { clock } from "@/lib/day/settings";
import type { Ask, Entry, Item } from "@/lib/week/join";
import type { Apart, NoCrew, WeekDay, WeekView } from "@/lib/week/view";
import WeekButtons from "./WeekButton";

// One entry of the combined week (CC20), drawn the same way everywhere: on Today, on the phone's week, and
// inside the panel a cell of the desktop week opens.

// "9:00" as drawn, with AM or PM only where it could be read wrong.
export function shortTime(t: string): string {
  const h = Number(t.slice(0, 2));
  const words = clock(t);
  return h >= 7 && h < 19 ? words.replace(/ [AP]M$/, "") : words;
}
const span = (e: Pick<Entry, "start" | "end">) => (e.start ? `${clock(e.start)}${e.end && e.end !== e.start ? ` to ${clock(e.end)}` : ""}` : "All day");
const SHORT: Record<string, string> = { ez: "EZ Binder", josh_work: "Work", josh_personal: "Personal", christine: "Christine" };
export const SOURCES = Object.entries(SHORT);
export const sourcesOf = (entries: Entry[]) => [...new Map(entries.map((e) => [e.source, SHORT[e.source] ?? e.label]))];

export function Dots({ from }: { from: [string, string][] }) {
  return (
    <span className="dots">
      {from.map(([key, name]) => <span key={key}><i className={`src-dot ${key}`} aria-hidden="true" />{name}</span>)}
    </span>
  );
}

// What is under the title: the job, and who is on it.
export const underTitle = (i: Item): string => [i.title.toLowerCase().includes(i.jobName.toLowerCase()) ? "" : i.jobName, i.who.join(", ")].filter(Boolean).join(", ");

// What each calendar says in its own words, and the way to take a joined entry apart again.
export function EntryMore({ item, apart }: { item: Item; apart: WeekView["apart"] }) {
  const others = new Map<string, Apart>(item.entries.flatMap((e) => (apart[e.id] ?? []).map((a): [string, Apart] => [`${a.a} ${a.b}`, a])));
  return (
    <>
      {item.entries.map((e) => (
        <p key={e.id} data-testid="entry-own">
          <b>{SHORT[e.source] ?? e.label}</b>: {e.title}. {span(e)}
          {e.place ? `. ${e.place}` : ""}
          {e.who.length ? `. ${e.who.join(", ")}` : ""}
        </p>
      ))}
      {item.entries.length > 1 ? <WeekButtons keys={[item.key]} buttons={[{ what: "different", label: "Not the same, show both" }]} /> : null}
      {[...others.values()].map((o) => (
        <div key={`${o.a} ${o.b}`}>
          <p>Kept apart from &ldquo;{o.title}&rdquo; ({o.label}).</p>
          <WeekButtons keys={[o.a, o.b]} buttons={[{ what: "forget", label: "Undo" }]} />
        </div>
      ))}
    </>
  );
}
const hasMore = (i: Item, apart: WeekView["apart"]) => i.entries.length > 1 || i.entries.some((e) => e.place || e.end || apart[e.id]);

export function EntryLine({ item, apart, note = "" }: { item: Item; apart: WeekView["apart"]; note?: string }) {
  const under = [underTitle(item), note].filter(Boolean).join(". ");
  const inside = (
    <>
      <span className={item.start ? "t" : "t all"}>{item.start ? shortTime(item.start) : "All day"}</span>
      <span className="what">
        <b>{item.title}</b>
        {under ? <span className="subtle">{under}</span> : null}
        <Dots from={sourcesOf(item.entries)} />
      </span>
    </>
  );
  return hasMore(item, apart) ? (
    <details className="entry" data-week-entry={item.key} data-testid="week-line">
      <summary className="entry-line">{inside}</summary>
      <div className="entry-more"><EntryMore item={item} apart={apart} /></div>
    </details>
  ) : (
    <div className="entry" data-week-entry={item.key} data-testid="week-line"><div className="entry-line">{inside}</div></div>
  );
}

const askKey = (q: Ask) => `${q.a.key}|${q.b.key}`;
export function AskBody({ ask }: { ask: Ask }) {
  return (
    <>
      {[ask.a, ask.b].map((i) => (
        <p key={i.key}>
          {i.start ? shortTime(i.start) : "All day"} {i.title}
          {underTitle(i) ? `, ${underTitle(i)}` : ""} ({sourcesOf(i.entries).map(([, n]) => n).join(", ")})
        </p>
      ))}
      <WeekButtons keys={[ask.a.key, ask.b.key]} buttons={[{ what: "same", label: "Same" }, { what: "different", label: "Different" }]} />
    </>
  );
}
export function AskBox({ ask }: { ask: Ask }) {
  return (
    <div className="same-thing" data-week-ask={askKey(ask)} data-testid="week-ask">
      <b>Same thing?</b>
      <AskBody ask={ask} />
    </div>
  );
}

export function NoCrewLine({ n }: { n: NoCrew }) {
  return <div className="no-crew" data-week-nocrew={n.jobId}><b>No crew</b> {n.jobName}</div>;
}

// Everything on one day: jobs with nobody on them, then the entries and questions by time.
export function DayEntries({ day, apart, notes = {} }: { day: WeekDay; apart: WeekView["apart"]; notes?: Record<string, string> }) {
  const all = [
    ...day.items.map((i) => ({ at: i.start ?? "", el: <EntryLine key={i.key} item={i} apart={apart} note={i.entries.map((e) => notes[e.id]).find(Boolean)} /> })),
    ...day.asks.map((q) => ({ at: q.a.start ?? q.b.start ?? "", el: <AskBox key={askKey(q)} ask={q} /> })),
  ].sort((a, b) => a.at.localeCompare(b.at));
  return (
    <>
      {day.noCrew.map((n) => <NoCrewLine key={n.jobId} n={n} />)}
      {all.map((x) => x.el)}
    </>
  );
}

export function Notices({ list }: { list: string[] }) {
  return list.length ? <p className="week-notices" data-testid="week-notices">{list.join(". ")}.</p> : null;
}
