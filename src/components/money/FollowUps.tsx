import Link from "next/link";
import { featureOn } from "@/lib/assistant/features";
import { go, jobPlace } from "@/lib/links";
import { listDue, type Follow } from "@/lib/money/followups";
import { listPayments, METHODS } from "@/lib/money/payments";
import { getSetting } from "@/lib/kanban/state";
import { openJobs } from "@/lib/receipts/item";
import { money } from "@/lib/receipts/words";
import type { Role } from "@/lib/users";
import PaymentForm from "./PaymentForm";

const day = (d: string) => new Date(`${d.slice(0, 10)}T12:00:00Z`).toLocaleDateString("en-US", { month: "short", day: "numeric", year: "numeric", timeZone: "UTC" });
const STATE = { found: "Not prepared yet", preparing: "Being prepared", prepared: "Prepared, waiting for Josh's approval", recording: "Not certain: look in EZ Binder", recorded: "Recorded in EZ Binder", skipped: "Skipped" } as const;

function Due({ f, title, empty }: { f: Follow; title: string; empty: string }) {
  if (!featureOn(f)) return null;
  const list = listDue(f);
  const checked = getSetting(`money_checked_${f}`);
  return (
    <section className="card" id={f} data-testid={f}>
      <h2>{title}</h2>
      {list.length === 0 ? <p className="subtle">{checked ? empty : "Not read from EZ Binder yet. It is read once a day."}</p> : (
        <div className="problems-list">
          {list.map((d, i) => (
            <div key={i} className="row">
              <div>{d.client}: {d.what}{d.cents === null ? "" : `, ${money(d.cents)}`}</div>
              <div className="subtle">{d.project ? `${d.project} · ` : ""}{f === "overdue_invoices" ? "due" : "sent"} {day(d.date)}, {d.days} day{d.days === 1 ? "" : "s"} ago</div>
            </div>
          ))}
        </div>
      )}
      {checked ? <p className="subtle small">Read from EZ Binder {day(checked)}. Draft reply is on the Needs you item.</p> : null}
    </section>
  );
}

// The money follow-up on the Money screen (CC16 spec section 3). Approving happens on the Needs you item.
export default function FollowUps({ viewer }: { viewer: Role }) {
  const payments = featureOn("payments") ? listPayments(viewer) : null;
  const jobs = openJobs().map(({ id, name }) => ({ id, name }));
  return (
    <>
      {payments ? (
        <section className="card" id="payments" data-testid="payments">
          <h2>Payments from clients</h2>
          {payments.length === 0 ? <p className="subtle">None yet.</p> : null}
          {payments.map((p) => (
            <div key={p.id} className="receipt" data-testid={`payment-${p.id}`}>
              <div className="title">{p.client}, {p.label}{p.projectName ? `, ${p.projectName}` : ""}</div>
              <div>{STATE[p.state]}{p.doneAt ? `, ${day(p.doneAt)}` : ""}{p.state === "recording" ? <> <a href={go(jobPlace(p.projectId))} target="_blank" rel="noreferrer">Open in EZ Binder</a></> : null}</div>
              {p.readBack && p.state !== "found" ? <div className="subtle">EZ Binder read back: {p.readBack}</div> : null}
              {p.said ? <div className="subtle">Approved with: &ldquo;{p.said}&rdquo;</div> : null}
              {p.needs ? <div className="receipt-note">{p.needs.replace(" on the Money screen first", " below first")}</div> : null}
              {viewer === "josh" && p.state === "found" ? <PaymentForm p={p} jobs={jobs} methods={METHODS} /> : null}
              {viewer === "josh" && p.open ? <Link href="/needs-you">Open in Needs you</Link> : null}
            </div>
          ))}
        </section>
      ) : null}
      <Due f="overdue_invoices" title="Overdue invoices" empty="Nothing is past due." />
      <Due f="estimate_followups" title="Estimates with no answer" empty="None are waiting longer than the days in Settings." />
    </>
  );
}
