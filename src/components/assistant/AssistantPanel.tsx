"use client";

import { useState } from "react";
import { useFormState, useFormStatus } from "react-dom";
import { assistantAction, type AssistantState } from "@/app/(app)/settings/assistant-actions";
import type { AssistantView } from "@/lib/assistant/view";
import { whenLabel } from "@/lib/when";
import Meters from "./Meters";
import TextsSettings from "@/components/texts/TextsSettings";
import MoneySettings from "./MoneySettings";
import DaySettings from "./DaySettings";
import OldChecks from "./OldChecks";
import SweepSettings from "@/components/sweep/SweepSettings";

const initial: AssistantState = {};
const DAYS = ["Sun", "Mon", "Tue", "Wed", "Thu", "Fri", "Sat"];

function Submit({ children, testid, danger }: { children: React.ReactNode; testid?: string; danger?: boolean }) {
  const { pending } = useFormStatus();
  return (
    <button className={`btn ${danger ? "danger" : "ghost"}`} type="submit" disabled={pending} data-testid={testid}>
      {pending ? "Working…" : children}
    </button>
  );
}

// A form that saves one thing and says what happened.
function Act({ what, children, className = "secret-row", testid }: { what: string; children: React.ReactNode; className?: string; testid?: string }) {
  const [state, action] = useFormState(assistantAction, initial);
  return (
    <form action={action} className={className} data-testid={testid}>
      <input type="hidden" name="do" value={what} />
      {children}
      {state.ok ? <span className="badge-set" role="status">{state.ok}</span> : null}
      {state.error ? <span className="error" role="alert">{state.error}</span> : null}
    </form>
  );
}

function DayBoxes({ name, chosen, legend }: { name: string; chosen: number[]; legend: string }) {
  return (
    <fieldset className="day-boxes">
      <legend>{legend}</legend>
      {DAYS.map((d, i) => (
        <label key={d}>
          <input type="checkbox" name={name} value={i} defaultChecked={chosen.includes(i)} data-testid={`${name}-${i}`} /> {d}
        </label>
      ))}
    </fieldset>
  );
}

function SweepForm({ sweep }: { sweep: AssistantView["sweep"] }) {
  const [times, setTimes] = useState(sweep.times);
  return (
    <>
      <Act what="sweep" testid="sweep-form">
        <DayBoxes name="day" chosen={sweep.days} legend="Days" />
        <fieldset className="day-boxes">
          <legend>Times (Eastern)</legend>
          {times.map((t, i) => (
            <input key={i} type="time" name="time" defaultValue={t} aria-label={`Sweep time ${i + 1}`} data-testid={`sweep-time-${i}`} />
          ))}
          <button className="btn ghost" type="button" data-testid="sweep-add-time" onClick={() => setTimes((v) => [...v, ""])}>
            Add a time
          </button>
        </fieldset>
        <Submit testid="sweep-save">Save</Submit>
      </Act>
      <p className="subtle">Clear a time and save to remove it.</p>
      <Act what="sweep-now">
        <span className="label">
          <span data-testid="sweep-next">{sweep.next ? `Next sweep ${whenLabel(sweep.next)}` : "Not scheduled: the Scheduled sweep switch is off"}</span>
          <span className="subtle" data-testid="sweep-last" style={{ display: "block", fontWeight: 400 }}>
            {sweep.last ? `Last sweep ${whenLabel(sweep.last.startedAt)}. ${sweep.last.result}` : "No sweep has run yet"}
          </span>
        </span>
        <Submit testid="sweep-now">Run now</Submit>
      </Act>
    </>
  );
}

const CONNECTION: Record<AssistantView["connector"]["state"], string> = {
  not_connected: "Not connected",
  connected: "Connected",
  refused: "Sign-in refused",
  reconnect: "Needs you to sign in again",
};

function EzConnection({ c, installed }: { c: AssistantView["connector"]; installed: boolean }) {
  return (
    <div data-testid="ez-connector">
      <div className="secret-row">
        <span className="label">
          <span data-testid="ez-state">{CONNECTION[c.state]}</span>
          {c.detail ? <span className="subtle" data-testid="ez-detail" style={{ display: "block", fontWeight: 400 }}>{c.detail}</span> : null}
        </span>
        <span className="status">{c.tools.checkedAt ? `EZ Binder's tools checked ${whenLabel(c.tools.checkedAt)}` : ""}</span>
        {!c.on ? (
          <span className="subtle">Turn on its switch above to connect.</span>
        ) : c.state === "connected" ? null : (
          <a className="btn ghost" href="/api/auth/ezbinder/start" data-testid="ez-connect">
            {c.state === "reconnect" ? "Reconnect" : "Connect"}
          </a>
        )}
      </div>
      {c.on && c.state === "connected" ? (
        <Act what="ez-test">
          <span className="label">Read the job list from EZ Binder</span>
          <Submit testid="ez-test">Test</Submit>
        </Act>
      ) : null}
      {c.state === "connected" || c.state === "reconnect" ? (
        <Act what="ez-disconnect">
          <span className="label">Forget the sign-in</span>
          <Submit testid="ez-disconnect">Disconnect</Submit>
        </Act>
      ) : null}
      {!installed ? (
        <p className="subtle" data-testid="ez-practice">
          Practice only: this copy uses made-up EZ Binder data. On the Mac mini, run the installer once to use the real one.
        </p>
      ) : null}
    </div>
  );
}

const PEOPLE: { key: keyof AssistantView["people"]; label: string; hint: string }[] = [
  { key: "cardEndings", label: "Business card endings", hint: "The last 4 digits, one per line" },
  { key: "workContacts", label: "Work contacts", hint: "A number, email or name from Contacts, one per line" },
  { key: "groupChats", label: "Group chats to include", hint: "The group's name, one per line" },
  { key: "leaveOut", label: "People to leave out", hint: "A number, email or name from Contacts, one per line. Never read or listed" },
];

