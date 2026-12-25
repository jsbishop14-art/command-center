import Link from "next/link";
import { redirect } from "next/navigation";
import GiveButton from "@/components/personal/GiveButton";
import Press from "@/components/personal/Press";
import ReminderForm, { type FormStart } from "@/components/personal/ReminderForm";
import { featureOn } from "@/lib/assistant/features";
import { currentUser } from "@/lib/auth";
import { dayLabel } from "@/lib/day/settings";
import { todayEastern } from "@/lib/kanban/time";
import { go } from "@/lib/links";
import { getReminder, listReminders, money, TEMPLATES, WHO_LABEL, type Reminder } from "@/lib/personal/reminders";
import { repeatLabel } from "@/lib/personal/repeat";
import type { Role } from "@/lib/users";

export const dynamic = "force-dynamic";

const BOARD = { josh: "Josh's board", christine: "Christine's board", bishops: "Bishops board" } as const;

function startOf(q: { e?: string; t?: string; new?: string }, viewer: Role): FormStart | null {
  const old = q.e ? getReminder(Number(q.e)) : null;
  if (old) return { ...old, amount: old.cents === null ? "" : (old.cents / 100).toFixed(2) };
  const t = q.t ? TEMPLATES.find((x) => x.key === q.t) : undefined;
  if (!t && !q.new) return null;
  const blank: FormStart = { id: null, title: "", area: "personal", board: viewer, who: viewer, repeat: { kind: "every", n: 1, unit: "month" }, due: todayEastern(), lead: 0, notes: "", link: "", amount: "" };
  return t ? { ...blank, title: t.title, area: t.area, who: t.who, board: t.who === "either" ? "bishops" : t.who, repeat: t.repeat, lead: t.lead, notes: t.notes } : blank;
}

// Repeating reminders (CC18 spec section 1): what comes around, when next, and a form to add one.
export default function RemindersPage({ searchParams }: { searchParams: { e?: string; t?: string; new?: string } }) {
  const user = currentUser();
  if (!user) redirect("/signin");
  if (!featureOn("reminders")) redirect("/home");
  const list = listReminders();
  const start = startOf(searchParams, user.role);
  const today = todayEastern();
  return (
    <div className="card">
      <div className="gc-head">
        <h1>Reminders</h1>
        {start ? null : <Link className="btn accent" href="/reminders?new=1" data-testid="reminder-new">Add a reminder</Link>}
      </div>
      {start ? <ReminderForm key={`${start.id}-${searchParams.t}`} start={start} /> : null}
      {!list.length && !start ? <p>No reminders yet. Add one, or pick a starter below.</p> : null}
      {start ? null : list.map((r) => <Row key={r.id} r={r} today={today} viewer={user.role} />)}
      {start ? null : (
        <details className="starters" open={!list.length}>
          <summary data-testid="reminder-starters">Starters to pick from</summary>
          <p className="subtle">Picking one fills in the form. Nothing is added until you save it.</p>
          {[...new Set(TEMPLATES.map((t) => t.group))].map((g) => (
            <div key={g}>
              <h3>{g}</h3>
              <div className="press">{TEMPLATES.filter((t) => t.group === g).map((t) => <Link key={t.key} className="btn ghost" href={`/reminders?t=${t.key}`} data-testid={`starter-${t.key}`}>{t.title}</Link>)}</div>
            </div>
          ))}
        </details>
      )}
    </div>
  );
}

function Row({ r, today, viewer }: { r: Reminder; today: string; viewer: Role }) {
  const facts = [repeatLabel(r.repeat), ...(r.lead ? [`shows ${r.lead} day${r.lead === 1 ? "" : "s"} ahead`] : []), WHO_LABEL[r.who], BOARD[r.board], ...(r.cents ? [money(r.cents)] : []), ...(r.lastDone ? [`last done ${dayLabel(r.lastDone)}`] : [])];
  return (
    <div className="personal-row" data-testid={`reminder-${r.id}`}>
      <div className="personal-main">
        <span className="title">{r.title}</span>
        <span className={r.due < today ? "error" : undefined} data-testid={`reminder-due-${r.id}`}>{r.due < today ? `Was due ${dayLabel(r.due)}` : r.due === today ? "Due today" : `Due ${dayLabel(r.due)}, ${r.due.slice(0, 4)}`}</span>
        <span className="subtle">{facts.join(" · ")}</span>
        {r.notes ? <span>{r.notes}</span> : null}
      </div>
      <div className="press">
        {r.link ? <a className="btn ghost" href={go({ to: "reminder", id: r.id })} target="_blank" rel="noreferrer">Open the link</a> : null}
        <Press what="reminder-done" fields={{ id: r.id }} kind="accent" testid={`reminder-done-${r.id}`}>Done</Press>
        <Press what="reminder-skip" fields={{ id: r.id }} testid={`reminder-skip-${r.id}`}>Skip this one</Press>
        <Link className="btn ghost" href={`/reminders?e=${r.id}`} data-testid={`reminder-edit-${r.id}`}>Change</Link>
        <GiveButton kind="reminder" id={r.id} viewer={viewer} />
        <Press what="reminder-remove" fields={{ id: r.id }} testid={`reminder-remove-${r.id}`} sure="Remove it for good?">Remove</Press>
      </div>
    </div>
  );
}
