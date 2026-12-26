import type { WeekView } from "@/lib/week/view";
import DayStrip from "./DayStrip";
import { DayEntries, Notices } from "./parts";

const words = (d: string, weekday: "long" | "short") => new Date(`${d}T12:00:00Z`).toLocaleDateString("en-US", { weekday, timeZone: "UTC" });

// The six days after today, on the phone (docs/mockup/HomePhone). Today has its own card above.
export default function PhoneWeek({ view, notes }: { view: WeekView; notes: Record<string, string> }) {
  const days = view.days.slice(1);
  return (
    <section className="card week-ahead phone-only" aria-label="Week ahead" data-testid="week-phone">
      <div className="side-head">
        <h2>Week ahead</h2>
        <span className="subtle">All calendars</span>
      </div>
      <Notices list={view.notices} />
      <DayStrip
        days={days.map((d) => ({ date: d.date, dow: words(d.date, "short"), num: Number(d.date.slice(8)), title: `${words(d.date, "long")} ${Number(d.date.slice(8))}`, mark: d.asks.length > 0 || d.noCrew.length > 0 }))}
        parts={days.map((d) => (d.items.length || d.asks.length || d.noCrew.length ? <DayEntries key={d.date} day={d} apart={view.apart} notes={notes} /> : <p key={d.date} className="subtle">Nothing on any calendar.</p>))}
      />
    </section>
  );
}
