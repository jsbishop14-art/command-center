"use client";

import { useEffect, useRef, useState } from "react";
import { useFormState, useFormStatus } from "react-dom";
import { saveSecretAction } from "@/app/actions";
import { assistantAction, type AssistantState } from "@/app/(app)/settings/assistant-actions";
import { disconnectGoogleAction } from "@/app/(app)/settings/feed-actions";
import type { FeatureStatus } from "@/lib/assistant/features";
import { googleConnectHref } from "@/lib/feeds/connect-url";
import type { SecretStatus } from "@/lib/secrets";

// What the Settings cards are made of (docs/mockup/SettingsNew): a card with a title and its switch, rows, a
// form that shows Save once something in it changes, and a button that does one thing.

export type SaveState = { ok?: string | boolean; error?: string };
type Run = (prev: SaveState, form: FormData) => Promise<SaveState>;
type Action = (prev: never, form: FormData) => Promise<SaveState>; // each action names its own state

export function Submit({ children, testid, kind = "ghost" }: { children: React.ReactNode; testid?: string; kind?: string }) {
  const { pending } = useFormStatus();
  return <button className={`btn ${kind}`} type="submit" disabled={pending} data-testid={testid}>{pending ? "Working…" : children}</button>;
}
export function Said({ state, savedId }: { state: SaveState; savedId?: string }) {
  if (state.error) return <span className="error" role="alert">{state.error}</span>;
  return state.ok ? <span className="badge-set" role="status" data-testid={savedId}>{state.ok === true ? "Saved" : state.ok}</span> : null;
}

// Rows that are saved together. Save is there from the first change until it is saved.
export function SaveForm({ what, action, save = "Save", saveId, savedId, testid, children }: { what?: string; action?: Action; save?: string; saveId?: string; savedId?: string; testid?: string; children: React.ReactNode }) {
  const [state, run] = useFormState((action ?? assistantAction) as Run, {});
  const [changed, setChanged] = useState(false);
  useEffect(() => {
    if (state.ok) setChanged(false);
  }, [state]);
  const touched = () => setChanged(true);
  return (
    <form action={run} className="set-form" data-testid={testid} onChange={touched}>
      {what ? <input type="hidden" name="do" value={what} /> : null}
      {children}
      {changed || state.ok || state.error ? (
        <div className="set-save">
          {changed ? <Submit kind="accent" testid={saveId}>{save}</Submit> : null}
          {changed && state.ok ? null : <Said state={state} savedId={savedId} />}
        </div>
      ) : null}
    </form>
  );
}

// One button that does one thing and says what happened.
export function Do({ what, fields = {}, children, testid, kind }: { what: string; fields?: Record<string, string | number>; children: React.ReactNode; testid?: string; kind?: string }) {
  const [state, run] = useFormState(assistantAction, {} as AssistantState);
  return (
    <form action={run} className="press">
      <input type="hidden" name="do" value={what} />
      {Object.entries(fields).map(([k, v]) => <input key={k} type="hidden" name={k} value={v} />)}
      <Submit testid={testid} kind={kind}>{children}</Submit>
      <Said state={state} />
    </form>
  );
}

export function Row({ label, hint, children, testid, htmlFor }: { label: React.ReactNode; hint?: React.ReactNode; children?: React.ReactNode; testid?: string; htmlFor?: string }) {
  const words = <>{label}{hint ? <span className="subtle">{hint}</span> : null}</>;
  return (
    <div className="set-row" data-testid={testid}>
      {htmlFor ? <label className="label" htmlFor={htmlFor}>{words}</label> : <span className="label">{words}</span>}
      {children}
    </div>
  );
}

function Toggle({ on, label, testid, stateId }: { on: boolean; label: string; testid: string; stateId: string }) {
  const { pending } = useFormStatus();
  return (
    <>
      <span className="sr-only" data-testid={stateId}>{on ? "On" : "Off"}</span>
      <button type="submit" role="switch" aria-checked={on} aria-label={label} className="toggle" disabled={pending} data-testid={testid}><span /></button>
    </>
  );
}
// A switch: a feature's own, or one kind of reply.
export function Switch({ what, fields, on, label, testid, stateId, can = true, status }: { what: string; fields: Record<string, string>; on: boolean; label: string; testid: string; stateId: string; can?: boolean; status?: string }) {
  const [state, run] = useFormState(assistantAction, {} as AssistantState);
  return (
    <form action={run} className="press">
      <input type="hidden" name="do" value={what} />
      {Object.entries(fields).map(([k, v]) => <input key={k} type="hidden" name={k} value={v} />)}
      <input type="hidden" name="on" value={on ? "0" : "1"} />
      {status ? <span className="subtle">{status}</span> : null}
      {can ? <Toggle on={on} label={label} testid={testid} stateId={stateId} /> : <strong data-testid={stateId}>{on ? "On" : "Off"}</strong>}
      {state.error ? <span className="error" role="alert">{state.error}</span> : null}
    </form>
  );
}
const FeatureSwitch = ({ f }: { f: FeatureStatus }) => <Switch what="switch" fields={{ key: f.key }} on={f.on} label={f.label} testid={`switch-${f.key}`} stateId={`state-${f.key}`} />;

