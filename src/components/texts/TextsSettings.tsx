"use client";

import type { AssistantView } from "@/lib/assistant/view";
import { whenLabel } from "@/lib/when";

type Forms = {
  Act: (p: { what: string; children: React.ReactNode; className?: string; testid?: string }) => React.ReactNode;
  Submit: (p: { children: React.ReactNode; testid?: string }) => React.ReactNode;
};

// Settings, Assistant, Texts and calls: his number, the urgent wait, and what macOS allows.
export default function TextsSettings({ view, Act, Submit }: { view: AssistantView["texts"] } & Forms) {
  return (
    <div id="texts" data-testid="texts-settings">
      <h3>Texts and calls</h3>
      <Act what="texts">
        <label>Josh&rsquo;s mobile number <input name="number" inputMode="tel" defaultValue={view.number} data-testid="my-number" style={{ maxWidth: 180 }} /></label>
        <label>Urgent after <input name="hours" inputMode="decimal" defaultValue={view.hours} data-testid="urgent-hours" style={{ maxWidth: 70 }} /> hours</label>
        <Submit testid="texts-save">Save</Submit>
      </Act>
      <p className="subtle">The urgent alert texts this number and no other. Only time inside alert hours counts toward the wait.</p>
      {view.unmatched.length ? (
        <p className="error" data-testid="people-unmatched">
          These lines under People and cards match nobody, so they do nothing. Use a phone number instead: {view.unmatched.join(", ")}
        </p>
      ) : null}
      <Act what="texts-check">
        <span className="label">
          What macOS allows
          <span className="subtle" style={{ display: "block", fontWeight: 400 }}>
            Checks without sending anything. Full steps are in docs/guides/texts_setup.md.
          </span>
        </span>
        <span className="status">{view.check ? `Checked ${whenLabel(view.check.at)}` : "Not checked yet"}</span>
        <Submit testid="texts-check">Check</Submit>
      </Act>
      {view.check?.list.map((p) => (
        <div key={p.key} className="secret-row" data-testid={`permission-${p.key}`}>
          <span className="label">{p.label}</span>
          <span className={p.ready ? "badge-set" : "error"} style={{ flex: "1 1 260px" }}>{p.detail}</span>
        </div>
      ))}
    </div>
  );
}
