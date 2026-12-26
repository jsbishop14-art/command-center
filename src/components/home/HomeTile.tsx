"use client";

import Link from "next/link";
import { useFormState, useFormStatus } from "react-dom";
import { needsYouAction, type NeedsState } from "@/app/(app)/needs-you/actions";
import type { tileButton } from "@/lib/home/view";

const initial: NeedsState = {};
export type Tile = { id: number; key: string; tag: [string, string]; title: string; under: string; button: ReturnType<typeof tileButton>; later: boolean };

function Go({ value, kind, testid, children }: { value: string; kind: string; testid: string; children: React.ReactNode }) {
  const { pending } = useFormStatus();
  return <button className={`btn ${kind}`} type="submit" name="do" value={value} disabled={pending} data-testid={testid}>{children}</button>;
}

// One of the four that come after the one opened up: what it is, one button, and Later (8:00 AM tomorrow).
export default function HomeTile({ tile, until }: { tile: Tile; until: string }) {
  const [state, action] = useFormState(needsYouAction, initial);
  const b = tile.button;
  return (
    <form action={action} className="tile" data-testid={`tile-${tile.key}`}>
      <input type="hidden" name="id" value={tile.id} />
      <input type="hidden" name="until" value={until} />
      <span className={`tag ${tile.tag[1]}`}>{tile.tag[0]}</span>
      <div className="words">
        <strong>{tile.title}</strong>
        {tile.under ? <span className="subtle">{tile.under}</span> : null}
      </div>
      <div className="needs-actions">
        {b.kind === "finish" ? (
          <Go value="finish" kind="ghost" testid="tile-do">{b.label}</Go>
        ) : b.kind === "run" ? (
          <Go value={`run:${b.run}`} kind="ghost" testid="tile-do">{b.label}</Go>
        ) : /^\/(api|go)\//.test(b.href) ? (
          <a className="btn ghost" data-testid="tile-do" href={b.href} {...(b.href.startsWith("/go/") ? { target: "_blank", rel: "noreferrer" } : {})}>{b.label}</a>
        ) : (
          <Link className="btn ghost" data-testid="tile-do" href={b.href}>{b.label}</Link>
        )}
        {tile.later ? <Go value="snooze" kind="plain" testid="tile-later">Later</Go> : null}
      </div>
      {state.error ? <span className="error" role="alert">{state.error}</span> : null}
      {state.ok ? <span className="badge-set" role="status">{state.ok}</span> : null}
    </form>
  );
}
