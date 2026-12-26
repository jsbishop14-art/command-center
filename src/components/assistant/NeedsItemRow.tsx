"use client";

import Link from "next/link";
import { useRef, useState } from "react";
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
// snooze. A pinned item has no snooze, a locked one no finish or skip. All text is shown as plain text.
// `number` is its number in the summary. `first` is the one opened up on Home, whose head already says where
// it is from.
export default function NeedsItemRow({ item, snoozeDefault, number, first = false }: { item: NeedsItem; snoozeDefault: string; number?: string; first?: boolean }) {
  const [state, action] = useFormState(needsYouAction, initial);
  const [snoozing, setSnoozing] = useState(false);
  const [copied, setCopied] = useState(false);
  const words = useRef<HTMLTextAreaElement>(null);
  return (
    <form action={action} className="needs-row" data-testid={`needs-${item.source}-${item.sourceRef}`}>
      <input type="hidden" name="id" value={item.id} />
      <div className="needs-main">
        <div className="title">
          {number ? `${number}. ` : ""}
          {item.title}
          {item.pinned ? <span className="needs-pin">Pinned</span> : null}
        </div>
        {item.detail ? <div>{item.detail}</div> : null}
        {item.messageText ? <blockquote className="needs-quote">{item.messageText}</blockquote> : null}
        {item.draft !== null ? (
          <div className="needs-draft">
            {/* key: new words from the server replace what is in the box. */}
            <textarea key={item.draft} ref={words} name="draft" rows={Math.min(12, item.draft.split("\n").length + Math.ceil(item.draft.length / 80))} defaultValue={item.draft} aria-label="Words you can change" data-testid="needs-draft" />
            <button
              className="btn ghost"
              type="button"
              data-testid="needs-copy"
              onClick={async () => {
                try {
                  await navigator.clipboard.writeText(words.current?.value ?? "");
                  setCopied(true);
                  setTimeout(() => setCopied(false), 1500);
                } catch {
                  words.current?.select(); // the browser refused: ready for him to copy by hand
                }
              }}
            >
              {copied ? "Copied" : "Copy"}
            </button>
          </div>
        ) : null}
        <div className="subtle">
          {first ? (item.job ?? "") : `${item.sourceLabel}${item.job ? ` · ${item.job}` : ""} · ${whenLabel(item.arrivedAt)}`}
          {item.snoozedUntil ? ` · snoozed until ${whenLabel(item.snoozedUntil)}` : ""}
        </div>
      </div>
      <div className="needs-actions">
        {item.actions.map((a) =>
          a.kind === "run" ? (
            <Btn key={a.label} value={`run:${a.run}`} kind="accent" testid={`needs-run-${a.run}`}>
              {a.label}
            </Btn>
          ) : /^\/(api|go)\//.test(a.href) ? (
            // A route that redirects elsewhere needs a full page load, not an in-app one.
            <a key={a.label} className="btn accent" href={a.href} {...(a.href.startsWith("/go/") ? { target: "_blank", rel: "noreferrer" } : {})}>
              {a.label}
            </a>
          ) : (
            <Link key={a.label} className="btn accent" href={a.href}>
              {a.label}
            </Link>
          ),
        )}
        {item.locked ? null : (
          <>
            <Btn value="finish" testid="needs-finish">Done</Btn>
            <Btn value="skip" testid="needs-skip">Skip</Btn>
          </>
        )}
        {item.pinned ? null : (
          <button className="btn ghost plain" type="button" aria-expanded={snoozing} data-testid="needs-snooze" onClick={() => setSnoozing((v) => !v)}>
            {first ? "Later" : "Snooze"}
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