export default function AssistantPanel({ view }: { view: AssistantView }) {
  return (
    <div data-testid="assistant-panel">
      <h3>Token meters</h3>
      <Meters meters={view.meters} />
      <Act what="cap">
        <label className="label" htmlFor="weekly-cap">Weekly cap for Command Center, in tokens (empty = no cap)</label>
        <input id="weekly-cap" name="cap" inputMode="numeric" defaultValue={view.cap?.toLocaleString("en-US") ?? ""} data-testid="weekly-cap" style={{ maxWidth: 160 }} />
        <Submit testid="weekly-cap-save">Save</Submit>
      </Act>
      {view.meters.cap.reached ? (
        <Act what="cap-override">
          <span className="label" data-testid="cap-reached">The cap is reached, so Claude is stopped. Everything else keeps working.</span>
          <Submit testid="cap-override">Override until Monday</Submit>
        </Act>
      ) : null}
      <Act what="models">
        <span className="label">Claude models</span>
        <label>Sorting <input name="sorting" defaultValue={view.models.sorting} data-testid="model-sorting" style={{ maxWidth: 160 }} /></label>
        <label>Drafting <input name="drafting" defaultValue={view.models.drafting} data-testid="model-drafting" style={{ maxWidth: 160 }} /></label>
        <Submit>Save</Submit>
      </Act>

      <h3>Features</h3>
      <p className="subtle">Every one is off until you turn it on.</p>
      {view.features.map((f) => (
        <Act key={f.key} what="switch" testid={`feature-${f.key}`}>
          <input type="hidden" name="key" value={f.key} />
          <input type="hidden" name="on" value={f.on ? "0" : "1"} />
          <span className="label">
            {f.label}
            <span className="subtle" style={{ display: "block", fontWeight: 400 }}>{f.detail}</span>
            {f.held ? <span className="error" data-testid={`held-${f.key}`} style={{ display: "block", fontWeight: 400 }}>{f.held}</span> : null}
          </span>
          <span className="status" data-testid={`setup-${f.key}`}>
            {f.built ? (f.setup.length ? `Still needs: ${f.setup.join("; ")}` : "Ready") : f.setup[0]}
          </span>
          {f.built ? (
            <>
              <strong data-testid={`state-${f.key}`}>{f.on ? "On" : "Off"}</strong>
              <Submit testid={`switch-${f.key}`}>{f.on ? "Turn off" : "Turn on"}</Submit>
            </>
          ) : (
            <strong data-testid={`state-${f.key}`}>Off</strong>
          )}
        </Act>
      ))}

      <h3>Sweep</h3>
      <SweepForm sweep={view.sweep} />

      <h3>EZ Binder connection</h3>
      <EzConnection c={view.connector} installed={view.installed} />

      <h3>Outage alert</h3>
      <Act what="heartbeat">
        <label className="label" htmlFor="heartbeat">
          Monitor address (empty = off)
          <span className="subtle" style={{ display: "block", fontWeight: 400 }}>
            Any free outside monitor gives you one. Command Center calls it every 5 minutes with no data. When the calls stop, the monitor alerts you.
          </span>
        </label>
        <input id="heartbeat" type="url" name="address" defaultValue={view.heartbeat.address} data-testid="heartbeat-address" />
        <Submit testid="heartbeat-save">Save</Submit>
      </Act>
      {view.heartbeat.last ? (
        <p className="subtle" data-testid="heartbeat-last">Last call {whenLabel(view.heartbeat.last.at)}: {view.heartbeat.last.detail}</p>
      ) : null}

      <h3>Alert hours</h3>
      <Act what="alerts">
        <label>From <input type="time" name="start" defaultValue={view.alerts.start} data-testid="alert-start" /></label>
        <label>To <input type="time" name="end" defaultValue={view.alerts.end} data-testid="alert-end" /></label>
        <DayBoxes name="quiet" chosen={view.alerts.quietDays} legend="Quiet days" />
        <Submit testid="alerts-save">Save</Submit>
      </Act>

      <h3>People and cards</h3>
      <p className="subtle">Work contacts, group chats and people to leave out are used by Texts and Missed calls. Card endings decide which receipts belong to the business.</p>
      <Act what="people">
        <div className="people-grid">
          {PEOPLE.map((p) => (
            <label key={p.key}>
              {p.label}
              <span className="subtle" style={{ display: "block" }}>{p.hint}</span>
              <textarea name={p.key} rows={3} defaultValue={view.people[p.key].join("\n")} data-testid={`people-${p.key}`} />
            </label>
          ))}
        </div>
        <Submit testid="people-save">Save</Submit>
      </Act>

      <TextsSettings view={view.texts} Act={Act} Submit={Submit} />
      <SweepSettings view={view.sweeping} Act={Act} Submit={Submit} />
      <DaySettings view={view.day} Act={Act} Submit={Submit} />
      <MoneySettings view={view.money} Act={Act} Submit={Submit} />
      <OldChecks view={view.oldChecks} Act={Act} Submit={Submit} />

      <h3>Pause Command Center</h3>
      <Act what="pause">
        <span className="label">
          Stops the app, its updater and its tunnel, so the other build has the whole Mac.
          <span className="subtle" style={{ display: "block", fontWeight: 400 }}>
            This page stops too. To start again, open Terminal on the Mac mini and run:{" "}
            <code className="mono">sh ~/command-center/scripts/service.sh start</code>
          </span>
        </span>
        <Submit testid="pause" danger>Pause</Submit>
      </Act>
    </div>
  );
}
