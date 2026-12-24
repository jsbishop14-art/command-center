"use client";

import { useFormState, useFormStatus } from "react-dom";
import { addPersonAction, type TextsState } from "@/app/(app)/texts/actions";

const initial: TextsState = {};

function Add() {
  const { pending } = useFormStatus();
  return (
    <button className="btn accent" type="submit" disabled={pending} data-testid="add-save">
      {pending ? "Adding…" : "Add to EZ Binder"}
    </button>
  );
}

// Adds this number to EZ Binder. Pressing the button is Josh's approval of what the form says.
export default function AddPerson({ k }: { k: string }) {
  const [state, action] = useFormState(addPersonAction, initial);
  return (
    <form action={action} className="secret-row" data-testid="add-person">
      <input type="hidden" name="key" value={k} />
      <label>Add as{" "}
        <select name="type" defaultValue="lead" data-testid="add-type">
          <option value="lead">Lead</option>
          <option value="client">Client</option>
        </select>
      </label>
      <input name="firstName" placeholder="First name" aria-label="First name" data-testid="add-first" />
      <input name="lastName" placeholder="Last name" aria-label="Last name" data-testid="add-last" />
      <input name="company" placeholder="Company" aria-label="Company" data-testid="add-company" />
      <Add />
      <span className="subtle">
        A sub or vendor has to be added by hand:{" "}
        <a href="https://ezcontractorbinder.com" target="_blank" rel="noreferrer">open EZ Binder</a>
      </span>
      {state.ok ? <span className="badge-set" role="status">{state.ok}</span> : null}
      {state.error ? <span className="error" role="alert">{state.error}</span> : null}
    </form>
  );
}
