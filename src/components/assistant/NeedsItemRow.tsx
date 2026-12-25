"use client";

import Link from "next/link";
import { useState } from "react";
import { useFormState, useFormStatus } from "react-dom";
import { needsYouAction, type NeedsState } from "@/app/(app)/needs-you/actions";
import type { NeedsItem } from "@/lib/needs/store";
import { whenLabel } from "@/lib/when";

const initial: NeedsState = {};

function Btn({ value, children, kind = "ghost", testid }: { value: string; children: React.ReactNode; kind?: string; testid: string }) {
  const { pending } = useFormStatus();
  return (
    <button className={`btn ${kind}`} type="submit" name="do" value={value} disabled={pending} data-testid={testid}>
      {children}
    </button>
  );
}

// One Needs you item: title, source, job, when it arrived, its own buttons, then finish, skip and
// snooze. A pinned item has no snooze. All text is shown as plain text.
export default function NeedsItemRow({ item, snoozeDefault }: { item: NeedsItem; snoozeDefault: string }) {
  const [state, action] = useFormState(needsYouAction, initial);
  const [snoozing, setSnoozing] = useState(false);
  return (
    <form action={action} className="needs-row" data-testid={`needs-${item.source}-${item.sourceRef}`}>
      <input type="hidden" name="id" value={item.id} />
      <div className="needs-main">
        <div className="title">
          {item.title}
          {item.pinned ? <span className="needs-pin">Pinned</span> : null}
        </div>
        {item.detail ? <div>{item.detail}</div> : null}
        {item.messageText ? <blockquote className="needs-quote">{item.messageText}</blockquote> : null}
        <div className="subtle">
          {item.sourceLabel}
          {item.job ? ` · ${item.job}` : ""} · {whenLabel(item.arrivedAt)}
          {item.snoozedUntil ? ` · snoozed until ${whenLabel(item.snoozedUntil)}` : ""}
        </div>
      </div>
      <div className="needs-actions">
        {item.actions.map((a) =>
          a.kind === "run" ? (
            <Btn key={a.label} value={`run:${a.run}`} kind="accent" testid={`needs-run-${a.run}`}>
              {a.label}
            </Btn>
          ) : a.href.startsWith("/api/") ? (
            // A route that redirects elsewhere needs a full page load, not an in-app one.
            <a key={a.label} className="btn accent" href={a.href}>
              {a.label}
            </a>
          ) : (
            <Link key={a.label} className="btn accent" href={a.href}>
              {a.label}
            </Link>
          ),
        )}
        <Btn value="finish" testid="needs-finish">Done</Btn>
        <Btn value="skip" testid="needs-skip">Skip</Btn>
        {item.pinned ? null : (
          <button className="btn ghost" type="button" aria-expanded={snoozing} data-testid="needs-snooze" onClick={() => setSnoozing((v) => !v)}>
            Snooze
          </button>
        )}
      </div>
      {snoozing && !item.pinned ? (
        <div className="needs-snooze">
          <label>
            Until (Eastern){" "}
            <input
              type="datetime-local"
              name="until"
              defaultValue={snoozeDefault}
              data-testid="needs-until"
              // Enter here would press the form's first button, which may be the item's own action.
              onKeyDown={(e) => {
                if (e.key === "Enter") e.preventDefault();
              }}
            />
          </label>
          <Btn value="snooze" kind="accent" testid="needs-snooze-save">Snooze until then</Btn>
        </div>
      ) : null}
      {state.error ? <span className="error" role="alert">{state.error}</span> : null}
      {state.ok ? <span className="badge-set" role="status">{state.ok}</span> : null}
    </form>
  );
}
