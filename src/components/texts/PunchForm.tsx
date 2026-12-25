"use client";

import { useFormState, useFormStatus } from "react-dom";
import { punchAction, type TextsState } from "@/app/(app)/texts/actions";
import type { PunchForm as Filled } from "@/lib/jobs/punch";

const initial: TextsState = {};

function Add() {
  const { pending } = useFormStatus();
  return (
    <button className="btn accent" type="submit" disabled={pending} data-testid="punch-save">
      {pending ? "Adding…" : "Add to EZ Binder"}
    </button>
  );
}

// A punch item, filled in from the client's words. Pressing the button is Josh's approval of what it says.
export default function PunchForm({ form, formId }: { form: Filled; formId: string }) {
  const [state, action] = useFormState(punchAction, initial);
  return (
    <form action={action} className="secret-row" data-testid="punch-form">
      <input type="hidden" name="formId" value={formId} />
      <label>Job{" "}
        <select name="job" defaultValue={form.job} data-testid="punch-job">
          <option value="">Pick the job</option>
          {form.jobs.map((j) => <option key={j.id} value={j.id}>{j.name}</option>)}
        </select>
      </label>
      <label>What <input name="title" defaultValue={form.title} maxLength={200} data-testid="punch-title" style={{ minWidth: 260 }} /></label>
      <label>Where <input name="location" defaultValue={form.location} maxLength={100} data-testid="punch-location" /></label>
      <label>Note <input name="note" maxLength={1000} data-testid="punch-note" /></label>
      {state.ok ? null : <Add />}
      {state.ok ? <span className="badge-set" role="status">{state.ok}</span> : null}
      {state.error ? <span className="error" role="alert">{state.error}</span> : null}
    </form>
  );
}
