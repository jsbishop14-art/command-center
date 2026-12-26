"use client";

import { useFormState, useFormStatus } from "react-dom";
import { weekAction, type WeekState } from "@/app/(app)/home/actions";

const initial: WeekState = {};

function Go({ value, kind, children }: { value: string; kind: string; children: React.ReactNode }) {
  const { pending } = useFormStatus();
  return <button className={`btn ${kind}`} type="submit" name="do" value={value} disabled={pending} data-testid={`week-${value}`}>{children}</button>;
}

// One answer, or the two answers to "Same thing?".
export default function WeekButtons({ keys, buttons }: { keys: string[]; buttons: { what: "same" | "different" | "forget"; label: string }[] }) {
  const [state, action] = useFormState(weekAction, initial);
  return (
    <form action={action} className="press">
      {keys.map((k) => <input key={k} type="hidden" name="key" value={k} />)}
      {buttons.map((b, n) => <Go key={b.what} value={b.what} kind={n ? "ghost" : "accent"}>{b.label}</Go>)}
      {state.error ? <span className="error" role="alert">{state.error}</span> : null}
    </form>
  );
}