// What it still needs. Loud only once it is on: a feature that is off is not waiting for anything.
function Setup({ f }: { f: FeatureStatus }) {
  return (
    <>
      {f.held ? <span className="error" data-testid={`held-${f.key}`}>{f.held}</span> : null}
      {f.setup.length ? (
        <span className={f.on ? "finish" : "subtle small"} data-testid={`setup-${f.key}`}>{f.on ? "Finish" : "To set up"}: {f.setup.join("; ")}</span>
      ) : (
        <span className="sr-only" data-testid={`setup-${f.key}`}>Ready</span>
      )}
    </>
  );
}

export function FeatureCard({ f, id, children }: { f: FeatureStatus; id?: string; children?: React.ReactNode }) {
  return (
    <section className="set-card" id={id} data-testid={`feature-${f.key}`}>
      <div className="set-head">
        <div>
          <h3>{f.label}</h3>
          <span className="subtle">{f.detail}</span>
          <Setup f={f} />
        </div>
        <FeatureSwitch f={f} />
      </div>
      {children ? <div className="set-rows">{children}</div> : null}
    </section>
  );
}
// A second switch on the card of the feature it belongs to.
export function FeatureRow({ f }: { f: FeatureStatus }) {
  return (
    <div className="set-row" data-testid={`feature-${f.key}`}>
      <span className="label">{f.label}<span className="subtle">{f.detail}</span><Setup f={f} /></span>
      <FeatureSwitch f={f} />
    </div>
  );
}
export function Card({ title, detail, children, testid, id }: { title: string; detail: string; children: React.ReactNode; testid?: string; id?: string }) {
  return (
    <section className="set-card" data-testid={testid} id={id}>
      <div className="set-head"><div><h3>{title}</h3><span className="subtle">{detail}</span></div></div>
      <div className="set-rows">{children}</div>
    </section>
  );
}

// One key of the secret store. What is saved is never shown back: only that it is, and its last characters.
export function SecretRow({ secret }: { secret: SecretStatus }) {
  const [state, run] = useFormState(saveSecretAction as Run, {});
  const [open, setOpen] = useState(false);
  const box = useRef<HTMLInputElement>(null);
  useEffect(() => {
    if (state.ok) setOpen(false);
  }, [state]);
  useEffect(() => {
    if (open) box.current?.focus();
  }, [open]);
  return (
    <form action={run} className="set-row" data-testid={`secret-${secret.name}`}>
      <span className="label">{secret.label}</span>
      <span className={secret.isSet ? "badge-set" : "badge-unset"} data-testid={`status-${secret.name}`}>{secret.isSet ? `Saved · ${secret.hint}` : "Not set"}</span>
      <input type="hidden" name="name" value={secret.name} />
      {open ? (
        <>
          <input ref={box} type="password" name="value" autoComplete="off" placeholder="Paste it here" aria-label={`${secret.label} value`} />
          <Submit kind="accent" testid={`save-${secret.name}`}>Save</Submit>
          <button type="button" className="btn plain" onClick={() => setOpen(false)}>Cancel</button>
        </>
      ) : (
        <button type="button" className="btn ghost" data-testid={`replace-${secret.name}`} onClick={() => setOpen(true)}>{secret.isSet ? "Replace" : "Add"}</button>
      )}
      {state.error ? <span className="error" role="alert">{state.error}</span> : null}
    </form>
  );
}

// A Google sign-in: connected, or not. `again` is one made before the app needed a further permission.
export function Google({ target, label, hint, state, words, testid, statusId, connectId, disconnectId }: { target: string; label: React.ReactNode; hint?: string; state: "none" | "ready" | "again"; words?: string; testid?: string; statusId?: string; connectId: string; disconnectId?: string }) {
  return (
    <Row label={label} hint={hint} testid={testid}>
      <span className={state === "ready" ? "badge-set" : "badge-unset"} data-testid={statusId}>{state === "ready" ? (words ?? "Connected") : state === "again" ? words : "Not connected"}</span>
      {state !== "ready" ? (
        <a className="btn ghost" href={googleConnectHref(target)} data-testid={connectId}>{state === "again" ? "Connect again" : "Connect"}</a>
      ) : disconnectId ? (
        <form action={disconnectGoogleAction}>
          <input type="hidden" name="target" value={target} />
          <Submit testid={disconnectId}>Disconnect</Submit>
        </form>
      ) : null}
    </Row>
  );
}

const DAYS = ["Sun", "Mon", "Tue", "Wed", "Thu", "Fri", "Sat"];
export function DayPick({ name, chosen, label }: { name: string; chosen: number[]; label: string }) {
  return (
    <fieldset className="day-pick" aria-label={label}>
      {DAYS.map((d, i) => (
        <label key={d}>
          <input type="checkbox" name={name} value={i} defaultChecked={chosen.includes(i)} data-testid={`${name}-${i}`} />
          <span>{d}</span>
        </label>
      ))}
    </fieldset>
  );
}
