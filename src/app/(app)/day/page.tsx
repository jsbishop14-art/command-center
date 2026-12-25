import Link from "next/link";
import { redirect } from "next/navigation";
import { currentUser } from "@/lib/auth";
import { featureOn } from "@/lib/assistant/features";
import { isMeeting } from "@/lib/day/facts";
import { dayPlan, driveWords, timeOf, type PlannedStop } from "@/lib/day/plan";
import { dayLabel, USES_DAY_SCREEN } from "@/lib/day/settings";
import { daySyncedAt, type Owner } from "@/lib/day/stops";
import { addDays } from "@/lib/ezbinder/dates";
import { todayEastern } from "@/lib/kanban/time";
import { go } from "@/lib/links";
import { getBoard } from "@/lib/prefs";
import { whenLabel } from "@/lib/when";
import { flexibleAction } from "./actions";

export const dynamic = "force-dynamic";

// The day plan (CC17 spec section 2): the stops in order, the drives, when to leave, and gaps that do not
// work. It suggests an order that drives less. It moves nothing.
export default function DayPage({ searchParams }: { searchParams: Record<string, string | string[] | undefined> }) {
  const user = currentUser();
  if (!user) redirect("/signin");
  if (!USES_DAY_SCREEN.some(featureOn)) redirect("/home");
  const board = getBoard(user.id, user.role);
  const owner: Owner = board === "bishops" ? user.role : board;
  const today = todayEastern();
  const last = addDays(today, 7);
  const asked = typeof searchParams.d === "string" ? searchParams.d : "";
  const date = /^\d{4}-\d{2}-\d{2}$/.test(asked) && asked >= today && asked <= last ? asked : today;
  const plan = dayPlan(owner, date);
  const drives = featureOn("day_plan");
  const synced = daySyncedAt();
  return (
    <div className="card">
      <h1>{owner === "josh" ? "Josh" : "Christine"}&rsquo;s day · <span data-testid="day-date">{dayLabel(date)}</span></h1>
      <div className="needs-actions">
        {date > today ? <Link className="btn ghost" href={`/day?d=${addDays(date, -1)}`} data-testid="day-before">Day before</Link> : null}
        {date < last ? <Link className="btn ghost" href={`/day?d=${addDays(date, 1)}`} data-testid="day-after">Day after</Link> : null}
      </div>
      <p className="subtle">{synced ? `Calendars read ${whenLabel(synced)}. The board at the top picks whose day this is.` : "No calendar has been read yet. Connect one in Settings."}</p>
      {drives && plan.better ? (
        <p data-testid="day-better"><strong>This order drives about {plan.better.saves} min less:</strong> {plan.better.order.join(", then ")}. Nothing was moved.</p>
      ) : null}
      {plan.allDay.map((s) => <div key={s.ref} className="stop"><span className="title">All day: {s.title}</span></div>)}
      {plan.stops.map((s) => <StopRow key={s.ref} s={s} drives={drives} />)}
      {plan.stops.length + plan.allDay.length === 0 ? <p className="subtle" data-testid="day-empty">Nothing on the calendars.</p> : null}
    </div>
  );
}

function StopRow({ s, drives }: { s: PlannedStop; drives: boolean }) {
  const words = drives ? driveWords(s) : "";
  return (
    <div className="stop" data-testid="stop">
      <span className="title">{timeOf(s.start)} to {timeOf(s.end)} · {s.title}</span>
      <span className="subtle">{[s.label, s.jobName, s.place].filter(Boolean).join(" · ")}</span>
      {words ? <span data-testid="stop-drive">{words[0].toUpperCase() + words.slice(1)}</span> : null}
      {s.gap ? <strong className="error" data-testid={`gap-${s.gap}`}>{s.note}</strong> : null}
      <div className="needs-actions">
        {s.address ? <a className="btn ghost" href={go({ to: "map", id: s.ref })} target="_blank" rel="noreferrer" data-testid="stop-map">Open in Maps</a> : null}
        {isMeeting(s) && featureOn("prep_brief") ? <Link className="btn ghost" href={`/day/${s.ref}`} data-testid="stop-prep">Prep brief</Link> : null}
        {drives ? (
          <form action={flexibleAction}>
            <input type="hidden" name="ref" value={s.ref} />
            <input type="hidden" name="on" value={s.flexible ? "0" : "1"} />
            <button className="btn ghost" type="submit" data-testid="stop-flexible">{s.flexible ? "Time is fixed" : "Time can move"}</button>
          </form>
        ) : null}
        {drives && s.flexible ? <span className="subtle">Its time can move</span> : null}
      </div>
    </div>
  );
}
