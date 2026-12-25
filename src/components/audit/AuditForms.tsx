"use client";

import { useFormState, useFormStatus } from "react-dom";
import { auditAction, type AuditActionState } from "@/app/(app)/audit/actions";
import type { CsvLook } from "@/lib/audit/statement";
import DropZone from "@/components/receipts/DropZone";

const initial: AuditActionState = {};

function Btn({ value, children, kind = "ghost", testid }: { value: string; children: React.ReactNode; kind?: string; testid: string }) {
  const { pending } = useFormStatus();
  return (
    <button className={`btn ${kind}`} type="submit" name="do" value={value} disabled={pending} data-testid={testid}>
      {children}
    </button>
  );
}
const Said = ({ state }: { state: AuditActionState }) => (
  <>
    {state.ok ? <span className="badge-set" role="status">{state.ok}</span> : null}
    {state.error ? <span className="error" role="alert">{state.error}</span> : null}
  </>
);

// One button, and what happened.
export function Press({ what, label, fields, testid, kind }: { what: string; label: string; fields: Record<string, string | number>; testid: string; kind?: string }) {
  const [state, action] = useFormState(auditAction, initial);
  return (
    <form action={action} className="audit-press">
      {Object.entries(fields).map(([k, v]) => <input key={k} type="hidden" name={k} value={v} />)}
      <Btn value={what} testid={testid} kind={kind}>{label}</Btn>
      <Said state={state} />
    </form>
  );
}

const COLUMNS: { key: keyof CsvLook["guess"] & string; label: string; need: boolean }[] = [
  { key: "date", label: "Date", need: true },
  { key: "text", label: "Description", need: true },
  { key: "amount", label: "Amount, if it is one column", need: false },
  { key: "out", label: "Money out, if it has its own column", need: false },
  { key: "in", label: "Money in, if it has its own column", need: false },
  { key: "card", label: "Card number, if it has one", need: false },
  { key: "balance", label: "Running balance, if it has one", need: false },
];

function Columns({ look }: { look: CsvLook }) {
  return (
    <div className="receipt-note" data-testid="audit-columns">
      <p>First time with this file layout. Check which column is which, then press Add again. It is remembered for this account.</p>
      <div className="audit-scroll">
        <table className="money-table">
          <thead><tr>{look.head.map((h, i) => <th key={i}>{h}</th>)}</tr></thead>
          <tbody>{look.sample.map((r, i) => <tr key={i}>{look.head.map((_, c) => <td key={c}>{r[c] ?? ""}</td>)}</tr>)}</tbody>
        </table>
      </div>
      <div className="receipt-fields">
        {COLUMNS.map((c) => (
          <label key={c.key}>
            {c.label}
            <select name={`col-${c.key}`} defaultValue={String(look.guess[c.key] ?? "")} data-testid={`col-${c.key}`}>
              {c.need ? null : <option value="">None</option>}
              {look.head.map((h, i) => <option key={i} value={i}>{h}</option>)}
            </select>
          </label>
        ))}
        <label>
          In the amount column, a purchase is
          <select name="outIs" defaultValue={look.guess.outIs} data-testid="col-outIs">
            <option value="minus">a minus amount</option>
            <option value="plus">a plain amount</option>
          </select>
        </label>
      </div>
    </div>
  );
}

// The statement for one account or card. The file stays picked while the columns are checked.
export function AddStatement({ month, id, empty }: { month: string; id: number; empty: boolean }) {
  const [state, action] = useFormState(auditAction, initial);
  return (
    <form action={action} className="receipt">
      <input type="hidden" name="month" value={month} />
      <input type="hidden" name="id" value={id} />
      <DropZone accept=".csv,text/csv,application/pdf" label="Drop the statement here: the CSV if the bank offers one, or the PDF" testid={`statement-file-${id}`} />
      {state.columns ? <Columns key={state.columns.head.join()} look={state.columns} /> : null}
      <div className="needs-actions">
        <Btn value="statement" kind="accent" testid={`statement-add-${id}`}>{state.columns ? "Add with these columns" : "Add"}</Btn>
        {empty ? <Btn value="none" testid={`statement-none-${id}`}>No activity this month</Btn> : null}
      </div>
      <Said state={state} />
    </form>
  );
}

export function Balances({ id, opening, closing }: { id: number; opening: string; closing: string }) {
  const [state, action] = useFormState(auditAction, initial);
  return (
    <form action={action} className="receipt-fields">
      <input type="hidden" name="id" value={id} />
      <label>Opening balance <input name="opening" inputMode="decimal" defaultValue={opening} data-testid={`opening-${id}`} /></label>
      <label>Closing balance <input name="closing" inputMode="decimal" defaultValue={closing} data-testid={`closing-${id}`} /></label>
      <Btn value="balances" testid={`balances-${id}`}>Save</Btn>
      <Said state={state} />
    </form>
  );
}

// A charge code could not match: what is it?
export function Decide({ id, marks, before, same }: { id: number; marks: [string, string][]; before: { mark: string; note: string; label: string } | null; same: { kind: string; ref: string; words: string } | null }) {
  const [state, action] = useFormState(auditAction, initial);
  return (
    <form action={action} className="audit-decide">
      <input type="hidden" name="id" value={id} />
      {same ? (
        <div>
          <span className="subtle">Same amount: {same.words}</span>{" "}
          <input type="hidden" name="kind" value={same.kind} />
          <input type="hidden" name="ref" value={same.ref} />
          <Btn value="same" testid={`row-same-${id}`}>That is it</Btn>
        </div>
      ) : null}
      <div className="receipt-fields">
        <label>
          What is it?
          <select name="mark" defaultValue={before?.mark ?? ""} data-testid={`row-mark-${id}`}>
            <option value="">Pick one</option>
            {marks.map(([k, label]) => <option key={k} value={k}>{label}</option>)}
          </select>
        </label>
        <label>Note <input name="note" maxLength={200} defaultValue={before?.note ?? ""} data-testid={`row-note-${id}`} /></label>
        <Btn value="mark" kind="accent" testid={`row-save-${id}`}>Save</Btn>
      </div>
      {before ? <span className="subtle">Last time for this supplier: {before.label}. Not saved until you press Save.</span> : null}
      <Said state={state} />
    </form>
  );
}

export function Fine({ expense }: { expense: string }) {
  const [state, action] = useFormState(auditAction, initial);
  return (
    <form action={action} className="receipt-fields">
      <input type="hidden" name="expense" value={expense} />
      <label>Note <input name="note" maxLength={200} data-testid={`fine-note-${expense}`} /></label>
      <Btn value="fine" testid={`fine-${expense}`}>It is fine as it is</Btn>
      <Said state={state} />
    </form>
  );
}
