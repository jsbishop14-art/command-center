import Link from "next/link";
import { redirect } from "next/navigation";
import { currentUser } from "@/lib/auth";
import { featureOn } from "@/lib/assistant/features";
import { go } from "@/lib/links";
import { linkedTo, listMonths, MARKS, monthName, monthState, offers, savedSummary, type AccountState, type AuditRow, type MonthState, type Offer } from "@/lib/audit/store";
import { money } from "@/lib/receipts/words";
import { whenLabel } from "@/lib/when";
import { AddStatement, Balances, Decide, Fine, Press } from "@/components/audit/AuditForms";

export const dynamic = "force-dynamic";
export const maxDuration = 300;

const day = (d: string) => new Date(`${d}T12:00:00Z`).toLocaleDateString("en-US", { month: "short", day: "numeric", timeZone: "UTC" });
const amount = (c: number) => (c < 0 ? `${money(-c)} in` : money(c));
const dollars = (c: number | null) => (c === null ? "" : (c / 100).toFixed(2));
const marks = Object.entries(MARKS);

function result(r: AuditRow): string {
  if (r.state === "money_in") return "Money in. Nothing to decide";
  if (r.state === "repeat") return "Already here from another file";
  const to = linkedTo(r.id).join(" and ");
  const label = r.mark ? MARKS[r.mark] : "";
  return [label, to ? `Matched to ${to}` : "", r.note].filter(Boolean).join(". ") || "Matched";
}

function Lines({ a, offer, mine }: { a: AccountState; offer: Map<number, Offer>; mine: boolean }) {
  const open = a.rows.filter((r) => r.state === "open");
  const waiting = a.rows.filter((r) => r.state === "waiting");
  const settled = a.rows.filter((r) => r.state !== "open" && r.state !== "waiting");
  return (
    <>
      {open.map((r) => {
        const o = offer.get(r.id);
        return (
          <div key={r.id} className="receipt" data-testid={`row-${r.id}`}>
            <div className="title">{day(r.date)} · {r.text} · {r.cents < 0 ? `${a.kind === "card" ? "Refund or payment" : "Refund"} of ${money(-r.cents)}` : money(r.cents)}</div>
            {mine ? <Decide id={r.id} marks={marks} same={o?.same ?? null} before={o?.before ? { ...o.before, label: `${MARKS[o.before.mark]}${o.before.note ? `, ${o.before.note}` : ""}` } : null} /> : <span className="subtle">Waiting for Josh</span>}
          </div>
        );
      })}
      {waiting.map((r) => (
        <div key={r.id} className="receipt" data-testid={`row-${r.id}`}>
          <div className="title">{day(r.date)} · {r.text} · {amount(r.cents)}</div>
          <div>Job. <Link href="/receipts">Confirm it on the Receipts screen</Link></div>
          {mine ? <Press what="undo" label="Undo" fields={{ id: r.id }} testid={`row-undo-${r.id}`} /> : null}
        </div>
      ))}
      {settled.length ? (
        <details data-testid={`settled-${a.id}`}>
          <summary>{settled.length} settled</summary>
          {settled.map((r) => (
            <div key={r.id} className="receipt">
              <div>{day(r.date)} · {r.text} · {amount(r.cents)}</div>
              <div className="subtle">{result(r)}</div>
              {mine && !a.done && r.state !== "repeat" ? <Press what="undo" label="Undo" fields={{ id: r.id }} testid={`row-undo-${r.id}`} /> : null}
            </div>
          ))}
        </details>
      ) : null}
    </>
  );
}

function Account({ a, month, offer, mine, under = false }: { a: AccountState; month: MonthState; offer: Map<number, Offer>; mine: boolean; under?: boolean }) {
  const covered = a.files.length > 0;
  return (
    <section className={under ? "audit-card" : "card"} data-testid={`account-${a.id}`}>
      <h2>{a.name}{a.last4 ? ` · ending ${a.last4}` : ""}{a.done ? <span className="badge-set"> Reconciled</span> : null}</h2>
      {a.done ? <p className="subtle">{a.loose ? "Every card is reconciled" : `Reconciled ${whenLabel(a.done.at)}`}</p> : null}
      {a.files.map((f) => (
        <div key={f.id} className="receipt" data-testid={`file-${f.id}`}>
          <div>{f.name}{f.none ? "" : ` · ${f.rows} line${f.rows === 1 ? "" : "s"}`}</div>
          {f.none ? null : f.gap === 0 ? <div className="subtle">Opening {money(f.opening!)}, closing {money(f.closing!)}. It adds up.</div> : (
            <div className="error">{f.gap === null ? "The file does not say the opening and closing balance. Enter both from the statement." : `Opening ${money(f.opening!)}, closing ${money(f.closing!)}. They are ${money(Math.abs(f.gap))} apart from the charges, so one is missing or doubled.`}</div>
          )}
          {mine && !month.doneAt && !f.none && f.gap !== 0 ? <Balances id={f.id} opening={dollars(f.opening)} closing={dollars(f.closing)} /> : null}
          {mine && !month.doneAt ? <Press what="remove-file" label={f.none ? "Undo" : "Remove this file"} fields={{ id: f.id }} testid={`remove-file-${f.id}`} /> : null}
        </div>
      ))}
      {mine && !month.doneAt && !a.done ? <AddStatement month={month.month} id={a.id} empty={!covered && !a.loose} /> : null}
      <Lines a={a} offer={offer} mine={mine} />
      {!a.loose && !a.done ? (
        <div className="needs-actions">
          {a.canReconcile && mine ? <Press what="reconcile" label="Reconciled" kind="accent" fields={{ month: month.month, id: a.id }} testid={`reconcile-${a.id}`} /> : <span className="subtle" data-testid={`why-${a.id}`}>{a.why || "Ready for Josh to reconcile"}</span>}
        </div>
      ) : null}
      {!a.loose && a.done && mine ? <Press what="reopen" label="Reopen" fields={{ month: month.month, id: a.id }} testid={`reopen-${a.id}`} /> : null}
      {a.cards.map((c) => <Account key={c.id} a={c} month={month} offer={offer} mine={mine} under />)}
    </section>
  );
}

