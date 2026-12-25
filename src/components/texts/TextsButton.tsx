"use client";

import { useFormState, useFormStatus } from "react-dom";
import { textsAction, type TextsState } from "@/app/(app)/texts/actions";

const initial: TextsState = {};

function Press({ what, children }: { what: string; children: React.ReactNode }) {
  const { pending } = useFormStatus();
  return (
    <button className="btn ghost" type="submit" disabled={pending} data-testid={`do-${what}`}>
      {pending ? "Working…" : children}
    </button>
  );
}

// One button for one thread or number: No reply needed, Work, Personal, Spam, Include, Undo.
export default function TextsButton({ k, what, children }: { k: string; what: string; children: React.ReactNode }) {
  const [state, action] = useFormState(textsAction, initial);
  return (
    <form action={action}>
      <input type="hidden" name="key" value={k} />
      <input type="hidden" name="do" value={what} />
      <Press what={what}>{children}</Press>
      {state.error ? <span className="error" role="alert">{state.error}</span> : null}
    </form>
  );
}
