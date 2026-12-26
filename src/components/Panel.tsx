"use client";

import Link from "next/link";
import { useRef, useState } from "react";

// A button that opens a panel over the page it is on (docs/mockup/HomePanels). The X, Escape and a press on
// the dimmed page close it, and the page behind is where it was. It is the browser's own dialog, so the
// keyboard stays inside it and goes back to the button afterwards. What is in it is only made while it is open.
export default function Panel({ button, className, testid, title, note, foot, children, attrs = {} }: { button: React.ReactNode; className: string; testid?: string; title: string; note?: string; foot?: { label: string; href: string }; children: React.ReactNode; attrs?: Record<`data-${string}`, string> }) {
  const dialog = useRef<HTMLDialogElement>(null);
  const [open, setOpen] = useState(false);
  const show = () => {
    setOpen(true);
    dialog.current?.showModal();
  };
  return (
    <>
      <button type="button" className={className} aria-haspopup="dialog" data-testid={testid} onClick={show} {...attrs}>
        {button}
      </button>
      <dialog
        ref={dialog}
        className="panel"
        aria-label={title}
        data-testid={testid ? `${testid}-panel` : undefined}
        onClose={() => setOpen(false)}
        // Only a press that lands on the dialog itself is on the dimmed page: what is in it fills it.
        onClick={(e) => {
          if (e.target === e.currentTarget) dialog.current?.close();
        }}
      >
        {open ? (
          <div className="panel-in">
            <div className="panel-head">
              <h2>{title}</h2>
              <button type="button" className="panel-x" aria-label="Close" onClick={() => dialog.current?.close()}>×</button>
            </div>
            {note ? <p className="panel-note">{note}</p> : null}
            {children}
            {foot ? <Link className="panel-foot" href={foot.href}>{foot.label}</Link> : null}
          </div>
        ) : null}
      </dialog>
    </>
  );
}
