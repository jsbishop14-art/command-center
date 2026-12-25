"use client";

import type { AssistantView } from "@/lib/assistant/view";

type Forms = {
  Act: (p: { what: string; children: React.ReactNode; className?: string; testid?: string }) => React.ReactNode;
  Submit: (p: { children: React.ReactNode; testid?: string }) => React.ReactNode;
};
const STATE = { keep: "Keep it", off: "Not yet", counting: "Counting", ready: "Ready to stop", stopped: "Stopped" } as const;

// Settings, Assistant, Old scheduled checks (CC18): which of Josh's old checks in Claude can be stopped.
export default function OldChecks({ view, Act, Submit }: { view: AssistantView["oldChecks"] } & Forms) {
  return (
    <div id="old-checks" data-testid="old-checks">
      <h3>Old scheduled checks</h3>
      <p className="subtle">
        The checks you scheduled in Claude, and what replaces each one here. Stop an old one only after its replacement has been right for 5 working days in a row. Command Center cannot stop
        them for you. It counts the days its own part ran; if it said something wrong or missed something, press It was wrong.
      </p>
      {view.map((c) => (
        <div key={c.key} className="old-check" data-testid={`old-${c.key}`}>
          <div className="old-main">
            <b>{c.old}</b>
            <span className="subtle">Replaced by: {c.by}</span>
            <span data-testid={`old-says-${c.key}`}>{c.says}</span>
            {c.wrong ? <span className="subtle">{c.wrong}</span> : null}
          </div>
          <span className={c.state === "ready" || c.state === "stopped" ? "badge-set" : "status"} data-testid={`old-state-${c.key}`}>
            {STATE[c.state]}
            {c.state === "counting" ? `: ${c.days} of 5` : ""}
          </span>
          {c.state === "ready" || c.state === "stopped" ? (
            <Act what="old-stopped">
              <input type="hidden" name="key" value={c.key} />
              <input type="hidden" name="on" value={c.state === "ready" ? "1" : "0"} />
              <Submit testid={`old-stop-${c.key}`}>{c.state === "ready" ? "I stopped it" : "It is running again"}</Submit>
            </Act>
          ) : null}
          {c.state === "ready" || c.state === "counting" ? (
            <Act what="old-wrong">
              <input type="hidden" name="key" value={c.key} />
              <Submit testid={`old-wrong-${c.key}`}>It was wrong</Submit>
            </Act>
          ) : null}
        </div>
      ))}
    </div>
  );
}
