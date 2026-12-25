"use client";

import { useFormState, useFormStatus } from "react-dom";
import { paymentAction, type MoneyState } from "@/app/(app)/money/actions";

const initial: MoneyState = {};

function Save() {
  const { pending } = useFormStatus();
  return (
    <button className="btn ghost" type="submit" disabled={pending} data-testid="payment-save">
      {pending ? "Working…" : "Save"}
    </button>
  );
}

// What the message did not say. Saving records nothing: Prepare it, on Needs you, is the next step.
export default function PaymentForm({ p, jobs, methods }: { p: { id: number; projectId: string | null; cents: number | null; method: string | null; paidOn: string | null }; jobs: { id: string; name: string }[]; methods: Record<string, string> }) {
  const [state, action] = useFormState(paymentAction, initial);
  return (
    <form action={action} data-testid={`payment-form-${p.id}`}>
      <input type="hidden" name="id" value={p.id} />
      <div className="receipt-fields">
        <label>
          Job
          <select name="project" defaultValue={p.projectId ?? ""} data-testid="payment-job">
            <option value="">Pick a job</option>
            {jobs.map((j) => <option key={j.id} value={j.id}>{j.name}</option>)}
          </select>
        </label>
        <label>Amount <input name="amount" inputMode="decimal" defaultValue={p.cents === null ? "" : (p.cents / 100).toFixed(2)} data-testid="payment-amount" /></label>
        <label>
          How it was paid
          <select name="method" defaultValue={p.method ?? ""} data-testid="payment-method">
            <option value="">Pick one</option>
            {Object.entries(methods).map(([k, v]) => <option key={k} value={k}>{v}</option>)}
          </select>
        </label>
        <label>Date, if known <input type="date" name="date" defaultValue={p.paidOn ?? ""} data-testid="payment-date" /></label>
        <Save />
      </div>
      {state.ok ? <span className="badge-set" role="status">{state.ok}</span> : null}
      {state.error ? <span className="error" role="alert">{state.error}</span> : null}
    </form>
  );
}
