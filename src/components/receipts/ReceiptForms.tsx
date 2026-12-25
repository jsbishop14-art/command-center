"use client";

import { useFormState, useFormStatus } from "react-dom";
import { dropReceipts, lookForReceipts, receiptAction, type ReceiptState } from "@/app/(app)/receipts/actions";
import type { ReceiptCard } from "@/lib/receipts/view";
import DropZone from "./DropZone";

const initial: ReceiptState = {};

function Btn({ value, children, kind = "ghost", testid }: { value?: string; children: React.ReactNode; kind?: string; testid: string }) {
  const { pending } = useFormStatus();
  return (
    <button className={`btn ${kind}`} type="submit" {...(value ? { name: "do", value } : {})} disabled={pending} data-testid={testid}>
      {pending && !value ? "Working…" : children}
    </button>
  );
}
const Said = ({ state }: { state: ReceiptState }) => (
  <>
    {state.ok ? <span className="badge-set" role="status">{state.ok}</span> : null}
    {state.error ? <span className="error" role="alert">{state.error}</span> : null}
  </>
);

export function AddReceipts() {
  const [found, look] = useFormState(lookForReceipts, initial);
  const [dropped, drop] = useFormState(dropReceipts, initial);
  return (
    <>
      <form action={look} className="secret-row">
        <span className="label">Look in work email now</span>
        <Btn testid="receipts-look">Look now</Btn>
        <Said state={found} />
      </form>
      <form action={drop} className="secret-row">
        <DropZone accept="image/*,application/pdf" label="Drop photos or PDFs of receipts here, or press to pick them" testid="receipts-file" multiple send />
        <Btn testid="receipts-add">Add</Btn>
        <Said state={dropped} />
      </form>
    </>
  );
}

function Facts({ r }: { r: ReceiptCard }) {
  return (
    <>
      {r.note ? <div className="receipt-note" data-testid={`receipt-note-${r.id}`}>{r.note}</div> : null}
      <div className="subtle">
        {[r.items.length ? r.items.join(", ") : "", r.po ? `PO: ${r.po}` : "No PO", r.cards.length ? `Card ${r.cards.join(" and ")}` : "No card ending", r.tax ? `Tax ${r.tax}` : "", r.source === "statement" ? "From a statement, no receipt" : r.fileName].filter(Boolean).join(" · ")}
      </div>
      {r.see ? (
        <a href={r.see.href} target="_blank" rel="noreferrer" className="subtle">{r.see.label}</a>
      ) : null}
    </>
  );
}

