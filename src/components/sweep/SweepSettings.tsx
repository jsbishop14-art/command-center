"use client";

import { whenLabel } from "@/lib/when";
import { googleConnectHref } from "@/lib/feeds/connect-url";
import type { SweepSettingsView } from "@/lib/sweep/view";

type Forms = {
  Act: (p: { what: string; children: React.ReactNode; className?: string; testid?: string }) => React.ReactNode;
  Submit: (p: { children: React.ReactNode; testid?: string }) => React.ReactNode;
};

function Connection({ state, target, label, ready, again, testid }: { state: "none" | "ready" | "again"; target: string; label: string; ready: string; again: string; testid: string }) {
  return (
    <div className="secret-row" data-testid={testid}>
      <span className="label">{label}</span>
      <span className={state === "ready" ? "badge-set" : "error"} style={{ flex: "1 1 260px" }}>{state === "ready" ? ready : state === "again" ? again : "Not connected"}</span>
      {state === "ready" ? null : (
        <a className="btn ghost" href={googleConnectHref(target)} data-testid={`${testid}-connect`}>{state === "again" ? "Connect again" : "Connect"}</a>
      )}
    </div>
  );
}

// Settings, Assistant, Sweep and summaries (CC15): where the summary goes, the two Google permissions this
// build adds, the delivery person, and what may happen without asking.
export default function SweepSettings({ view, Act, Submit }: { view: SweepSettingsView } & Forms) {
  return (
    <div id="sweep-settings" data-testid="sweep-settings">
      <h3>Summaries, deliveries and replies</h3>
      <Act what="sweep-mail">
        <label>Your work address, for summaries <input type="email" name="work" defaultValue={view.work} data-testid="mail-work" /></label>
        <label>Accounting receipt address <input type="email" name="receipt" defaultValue={view.receipt} data-testid="mail-receipt" /></label>
        <Submit testid="mail-save">Save</Submit>
      </Act>
      <p className="subtle">Command Center can email these two addresses and no other. A receipt goes to accounting only when you confirm it as Overhead. Everything else is a Gmail draft you send yourself.</p>
      <Connection
        testid="mail-permission" target="gmail" state={view.mail} label="Gmail: send the summary" ready="Ready"
        again="Your Gmail was connected before Command Center could send the summary. Connect it again and allow sending."
      />
      <Connection
        testid="calendar-permission" target="cal:josh_work" state={view.calendar} label="Josh work calendar: add agreed times" ready="Ready"
        again="Your work calendar was connected as read only. Connect it again and allow changes to events."
      />
      <Act what="delivery-person">
        <label>Delivery person, as named on the job&rsquo;s team in EZ Binder <input name="person" defaultValue={view.person} data-testid="delivery-person" style={{ maxWidth: 220 }} /></label>
        <Submit testid="delivery-save">Save</Submit>
      </Act>

      <h3>Replies that send without asking</h3>
      <p className="subtle">
        Off until you turn a kind on, after {view.autoAfter} in a row went out unchanged. Never for a price, payment, scope, contract, complaint, new date, new number or anything unclear.
      </p>
      {view.kinds.map((k) => (
        <Act key={k.kind} what="auto-send" testid={`auto-${k.kind}`}>
          <input type="hidden" name="kind" value={k.kind} />
          <input type="hidden" name="on" value={k.on ? "0" : "1"} />
          <span className="label">{k.label}</span>
          <span className="status">{k.of ? `${k.kept} of the last ${k.of} unchanged` : "No replies yet"}</span>
          <strong data-testid={`auto-state-${k.kind}`}>{k.on ? "On" : "Off"}</strong>
          {k.on || k.ready ? <Submit testid={`auto-switch-${k.kind}`}>{k.on ? "Turn off" : "Turn on"}</Submit> : null}
        </Act>
      ))}
      {view.kinds.some((k) => k.on) ? (
        <Act what="auto-send-off">
          <span className="label">Stop all of them</span>
          <Submit testid="auto-all-off">Turn all off</Submit>
        </Act>
      ) : null}
      <Act what="auto-spam" testid="auto-spam">
        <input type="hidden" name="on" value={view.autoSpam.on ? "0" : "1"} />
        <span className="label">Confirm likely spam without asking</span>
        <span className="status">{view.autoSpam.on || view.autoSpam.ready ? "" : "After 30 days with no wrong calls"}</span>
        <strong data-testid="auto-spam-state">{view.autoSpam.on ? "On" : "Off"}</strong>
        {view.autoSpam.on || view.autoSpam.ready ? <Submit testid="auto-spam-switch">{view.autoSpam.on ? "Turn off" : "Turn on"}</Submit> : null}
      </Act>

      <h3>Self-tests for reporting spam</h3>
      <p className="subtle">Each switch above can be turned on only after its test passed. Run it in Terminal on the Mac mini, with the number of a message or voicemail you want gone. It shows you what it found and waits for your yes.</p>
      {view.selfTests.map((t) => (
        <div key={t.kind} className="secret-row" data-testid={`self-test-${t.kind}`}>
          <span className="label">
            {t.label}
            <code className="mono subtle" style={{ display: "block", fontWeight: 400 }}>{t.command} [its phone number]</code>
          </span>
          <span className={t.last?.ok ? "badge-set" : t.last ? "error" : "status"} style={{ flex: "1 1 260px" }}>
            {t.last ? `${t.last.ok ? "Passed" : "Not passed"} ${whenLabel(t.last.at)}${t.last.macos ? `, macOS ${t.last.macos}` : ""}${t.last.why ? `. ${t.last.why}` : ""}` : "Not run yet"}
          </span>
        </div>
      ))}
    </div>
  );
}
