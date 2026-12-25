"use client";

import type { AssistantView } from "@/lib/assistant/view";

type Forms = {
  Act: (p: { what: string; children: React.ReactNode; className?: string; testid?: string }) => React.ReactNode;
  Submit: (p: { children: React.ReactNode; testid?: string }) => React.ReactNode;
};

// Settings, Assistant, Money (CC16): the accounts the statement audit checks, and the days before an
// estimate with no answer comes up.
export default function MoneySettings({ view, Act, Submit }: { view: AssistantView["money"] } & Forms) {
  return (
    <div id="audit-accounts" data-testid="money-settings">
      <h3>Accounts for the statement audit</h3>
      <p className="subtle">Only the last 4 digits are ever kept. A credit card account lists its cards under it, and each card is checked on its own. Only Josh can change these.</p>
      {view.accounts.map((a) => (
        <div key={a.id} data-testid={`account-${a.id}`}>
          <Act what="account-remove">
            <input type="hidden" name="id" value={a.id} />
            <span className="label">
              {a.name}{a.last4 ? ` (${a.last4})` : ""}
              <span className="subtle" style={{ display: "block", fontWeight: 400 }}>
                {a.kind === "bank" ? "Bank account" : a.cards.length ? `Credit card: ${a.cards.join(", ")}` : "Credit card"}
              </span>
            </span>
            <Submit testid="account-remove">Remove</Submit>
          </Act>
          {a.mapped.map((m) => (
            <Act key={m.id} what="account-columns">
              <input type="hidden" name="id" value={m.id} />
              <span className="label subtle">The columns of {m.name}&rsquo;s CSV are remembered</span>
              <Submit testid="account-columns">Ask again next time</Submit>
            </Act>
          ))}
        </div>
      ))}
      <Act what="account-add" testid="account-add-form">
        <label>Name <input name="name" data-testid="account-name" style={{ maxWidth: 200 }} /></label>
        <label>
          Kind{" "}
          <select name="kind" data-testid="account-kind">
            <option value="bank">Bank account</option>
            <option value="card">Credit card</option>
          </select>
        </label>
        <label>Last 4 digits <input name="last4" inputMode="numeric" maxLength={4} data-testid="account-last4" style={{ maxWidth: 90 }} /></label>
        <label>
          Cards under it, one per line: a name and its last 4 digits
          <textarea name="cards" rows={4} data-testid="account-cards" />
        </label>
        <Submit testid="account-add">Add</Submit>
      </Act>

      <h3>Estimates with no answer</h3>
      <Act what="estimate-days">
        <label>Days after it was sent <input name="days" inputMode="numeric" defaultValue={view.estimateDays} data-testid="estimate-days" style={{ maxWidth: 90 }} /></label>
        <Submit testid="estimate-days-save">Save</Submit>
      </Act>
    </div>
  );
}
