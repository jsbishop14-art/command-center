"use client";

import { useFormState, useFormStatus } from "react-dom";
import { summaryAction, type SummaryState } from "@/app/(app)/summary/actions";

const initial: SummaryState = {};

function Press({ children, testid, accent }: { children: React.ReactNode; testid: string; accent?: boolean }) {
  const { pending } = useFormStatus();
  return (
    <button className={`btn ${accent ? "accent" : "ghost"}`} type="submit" disabled={pending} data-testid={testid}>
      {pending ? "Working…" : children}
    </button>
  );
}

// One button on the Summary screen: approve, drop, revert, not spam.
export default function SummaryButton({ what, id, k, accent, children }: { what: string; id?: number; k?: string; accent?: boolean; children: React.ReactNode }) {
  const [state, action] = useFormState(summaryAction, initial);
  return (
    <form action={action}>
      <input type="hidden" name="do" value={what} />
      {id === undefined ? null : <input type="hidden" name="id" value={id} />}
      {k === undefined ? null : <input type="hidden" name="key" value={k} />}
      <Press testid={`do-${what}`} accent={accent}>{children}</Press>
      {state.ok ? <span className="badge-set" role="status">{state.ok}</span> : null}
      {state.error ? <span className="error" role="alert">{state.error}</span> : null}
    </form>
  );
}
