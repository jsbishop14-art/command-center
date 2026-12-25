"use client";

import { useState } from "react";
import { useFormState, useFormStatus } from "react-dom";
import { personalAction, type PersonalState } from "@/app/(app)/personal-actions";

const initial: PersonalState = {};

function Go({ children, kind, testid }: { children: React.ReactNode; kind: string; testid?: string }) {
  const { pending } = useFormStatus();
  return (
    <button className={`btn ${kind}`} type="submit" disabled={pending} data-testid={testid}>
      {children}
    </button>
  );
}

// One button that does one thing. With `sure`, it asks once more first.
export default function Press({ what, fields, children, kind = "ghost", testid, sure }: { what: string; fields: Record<string, string | number>; children: React.ReactNode; kind?: string; testid?: string; sure?: string }) {
  const [state, action] = useFormState(personalAction, initial);
  const [asking, setAsking] = useState(false);
  if (sure && !asking) {
    return (
      <button className={`btn ${kind}`} type="button" data-testid={testid} onClick={() => setAsking(true)}>
        {children}
      </button>
    );
  }
  return (
    <form action={action} className="press">
      <input type="hidden" name="do" value={what} />
      {Object.entries(fields).map(([k, v]) => <input key={k} type="hidden" name={k} value={v} />)}
      {sure ? <span>{sure}</span> : null}
      <Go kind={sure ? "danger" : kind} testid={sure ? `${testid}-sure` : testid}>{sure ? "Yes" : children}</Go>
      {sure ? <button className="btn ghost" type="button" onClick={() => setAsking(false)}>No</button> : null}
      {state.error ? <span className="error" role="alert">{state.error}</span> : null}
    </form>
  );
}
