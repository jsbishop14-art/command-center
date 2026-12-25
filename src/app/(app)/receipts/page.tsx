import { redirect } from "next/navigation";
import { currentUser } from "@/lib/auth";
import { receiptsPage, type ReceiptCard } from "@/lib/receipts/view";
import { whenLabel } from "@/lib/when";
import { AddReceipts, OpenReceipt, ReceiptRow } from "@/components/receipts/ReceiptForms";

export const dynamic = "force-dynamic";
export const maxDuration = 300; // the first photo after a restart can take a minute

const monthName = (m: string) => new Date(`${m}-15T12:00:00Z`).toLocaleDateString("en-US", { month: "long", year: "numeric", timeZone: "UTC" });
const done = (r: ReceiptCard) =>
  `${r.state === "sent" ? "Overhead, forwarded to accounting" : r.state === "personal" ? "Personal, sent nowhere" : r.state === "back" ? "Not a receipt" : `In EZ Binder: ${r.project?.name ?? ""}${r.lineName ? `, ${r.lineName}` : ""}`}, ${whenLabel(r.filedAt)}`;

// Receipts (CC16 spec section 1). Both logins see it; only Josh has the buttons that file something.
export default function ReceiptsPage() {
  const user = currentUser();
  if (!user) redirect("/signin");
  const v = receiptsPage(user.role);
  if (!v.on) redirect("/home");
  const mine = user.role === "josh";
  return (
    <>
      <div className="card">
        <h1>Receipts</h1>
        <p className="subtle">Found in work email, or dropped here. Nothing is entered or forwarded until Josh confirms it. A job receipt goes to EZ Binder only, overhead to accounting only.</p>
        <AddReceipts />
      </div>
      {v.unsure.length || v.check.length ? (
        <div className="card" data-testid="receipts-check">
          <h2>Please check</h2>
          {v.unsure.map((r) => <ReceiptRow key={r.id} r={r} mine={mine} />)}
          {v.check.map((r) => <ReceiptRow key={r.id} r={r} mine={mine} label={done(r)} />)}
        </div>
      ) : null}
      <div className="card" data-testid="receipts-open">
        <h2>To confirm{v.open.length ? ` · ${v.open.length}` : ""}</h2>
        {v.open.length === 0 ? <p className="subtle">Nothing to confirm.</p> : null}
        {v.open.map((r) => <OpenReceipt key={r.id} r={r} jobs={v.jobs} mine={mine} />)}
      </div>
      <div className="card" data-testid="receipts-aside">
        <h2>Not on a business card</h2>
        <p className="subtle">Paid with a card that is not on the list in Settings, or no card ending could be read.</p>
        {v.aside.length === 0 ? <p className="subtle">None.</p> : null}
        {v.aside.map((r) => <ReceiptRow key={r.id} r={r} mine={mine} />)}
      </div>
      <div className="card" data-testid="receipts-suggestions">
        <h2>How often the first suggestion was right</h2>
        {v.suggestions.length === 0 ? <p className="subtle">No receipts with a choice of lines yet.</p> : null}
        {v.suggestions.map((s) => (
          <div key={s.month} className="row">{monthName(s.month)}: {s.right} of {s.of} ({Math.round((100 * s.right) / s.of)}%)</div>
        ))}
      </div>
      <div className="card" data-testid="receipts-done">
        <h2>Done</h2>
        {v.done.length === 0 ? <p className="subtle">None yet.</p> : null}
        {v.done.map((r) => <ReceiptRow key={r.id} r={{ ...r, note: r.state === "check" ? r.note : "" }} mine={mine} label={done(r)} />)}
      </div>
    </>
  );
}