// The monthly statement audit (CC16 spec section 2). Both logins see it; only Josh decides.
export default function AuditPage({ searchParams }: { searchParams: { m?: string | string[] } }) {
  const user = currentUser();
  if (!user) redirect("/signin");
  if (!featureOn("statement_audit")) redirect("/home");
  const mine = user.role === "josh";
  const months = listMonths();
  const pick = months.find((m) => m.month === searchParams.m) ?? [...months].reverse().find((m) => !m.doneAt) ?? months[0];
  const s = pick ? monthState(pick.month) : null;
  const offer = s ? offers(s.accounts.flatMap((a) => [a, ...a.cards]).flatMap((a) => a.rows)) : new Map<number, Offer>();
  const saved = s ? savedSummary(s.month) : null;
  return (
    <>
      <div className="card">
        <h1>Statement audit</h1>
        <p className="subtle">
          Each month&rsquo;s bank and card statements against EZ Binder&rsquo;s expenses and the receipts Command Center forwarded. It has no connection to your accounting software, so overhead only matches what was forwarded from here and what you mark yourself.
        </p>
        {months.length ? (
          <div className="needs-actions" data-testid="audit-months">
            {months.map((m) => (
              <Link key={m.month} href={`/audit?m=${m.month}`} className={`btn ${m.month === pick?.month ? "accent" : "ghost"}`}>
                {monthName(m.month)}{m.doneAt ? ", done" : ""}
              </Link>
            ))}
          </div>
        ) : (
          <p data-testid="audit-none">No month is open yet. On the 1st, the month that just ended opens here.</p>
        )}
      </div>
      {s ? (
        <>
          <div className="card">
            <h2>{monthName(s.month)}</h2>
            {s.doneAt ? <p data-testid="audit-done">Reconciled {whenLabel(s.doneAt)}.</p> : null}
            {!s.accounts.length ? <p>Add your bank and card accounts in <Link href="/settings#audit-accounts">Settings</Link> first.</p> : null}
            <div className="needs-actions">
              <span className="subtle">{s.expensesAt ? `EZ Binder's expenses read ${whenLabel(s.expensesAt)}` : "EZ Binder's expenses are not read yet"}</span>
              {mine && !s.doneAt ? <Press what="compare" label="Compare again" fields={{ month: s.month }} testid="audit-compare" /> : null}
              {s.started ? <a className="btn ghost" href={`/api/audit/${s.month}`} data-testid="audit-download">Download summary</a> : null}
            </div>
            {saved ? (
              <div className="audit-scroll">
                <table className="money-table" data-testid="audit-summary">
                  <thead><tr><th>Account</th><th>Lines</th><th>Money out</th><th>Money in</th><th>Matched</th><th>Job</th><th>Overhead</th><th>Personal</th><th>Transfer</th><th>Already recorded</th></tr></thead>
                  <tbody>{saved.map((l) => <tr key={l.account}><td>{l.account}</td><td>{l.charges}</td><td>{money(l.out)}</td><td>{money(l.back)}</td><td>{l.matched}</td><td>{l.job}</td><td>{l.overhead}</td><td>{l.personal}</td><td>{l.transfer}</td><td>{l.recorded}</td></tr>)}</tbody>
                </table>
              </div>
            ) : null}
          </div>
          {s.accounts.map((a) => <Account key={a.id} a={a} month={s} offer={offer} mine={mine} />)}
          {s.started ? (
            <div className="card" data-testid="audit-extras">
              <h2>Possible duplicate or unpaid</h2>
              <p className="subtle">Expenses in EZ Binder with no charge on these statements, or entered twice. Fix a real mistake in EZ Binder, then press Compare again. <a href={go({ to: "ezbinder" })} target="_blank" rel="noreferrer">Open EZ Binder</a></p>
              {s.extras.length === 0 ? <p className="subtle">None.</p> : null}
              {s.extras.map((e) => (
                <div key={e.id} className="receipt">
                  <div className="title">{day(e.date)} · {e.supplier} · {money(e.cents)}{e.project ? ` · ${e.project}` : ""}</div>
                  <div>{e.twice ? "Entered twice in EZ Binder" : "No charge found"}</div>
                  {mine && !s.doneAt ? <Fine expense={e.id} /> : null}
                </div>
              ))}
            </div>
          ) : null}
        </>
      ) : null}
    </>
  );
}