// One receipt waiting for him. Without `mine` (Christine) it is shown with no buttons.
export function OpenReceipt({ r, jobs, mine }: { r: ReceiptCard; jobs: { id: string; name: string }[]; mine: boolean }) {
  const [state, action] = useFormState(receiptAction, initial);
  const more = r.allLines.filter((l) => !r.lines.some((c) => c.id === l.id));
  if (!mine) {
    return (
      <div className="receipt" id={`r${r.id}`} data-testid={`receipt-${r.id}`}>
        <div className="title">{r.name}</div>
        <Facts r={r} />
        <div className="subtle">{r.project ? `Looks like ${r.project.name}${r.lines[0] ? `, ${r.lines[0].name}` : ""}` : "Which job is not known yet"}. Waiting for Josh.</div>
      </div>
    );
  }
  return (
    <form
      action={action}
      className="receipt"
      id={`r${r.id}`}
      data-testid={`receipt-${r.id}`}
      // Enter in a box would press the first button and file it.
      onKeyDown={(e) => {
        if (e.key === "Enter" && (e.target as HTMLElement).tagName === "INPUT") e.preventDefault();
      }}
    >
      <input type="hidden" name="id" value={r.id} />
      <input type="hidden" name="project" value={r.project?.id ?? ""} />
      <div className="title">{r.name}</div>
      <Facts r={r} />
      <div className="receipt-fields">
        <label>Supplier <input name="supplier" key={r.supplier} defaultValue={r.supplier} data-testid="receipt-supplier" /></label>
        <label>Date <input type="date" name="date" key={r.date} defaultValue={r.date} data-testid="receipt-date" /></label>
        <label>Total, minus for a refund <input name="total" inputMode="decimal" key={r.total} defaultValue={r.total} data-testid="receipt-total" /></label>
      </div>
      <div className="receipt-fields">
        <label>
          Job{" "}
          <select name="job" key={r.project?.id ?? ""} defaultValue={r.project?.id ?? r.likely[0]?.id ?? ""} data-testid="receipt-job">
            <option value="">Pick a job</option>
            {[...r.likely, ...jobs.filter((j) => !r.likely.some((l) => l.id === j.id))].map((j) => (
              <option key={j.id} value={j.id}>{j.name}</option>
            ))}
          </select>
        </label>
        <Btn value="pick" testid="receipt-pick">{r.project ? "Change the job" : "Use this job"}</Btn>
      </div>
      {r.project ? (
        <fieldset className="receipt-lines" key={r.project.id}>
          <legend>Line item on {r.project.name}</legend>
          {r.allLines.length === 0 ? <p className="subtle">This job has no line items in EZ Binder.</p> : null}
          {r.lines.map((l, i) => (
            <label key={l.id} data-testid={`receipt-line-${i}`}>
              <input type="radio" name="line" value={l.id} defaultChecked={i === 0} /> {l.name} <span className="subtle">{l.why}</span>
            </label>
          ))}
          {more.length ? (
            <details>
              <summary data-testid="receipt-all-lines">All lines</summary>
              {more.map((l) => (
                <label key={l.id}>
                  <input type="radio" name="line" value={l.id} /> {l.name} {l.code ? <span className="subtle">{l.code}</span> : null}
                </label>
              ))}
            </details>
          ) : null}
        </fieldset>
      ) : null}
      {state.again ? (
        <div className="receipt-note" role="alert">
          {state.again.why}. Nothing was done.{" "}
          <Btn value={state.again.do} kind="danger" testid="receipt-again">{state.again.do.startsWith("enter") ? "Enter it anyway" : "Send it anyway"}</Btn>
        </div>
      ) : null}
      <div className="needs-actions">
        {r.project ? <Btn value="enter" kind="accent" testid="receipt-enter">Enter in EZ Binder</Btn> : null}
        {r.source === "statement" ? (
          <Btn value="back" testid="receipt-back">Send back to the audit</Btn>
        ) : (
          <>
            <Btn value="overhead" testid="receipt-overhead">Overhead</Btn>
            <Btn value="personal" testid="receipt-personal">Personal</Btn>
            <Btn value="back" testid="receipt-back">Not a receipt</Btn>
          </>
        )}
      </div>
      <Said state={state} />
    </form>
  );
}

// The shorter rows: not certain, not on a business card, to check, and done.
export function ReceiptRow({ r, mine, label }: { r: ReceiptCard; mine: boolean; label?: string }) {
  const [state, action] = useFormState(receiptAction, initial);
  const buttons =
    r.state === "entering"
      ? r.filedAs === "job"
        ? [["look", "Look again"]]
        : [["was-sent", "It was sent"], ["not-sent", "It was not sent"]]
      : r.state === "aside"
        ? [["anyway", "File it anyway"], ["personal", "Personal"], ["back", "Not a receipt"]]
        : (r.state === "personal" || r.state === "back") && r.source !== "statement"
          ? [["reopen", "Put it back on the list"]]
          : [];
  return (
    <form action={action} className="receipt" id={`r${r.id}`} data-testid={`receipt-${r.id}`}>
      <input type="hidden" name="id" value={r.id} />
      <div className="title">{r.name}</div>
      {label ? <div>{label}</div> : null}
      <Facts r={r} />
      {r.fix && r.note ? <a href={r.fix.href} target="_blank" rel="noreferrer">{r.fix.label}</a> : null}
      {mine && buttons.length ? (
        <div className="needs-actions">
          {buttons.map(([v, words]) => (
            <Btn key={v} value={v} testid={`receipt-${v}`}>{words}</Btn>
          ))}
        </div>
      ) : null}
      <Said state={state} />
    </form>
  );
}
