"use client";

import Link from "next/link";
import { useRouter } from "next/navigation";
import { useEffect, useState } from "react";
import { useFormState, useFormStatus } from "react-dom";
import { personalAction, type PersonalState } from "@/app/(app)/personal-actions";
import { UNITS, WEEKDAYS, type Repeat } from "@/lib/personal/repeat";

export type FormStart = { id: number | null; title: string; area: string; board: string; who: string; repeat: Repeat; due: string; lead: number; notes: string; link: string; amount: string };

const initial: PersonalState = {};
function Save() {
  const { pending } = useFormStatus();
  return <button className="btn accent" type="submit" disabled={pending} data-testid="reminder-save">{pending ? "Working…" : "Save"}</button>;
}

// Add or change a repeating reminder (CC18). A starter template only fills this in.
export default function ReminderForm({ start }: { start: FormStart }) {
  const [state, action] = useFormState(personalAction, initial);
  const [kind, setKind] = useState<Repeat["kind"]>(start.repeat.kind);
  const router = useRouter();
  useEffect(() => {
    if (state.id) router.push("/reminders");
  }, [state, router]);
  const r = start.repeat;
  const counted = kind === "every" || kind === "after";
  return (
    <form action={action} className="reminder-form" data-testid="reminder-form">
      <input type="hidden" name="do" value="reminder-save" />
      {start.id ? <input type="hidden" name="id" value={start.id} /> : null}
      <label className="wide">Title <input name="title" defaultValue={start.title} maxLength={120} required data-testid="reminder-title" /></label>
      <label>
        Repeats{" "}
        <select name="kind" value={kind} onChange={(e) => setKind(e.target.value as Repeat["kind"])} data-testid="reminder-kind">
          <option value="every">Every so many days, weeks, months or years</option>
          <option value="weekday">On a weekday</option>
          <option value="last_day">Last day of the month</option>
          <option value="after">So long after it was last done</option>
        </select>
      </label>
      {counted ? (
        <span className="pair">
          <label>Number <input name="n" inputMode="numeric" defaultValue={"n" in r ? r.n : 1} data-testid="reminder-n" /></label>
          <label>Of <select name="unit" defaultValue={"unit" in r ? r.unit : "month"} data-testid="reminder-unit">{UNITS.map((u) => <option key={u} value={u}>{u}s</option>)}</select></label>
        </span>
      ) : null}
      {kind === "weekday" ? (
        <label>Weekday <select name="weekday" defaultValue={"day" in r ? r.day : 1} data-testid="reminder-weekday">{WEEKDAYS.map((d, i) => <option key={d} value={i}>{d}</option>)}</select></label>
      ) : null}
      <label>{counted ? "Next date" : "Starting on or after"} <input type="date" name="due" defaultValue={start.due} required data-testid="reminder-due" /></label>
      <label>Show it this many days ahead <input name="lead" inputMode="numeric" defaultValue={start.lead} data-testid="reminder-lead" /></label>
      <label>
        Who does it{" "}
        <select name="who" defaultValue={start.who} data-testid="reminder-who"><option value="josh">Josh</option><option value="christine">Christine</option><option value="either">Either of you</option></select>
      </label>
      <label>
        Board{" "}
        <select name="board" defaultValue={start.board} data-testid="reminder-board"><option value="josh">Josh</option><option value="christine">Christine</option><option value="bishops">Bishops</option></select>
      </label>
      <label>
        Area{" "}
        <select name="area" defaultValue={start.area} data-testid="reminder-area"><option value="business">Business</option><option value="personal">Personal</option><option value="family">Family</option></select>
      </label>
      <label>Amount, if you want <input name="amount" inputMode="decimal" defaultValue={start.amount} data-testid="reminder-amount" /></label>
      <label className="wide">Link, if you want <input name="link" type="url" defaultValue={start.link} placeholder="https://" data-testid="reminder-link" /></label>
      <label className="wide">Notes <textarea name="notes" rows={2} maxLength={1000} defaultValue={start.notes} data-testid="reminder-notes" /></label>
      <p className="subtle wide">Leave account numbers out. The last 4 digits are enough.</p>
      <div className="wide press">
        <Save />
        <Link className="btn ghost" href="/reminders">Cancel</Link>
        {state.error ? <span className="error" role="alert">{state.error}</span> : null}
      </div>
    </form>
  );
}
