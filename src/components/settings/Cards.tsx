"use client";

import { useState } from "react";
import { useFormState } from "react-dom";
import { issueShortcutTokenAction, resetTemplateAction, revokeShortcutTokenAction, saveIntakeAddressAction, saveTemplateAction, type ShortcutTokenState } from "@/app/(app)/settings/inbox-actions";
import { issueTokenAction, revokeTokenAction, setDuetAction, type TokenState } from "@/app/(app)/settings/kanban-actions";
import { saveScoringAction } from "@/app/(app)/settings/phone-actions";
import { saveTouchIdleAction } from "@/app/(app)/settings/touch-actions";
import { saveZipAction } from "@/app/(app)/settings/feed-actions";
import Meters from "@/components/assistant/Meters";
import BuildsSettingsPanel, { BudgetForm } from "@/components/builds/BuildsSettingsPanel";
import CopyButton from "@/components/phone/CopyButton";
import UpdatesPanel from "@/components/builds/UpdatesPanel";
import { PUBLIC_PAGES } from "@/lib/public-paths";
import type { AssistantView } from "@/lib/assistant/view";
import type { Project } from "@/lib/builds/types";
import type { UpdatesStatus } from "@/lib/builds/updates";
import type { SecretStatus } from "@/lib/secrets";
import { whenLabel } from "@/lib/when";
import Frame from "./Frame";
import { Card, DayPick, Do, FeatureCard, FeatureRow, Google, Row, SaveForm, SecretRow, Submit, Switch } from "./parts";

export type SettingsProps = {
  view: AssistantView;
  left: Record<string, number>;
  secrets: SecretStatus[];
  redirectUri: string;
  feeds: { slug: string; label: string; color: string; connectedAt: string | null }[];
  zip: string;
  gmail: boolean;
  intake: { connected: boolean; address: string };
  template: string;
  shortcut: { issued: boolean; createdAt: string | null };
  tokens: { writer: "claude" | "duet"; issued: boolean; revoked: boolean }[];
  duetOn: boolean;
  projects: Project[];
  budget: { limit: number | null; warnPct: number };
  touchIdle: number;
  scoring: { key: string; label: string; value: number }[];
  updates: UpdatesStatus;
};
const WEEK = ["Sunday", "Monday", "Tuesday", "Wednesday", "Thursday", "Friday", "Saturday"];
const EZ_STATE: Record<AssistantView["connector"]["state"], string> = { not_connected: "Not connected", connected: "Connected", refused: "Sign-in refused", reconnect: "Needs you to sign in again" };
const OLD_STATE = { keep: "Keep it", off: "Not yet", counting: "Counting", ready: "Ready to stop", stopped: "Stopped" } as const;
const AGAIN = "Connected before Command Center could do this. Connect it again and allow it.";

function SweepTimes({ times }: { times: string[] }) {
  const [list, setList] = useState(times);
  return (
    <Row label="Times (Eastern)" hint="Clear a time and save to remove it.">
      {list.map((t, i) => <input key={i} type="time" name="time" defaultValue={t} aria-label={`Sweep time ${i + 1}`} data-testid={`sweep-time-${i}`} />)}
      <button className="btn ghost" type="button" data-testid="sweep-add-time" onClick={() => setList((v) => [...v, ""])}>Add a time</button>
    </Row>
  );
}

function Token({ label, hint, live, status, statusId, issue, issueId, revoke, revokeId, writer, made }: { label: string; hint: string; live: boolean; status: string; statusId: string; issue: (p: never, f: FormData) => Promise<TokenState | ShortcutTokenState>; issueId: string; revoke: (f: FormData) => Promise<void>; revokeId: string; writer?: string; made: string }) {
  const [state, run] = useFormState(issue as (p: TokenState, f: FormData) => Promise<TokenState>, {} as TokenState);
  const who = writer ? <input type="hidden" name="writer" value={writer} /> : null;
  return (
    <Row label={label} hint={hint}>
      <span className={live ? "badge-set" : "badge-unset"} data-testid={statusId}>{status}</span>
      <form action={run}>{who}<Submit testid={issueId}>{live ? "Issue again" : "Issue"}</Submit></form>
      {live ? <form action={revoke}>{who}<Submit kind="danger" testid={revokeId}>Revoke</Submit></form> : null}
      {state.token ? <span className="badge-set" role="status" style={{ flexBasis: "100%" }}>Copy it now, it is shown once: <code className="mono" data-testid={made}>{state.token}</code></span> : null}
      {state.error ? <span className="error" role="alert">{state.error}</span> : null}
    </Row>
  );
}

function Lines({ name, label, hint, value }: { name: "cardEndings" | "workContacts" | "groupChats" | "leaveOut"; label: string; hint: string; value: string[] }) {
  return (
    <Row label={label} hint={hint} htmlFor={`people-${name}`}>
      <textarea id={`people-${name}`} name={name} rows={3} defaultValue={value.join("\n")} data-testid={`people-${name}`} />
    </Row>
  );
}

export default function SettingsCards(p: SettingsProps) {
  const { view } = p;
  const f = (key: string) => view.features.find((x) => x.key === key)!;
  const key = (name: string) => p.secrets.filter((s) => s.name === name).map((s) => <SecretRow key={name} secret={s} />);
  const { connector: ez, texts, sweeping, money, day } = view;
  const permission = (kind: "text" | "voicemail") => sweeping.selfTests.find((t) => t.kind === kind)!;
  const selfTest = (kind: "text" | "voicemail") => {
    const t = permission(kind);
    return (
      <Row key={kind} label={`Self-test: ${t.label}`} hint={<>Run it in Terminal on the Mac mini, with the number of one you want gone. It shows what it found and waits for your yes. <code className="mono">{t.command} [its phone number]</code></>} testid={`self-test-${t.kind}`}>
        <span className={t.last?.ok ? "badge-set" : t.last ? "error" : "badge-unset"}>
          {t.last ? `${t.last.ok ? "Passed" : "Not passed"} ${whenLabel(t.last.at)}${t.last.macos ? `, macOS ${t.last.macos}` : ""}${t.last.why ? `. ${t.last.why}` : ""}` : "Not run yet"}
        </span>
      </Row>
    );
  };
  const tokenRow = (writer: "claude" | "duet", label: string, hint: string) => {
    const s = p.tokens.find((t) => t.writer === writer)!;
    const live = s.issued && !s.revoked;
    return <Token key={writer} label={label} hint={hint} live={live} status={live ? "Issued" : s.revoked ? "Revoked" : "None"} statusId={`token-${writer}`} issue={issueTokenAction as never} issueId={`issue-${writer}`} revoke={revokeTokenAction} revokeId={`revoke-${writer}`} writer={writer} made={`new-token-${writer}`} />;
  };

  const cards: Record<string, React.ReactNode> = {
    accounts: (
      <>
        <FeatureCard f={f("ez_connector")}>
          <Row label="Sign-in" hint={ez.detail ? <span data-testid="ez-detail">{ez.detail}</span> : undefined} testid="ez-connector">
            <span className={ez.state === "connected" ? "badge-set" : "badge-unset"} data-testid="ez-state">{EZ_STATE[ez.state]}</span>
            {!ez.on ? <span className="subtle">Turn on the switch above to connect.</span> : ez.state === "connected" ? null : <a className="btn ghost" href="/api/auth/ezbinder/start" data-testid="ez-connect">{ez.state === "reconnect" ? "Reconnect" : "Connect"}</a>}
            {ez.state === "connected" || ez.state === "reconnect" ? <Do what="ez-disconnect" testid="ez-disconnect">Disconnect</Do> : null}
          </Row>
          {ez.on && ez.state === "connected" ? (
            <Row label="Read the job list" hint={ez.tools.checkedAt ? `EZ Binder's tools were checked ${whenLabel(ez.tools.checkedAt)}` : undefined}><Do what="ez-test" testid="ez-test">Test</Do></Row>
          ) : null}
          {key("ez_binder_api_key")}
          {key("ez_binder_webhook_secret")}
          {view.installed ? null : <p className="subtle" data-testid="ez-practice">Practice only: this copy uses made-up EZ Binder data. On the Mac mini, run the installer once to use the real one.</p>}
        </FeatureCard>
        <Card title="Google sign-in" detail="Used by every Google connection here, on Jobs and permits, on Calendar and day, and on Inbox and Kanban.">
          {key("google_oauth_client_id")}
          {key("google_oauth_client_secret")}
          <Row label="Redirect address" hint={<>Paste this into the Google client once. <code className="mono" data-testid="google-redirect-uri">{p.redirectUri}</code></>}><CopyButton value={p.redirectUri}>Copy</CopyButton></Row>
          {([["about", "Home page"], ["privacy", "Privacy policy"]] as const).map(([k, label]) => {
            const address = new URL(PUBLIC_PAGES[k], p.redirectUri).href;
            return (
              <Row key={k} label={`${label} for Google's consent screen`} hint={<>Anyone can open it without signing in. It names nobody. <code className="mono" data-testid={`public-${k}`}>{address}</code></>}>
                <a className="btn ghost" href={PUBLIC_PAGES[k]} target="_blank" rel="noreferrer" data-testid={`open-${k}`}>Open</a>
                <CopyButton value={address}>Copy</CopyButton>
              </Row>
            );
          })}
        </Card>
        <Card title="Your Gmail" detail="Awaiting reply, drafts and the sweep.">
          <Google target="gmail" label="Gmail" hint="It reads mail and writes drafts. A connection that stops working shows on Problems." state={p.gmail ? "ready" : "none"} statusId="gmail-status" connectId="gmail-connect" disconnectId="gmail-disconnect" />
          <Google target="gmail" label="Send the summary" hint="It can email only your work address and the accounting address." state={sweeping.mail} words={sweeping.mail === "ready" ? "Ready" : AGAIN} testid="mail-permission" connectId="mail-permission-connect" />
        </Card>
      </>
    ),
    sweep: (
      <>
        <FeatureCard f={f("needs_you")} />
        <FeatureCard f={f("text_email_sweep")}>
          <FeatureRow f={f("sweep_schedule")} />
          <SaveForm what="sweep" testid="sweep-form" saveId="sweep-save">
            <Row label="Days"><DayPick name="day" chosen={view.sweep.days} label="Days the sweep runs" /></Row>
            <SweepTimes times={view.sweep.times} />
          </SaveForm>
          <Row label={<span data-testid="sweep-next">{view.sweep.next ? `Next sweep ${whenLabel(view.sweep.next)}` : "Not scheduled: the Scheduled sweep switch is off"}</span>} hint={<span data-testid="sweep-last">{view.sweep.last ? `Last sweep ${whenLabel(view.sweep.last.startedAt)}. ${view.sweep.last.result}` : "No sweep has run yet"}</span>}>
            <Do what="sweep-now" testid="sweep-now">Run now</Do>
          </Row>
        </FeatureCard>
        <Card title="What the sweep looks for" detail="Each one can be on or off.">
          <FeatureRow f={f("promises")} />
          <FeatureRow f={f("leads")} />
          <FeatureRow f={f("prepare_it")} />
        </Card>
        <FeatureCard f={f("appointments")}>
          <Google target="cal:josh_work" label="Add agreed times to Josh work" state={sweeping.calendar} words={sweeping.calendar === "ready" ? "Ready" : AGAIN} testid="calendar-permission" connectId="calendar-permission-connect" />
          <SaveForm what="delivery-person" saveId="delivery-save">
            <Row label="Delivery person" hint="As named on the job's team in EZ Binder." htmlFor="delivery-person"><input id="delivery-person" name="person" defaultValue={sweeping.person} data-testid="delivery-person" /></Row>
          </SaveForm>
        </FeatureCard>
        <FeatureCard f={f("text_approvals")}>
          <SaveForm what="sweep-mail" saveId="mail-save">
            <Row label="Your work address, for summaries" hint="Only Josh can change it." htmlFor="mail-work"><input id="mail-work" type="email" name="work" className="wide" defaultValue={sweeping.work} data-testid="mail-work" /></Row>
          </SaveForm>
          <FeatureRow f={f("daily_recap")} />
        </FeatureCard>
        <FeatureCard f={f("reply_learning")}>
          <Row label="Replies that send without asking" hint={`Each unlocks after ${sweeping.autoAfter} in a row go out unchanged. Never for a price, payment, scope, contract, complaint, new date, new number or anything unclear.`}>
            {sweeping.kinds.some((k) => k.on) ? <Do what="auto-send-off" testid="auto-all-off">Turn all off</Do> : null}
          </Row>
          {sweeping.kinds.map((k) => (
            <Row key={k.kind} label={k.label} testid={`auto-${k.kind}`}>
              <Switch what="auto-send" fields={{ kind: k.kind }} on={k.on} label={k.label} can={k.on || k.ready} status={k.of ? `${k.kept} of the last ${k.of} unchanged` : "No replies yet"} testid={`auto-switch-${k.kind}`} stateId={`auto-state-${k.kind}`} />
            </Row>
          ))}
        </FeatureCard>
      </>
    ),
    messages: (
      <div className="settings-cat" data-testid="texts-settings">
        <FeatureCard f={f("texts")}>
          <SaveForm what="texts" saveId="texts-save">
            <Row label="Josh's mobile number" hint="Alerts and summaries go to this number and no other. Only Josh can change it." htmlFor="my-number"><input id="my-number" name="number" inputMode="tel" defaultValue={texts.number} data-testid="my-number" /></Row>
          </SaveForm>
          <SaveForm what="people" saveId="people-save">
            <Lines name="workContacts" label="Work contacts" hint="A number, email or name from Contacts, one per line." value={view.people.workContacts} />
            <Lines name="groupChats" label="Group chats to include" hint="The group's name, one per line." value={view.people.groupChats} />
            <Lines name="leaveOut" label="People to leave out" hint="A number, email or name from Contacts, one per line. Never read or listed." value={view.people.leaveOut} />
          </SaveForm>
          {texts.unmatched.length ? <p className="error" data-testid="people-unmatched">These lines match nobody, so they do nothing. Use a phone number instead: {texts.unmatched.join(", ")}</p> : null}
          <Row label="What macOS allows" hint="Checks without sending anything. Full steps are in docs/guides/texts_setup.md.">
            <span className="subtle">{texts.check ? `Checked ${whenLabel(texts.check.at)}` : "Not checked yet"}</span>
            <Do what="texts-check" testid="texts-check">Check</Do>
          </Row>
          {texts.check?.list.map((x) => <Row key={x.key} label={x.label} testid={`permission-${x.key}`}><span className={x.ready ? "badge-set" : "error"} style={{ flex: "1 1 260px" }}>{x.detail}</span></Row>)}
        </FeatureCard>
        <FeatureCard f={f("urgent_texts")}>
          <SaveForm what="texts" saveId="hours-save">
            <Row label="Urgent after" hint="Only time inside alert hours counts." htmlFor="urgent-hours"><input id="urgent-hours" name="hours" className="short" inputMode="decimal" defaultValue={texts.hours} data-testid="urgent-hours" /> hours</Row>
          </SaveForm>
        </FeatureCard>
        <FeatureCard f={f("send_replies")} />
        <FeatureCard f={f("missed_calls")}><FeatureRow f={f("voicemail")} /></FeatureCard>
        <FeatureCard f={f("spam")}>
          <Row label="Confirm likely spam without asking" testid="auto-spam">
            <Switch what="auto-spam" fields={{}} on={sweeping.autoSpam.on} label="Confirm likely spam without asking" can={sweeping.autoSpam.on || sweeping.autoSpam.ready} status={sweeping.autoSpam.on || sweeping.autoSpam.ready ? "" : "After 30 days with no wrong calls"} testid="auto-spam-switch" stateId="auto-spam-state" />
          </Row>
          <FeatureRow f={f("report_junk")} />
          {selfTest("text")}
          <FeatureRow f={f("report_voicemail")} />
          {selfTest("voicemail")}
        </FeatureCard>
        <Card title="Phone lookup" detail="Who a number belongs to, and how likely it is a telemarketer.">
          {["twilio_sid", "twilio_token", "ftc_api_key", "fcc_app_token"].map(key)}
          <details className="set-more" data-testid="scoring">
            <summary>Scoring points</summary>
            <SaveForm action={saveScoringAction} save="Save scoring" savedId="scoring-saved">
              <div className="phone-scoring-grid">
                {p.scoring.map((s) => <label key={s.key} className="phone-scoring-field"><span>{s.label}</span><input type="number" name={s.key} defaultValue={s.value} aria-label={s.label} /></label>)}
              </div>
            </SaveForm>
          </details>
        </Card>
      </div>
    ),
    jobs: (
      <>
        <FeatureCard f={f("crew_check")}>
          <SaveForm what="day" saveId="crew-save">
            <Row label="Check at" htmlFor="day-crew"><input id="day-crew" type="time" name="crewAt" defaultValue={day.crewAt} data-testid="day-crew" /></Row>
            <Row label="Text you if still empty at" htmlFor="day-crew-text"><input id="day-crew-text" type="time" name="crewTextAt" defaultValue={day.crewTextAt} data-testid="day-crew-text" /></Row>
          </SaveForm>
        </FeatureCard>
        <FeatureCard f={f("missing_logs")}>
          <SaveForm what="day" saveId="logs-save"><Row label="Check at" htmlFor="day-logs"><input id="day-logs" type="time" name="logsAt" defaultValue={day.logsAt} data-testid="day-logs" /></Row></SaveForm>
        </FeatureCard>
        <FeatureCard f={f("punch_items")} />
        <FeatureCard f={f("permits")}>
          <Google target="permits" label="Your work Google account, read only" state={day.permits ? "ready" : "none"} testid="permits-connection" connectId="permits-connect" disconnectId="permits-disconnect" />
          <SaveForm what="permit-sheet" saveId="permits-save" testid="permits-form">
            <Row label="Link of the tracker" hint="Only Josh can change it." htmlFor="permits-link"><input id="permits-link" name="link" className="wide" defaultValue={day.sheet ? `https://docs.google.com/spreadsheets/d/${day.sheet.id}` : ""} data-testid="permits-link" /></Row>
            <Row label="Tab" hint="Only this one tab is read, and nothing is written to it. The checklists of single jobs are never opened." htmlFor="permits-tab"><input id="permits-tab" name="tab" defaultValue={day.sheet?.tab ?? ""} data-testid="permits-tab" /></Row>
          </SaveForm>
          {day.permitsReadAt ? <p className="subtle" data-testid="permits-read-at">Last read {whenLabel(day.permitsReadAt)}.</p> : null}
        </FeatureCard>
      </>
    ),
    money: (
      <div className="settings-cat" data-testid="money-settings">
        <FeatureCard f={f("receipts")}>
          <SaveForm what="people" saveId="cards-save"><Lines name="cardEndings" label="Business card endings" hint="The last 4 digits, one per line. These decide which receipts belong to the business." value={view.people.cardEndings} /></SaveForm>
          <SaveForm what="sweep-mail" saveId="receipt-save">
            <Row label="Accounting receipt address" hint="A receipt goes here only when you confirm it as overhead. Only Josh can change it." htmlFor="mail-receipt"><input id="mail-receipt" type="email" name="receipt" className="wide" defaultValue={sweeping.receipt} data-testid="mail-receipt" /></Row>
          </SaveForm>
        </FeatureCard>
        <FeatureCard f={f("statement_audit")}>
          {money.accounts.map((a) => (
            <div key={a.id} data-testid={`account-${a.id}`}>
              <Row label={`${a.name}${a.last4 ? ` (${a.last4})` : ""}`} hint={a.kind === "bank" ? "Bank account" : a.cards.length ? `Credit card: ${a.cards.join(", ")}` : "Credit card"}><Do what="account-remove" fields={{ id: a.id }} testid="account-remove">Remove</Do></Row>
              {a.mapped.map((m) => <Row key={m.id} label={`The columns of ${m.name}'s CSV are remembered`}><Do what="account-columns" fields={{ id: m.id }} testid="account-columns">Ask again next time</Do></Row>)}
            </div>
          ))}
          <details className="set-more" data-testid="account-more">
            <summary>Add an account</summary>
            <SaveForm what="account-add" save="Add" saveId="account-add" testid="account-add-form">
              <Row label="Name" htmlFor="account-name"><input id="account-name" name="name" data-testid="account-name" /></Row>
              <Row label="Kind" htmlFor="account-kind"><select id="account-kind" name="kind" data-testid="account-kind"><option value="bank">Bank account</option><option value="card">Credit card</option></select></Row>
              <Row label="Last 4 digits" hint="Only these are ever kept." htmlFor="account-last4"><input id="account-last4" name="last4" className="short" inputMode="numeric" maxLength={4} data-testid="account-last4" /></Row>
              <Row label="Cards under it" hint="One per line: a name and its last 4 digits. Each is checked on its own." htmlFor="account-cards"><textarea id="account-cards" name="cards" rows={4} data-testid="account-cards" /></Row>
            </SaveForm>
          </details>
          <p className="subtle small">Only Josh can change these.</p>
        </FeatureCard>
        <FeatureCard f={f("payments")} />
        <FeatureCard f={f("overdue_invoices")} />
        <FeatureCard f={f("estimate_followups")}>
          <SaveForm what="estimate-days" saveId="estimate-days-save"><Row label="Days after it was sent" htmlFor="estimate-days"><input id="estimate-days" name="days" className="short" inputMode="numeric" defaultValue={money.estimateDays} data-testid="estimate-days" /> days</Row></SaveForm>
        </FeatureCard>
      </div>
    ),
    day: (
      <>
        <Card title="Calendars" detail="Shown on Home and used for your day. Each connects to the Google account that owns it.">
          {p.feeds.map((c) => <Google key={c.slug} target={`cal:${c.slug}`} label={c.label} state={c.connectedAt ? "ready" : "none"} testid={`feed-${c.slug}`} statusId={`feed-status-${c.slug}`} connectId={`connect-${c.slug}`} disconnectId={`disconnect-${c.slug}`} />)}
          <SaveForm action={saveZipAction} testid="zip-form" save="Save zip" saveId="zip-save" savedId="zip-saved"><Row label="Weather zip" htmlFor="weather-zip"><input id="weather-zip" name="zip" className="short" inputMode="numeric" defaultValue={p.zip} data-testid="zip-input" /></Row></SaveForm>
        </Card>
        <FeatureCard f={f("day_plan")}>
          <SaveForm what="day" saveId="plan-save">
            <Row label="Address where the day starts" hint="Without it the first stop of the day has no drive time." htmlFor="day-base"><input id="day-base" name="base" className="wide" maxLength={200} defaultValue={day.base} data-testid="day-base" /></Row>
            <Row label="Extra time before Leave by" htmlFor="day-cushion"><input id="day-cushion" name="cushion" className="short" inputMode="numeric" defaultValue={day.cushion} data-testid="day-cushion" /> minutes</Row>
          </SaveForm>
        </FeatureCard>
        <FeatureCard f={f("morning_brief")}>
          <SaveForm what="day" saveId="brief-save"><Row label="Ready at" htmlFor="day-morning"><input id="day-morning" type="time" name="morningAt" defaultValue={day.morningAt} data-testid="day-morning" /></Row></SaveForm>
          <FeatureRow f={f("weekly_preview")} />
          <SaveForm what="day" saveId="weekly-save"><Row label="Weekly preview on" htmlFor="day-weekly"><select id="day-weekly" name="weeklyDay" defaultValue={day.weeklyDay} data-testid="day-weekly">{WEEK.map((d, i) => <option key={d} value={i}>{d}</option>)}</select></Row></SaveForm>
        </FeatureCard>
        <FeatureCard f={f("prep_brief")}>
          <SaveForm what="day" saveId="prep-save"><Row label="Ready" htmlFor="day-prep"><input id="day-prep" name="prepMinutes" className="short" inputMode="numeric" defaultValue={day.prepMinutes} data-testid="day-prep" /> minutes before</Row></SaveForm>
        </FeatureCard>
        <Card title="Alert hours" detail="Alerts wait until these hours.">
          <SaveForm what="alerts" saveId="alerts-save">
            <Row label="From" htmlFor="alert-start"><input id="alert-start" type="time" name="start" defaultValue={view.alerts.start} data-testid="alert-start" /></Row>
            <Row label="To" htmlFor="alert-end"><input id="alert-end" type="time" name="end" defaultValue={view.alerts.end} data-testid="alert-end" /></Row>
            <Row label="Quiet days"><DayPick name="quiet" chosen={view.alerts.quietDays} label="Quiet days" /></Row>
          </SaveForm>
        </Card>
      </>
    ),
    home: ["reminders", "shared_lists", "hand_over", "packages", "trips"].map((k) => <FeatureCard key={k} f={f(k)} />),
    inbox: (
      <>
        <Card title="Notes by email or text" detail="Messages to this mailbox become notes in the Inbox.">
          <Google target="intake" label="Intake mailbox" hint="The Google account notes are emailed or texted to." state={p.intake.connected ? "ready" : "none"} statusId="intake-status" connectId="intake-connect" disconnectId="intake-disconnect" />
          <SaveForm action={saveIntakeAddressAction} saveId="intake-save" savedId="intake-saved"><Row label="Intake address" htmlFor="intake"><input id="intake" name="intake" className="wide" defaultValue={p.intake.address} data-testid="intake-input" /></Row></SaveForm>
        </Card>
        <Card title="iPhone Shortcut" detail="Adds notes and looks up numbers from your phone.">
          <Token label="iPhone Shortcut access" hint={`Shown once when issued.${p.shortcut.issued && p.shortcut.createdAt ? ` Issued ${p.shortcut.createdAt.slice(0, 10)}.` : ""}`} live={p.shortcut.issued} status={p.shortcut.issued ? "Issued" : "None"} statusId="shortcut-status" issue={issueShortcutTokenAction as never} issueId="shortcut-issue" revoke={revokeShortcutTokenAction} revokeId="shortcut-revoke" made="new-shortcut-token" />
          {key("shortcut_token")}
        </Card>
        <Card title="Nudge message" detail="The draft the Nudge button writes.">
          <SaveForm action={saveTemplateAction} saveId="template-save" savedId="template-saved"><Row label="Nudge template" hint="[first name] fills in by itself. Gmail adds your signature after Thanks." htmlFor="template"><textarea id="template" key={p.template} name="template" rows={3} defaultValue={p.template} data-testid="template-input" /></Row></SaveForm>
          <Row label="Go back to the original wording"><form action={resetTemplateAction}><Submit testid="template-reset">Reset</Submit></form></Row>
        </Card>
        <Card title="Kanban access" detail="Lets Claude change cards from a chat on another computer.">
          {tokenRow("claude", "Claude token", "Shown once when issued.")}
          <Row label="Duet" hint="Being retired. When off, its token is refused.">
            <form action={setDuetAction} className="press">
              <span className={p.duetOn ? "badge-set" : "badge-unset"} data-testid="duet-state">{p.duetOn ? "On" : "Off"}</span>
              <input type="hidden" name="on" value={p.duetOn ? "0" : "1"} />
              <button type="submit" role="switch" aria-checked={p.duetOn} aria-label="Duet" className="toggle" data-testid="duet-toggle"><span /></button>
            </form>
          </Row>
          {tokenRow("duet", "Duet token", "Shown once when issued.")}
          {key("duet_token")}
        </Card>
      </>
    ),
    software: (
      <>
        <Card title="Projects" detail="Name, GitHub repo, main branch, and whether to tell you when it goes quiet.">
          <BuildsSettingsPanel projects={p.projects} />
          {key("github_token")}
          <p className="subtle small">How to make the GitHub token is in docs/guides/github_token.md.</p>
        </Card>
        <FeatureCard f={f("build_status")}>
          <SaveForm what="day" saveId="stalled-save"><Row label="Quiet after" htmlFor="day-stalled"><input id="day-stalled" name="stalledHours" className="short" inputMode="numeric" defaultValue={day.stalledHours} data-testid="day-stalled" /> hours</Row></SaveForm>
        </FeatureCard>
        <Card title="Build budget" detail="For builds only. A blank limit records use and never holds a build."><BudgetForm {...p.budget} /></Card>
      </>
    ),
    claude: (
      <>
        <FeatureCard f={f("token_meters")}>
          <Meters meters={view.meters} />
          <SaveForm what="cap" saveId="weekly-cap-save"><Row label="Weekly cap" hint="Empty means no cap. At the cap, Claude stops and everything else keeps working." htmlFor="weekly-cap"><input id="weekly-cap" name="cap" inputMode="numeric" defaultValue={view.cap?.toLocaleString("en-US") ?? ""} data-testid="weekly-cap" /> tokens</Row></SaveForm>
          {view.meters.cap.reached ? <Row label={<span data-testid="cap-reached">The cap is reached, so Claude is stopped. Everything else keeps working.</span>}><Do what="cap-override" testid="cap-override">Override until Monday</Do></Row> : null}
        </FeatureCard>
        <Card title="Claude models" detail="Which model does each kind of work.">
          <SaveForm what="models" saveId="models-save">
            <Row label="Sorting" htmlFor="model-sorting"><input id="model-sorting" name="sorting" defaultValue={view.models.sorting} data-testid="model-sorting" /></Row>
            <Row label="Drafting" htmlFor="model-drafting"><input id="model-drafting" name="drafting" defaultValue={view.models.drafting} data-testid="model-drafting" /></Row>
          </SaveForm>
        </Card>
        <Card title="Old scheduled checks" detail="Checks you scheduled in Claude, and when each can be stopped: after its replacement was right for 5 working days in a row. Command Center cannot stop them for you." testid="old-checks">
          {view.oldChecks.map((c) => (
            <Row key={c.key} label={c.old} testid={`old-${c.key}`} hint={<>Replaced by: {c.by}. <span data-testid={`old-says-${c.key}`}>{c.says}</span>{c.wrong ? ` ${c.wrong}` : ""}</>}>
              <span className={c.state === "ready" || c.state === "stopped" ? "badge-set" : "badge-unset"} data-testid={`old-state-${c.key}`}>{OLD_STATE[c.state]}{c.state === "counting" ? `: ${c.days} of 5` : ""}</span>
              {c.state === "ready" || c.state === "stopped" ? <Do what="old-stopped" fields={{ key: c.key, on: c.state === "ready" ? 1 : 0 }} testid={`old-stop-${c.key}`}>{c.state === "ready" ? "I stopped it" : "It is running again"}</Do> : null}
              {c.state === "ready" || c.state === "counting" ? <Do what="old-wrong" fields={{ key: c.key }} testid={`old-wrong-${c.key}`}>It was wrong</Do> : null}
            </Row>
          ))}
        </Card>
      </>
    ),
    mac: (
      <>
        <Card title="Updates" detail="Installs by itself every day at 3:00 AM. A failed update undoes itself. It never signs you out or loses a saved key."><UpdatesPanel status={p.updates} /></Card>
        <Card title="Touch screen" detail="Goes back to Today when nobody is using it.">
          <SaveForm action={saveTouchIdleAction} testid="touch-idle-form" saveId="touch-idle-save" savedId="touch-idle-saved"><Row label="Return to screen 1 after" htmlFor="touch-idle"><input id="touch-idle" name="minutes" className="short" inputMode="numeric" defaultValue={p.touchIdle} data-testid="touch-idle-input" /> minutes</Row></SaveForm>
        </Card>
        <FeatureCard f={f("outage_alert")}>
          <SaveForm what="heartbeat" saveId="heartbeat-save">
            <Row label="Monitor address" hint="Any free outside monitor gives you one. Command Center calls it every 5 minutes with no data. Empty = off." htmlFor="heartbeat"><input id="heartbeat" type="url" name="address" className="wide" defaultValue={view.heartbeat.address} data-testid="heartbeat-address" /></Row>
          </SaveForm>
          {view.heartbeat.last ? <p className="subtle" data-testid="heartbeat-last">Last call {whenLabel(view.heartbeat.last.at)}: {view.heartbeat.last.detail}</p> : null}
        </FeatureCard>
        <Card title="Pause Command Center" detail="Stops the app, its updater and its tunnel, so the other build has the whole Mac. This page stops too.">
          <Row label="Pause everything" hint={<>To start again, open Terminal on the Mac mini and run: <code className="mono">sh ~/command-center/scripts/service.sh start</code></>}><Do what="pause" testid="pause" kind="danger">Pause</Do></Row>
        </Card>
      </>
    ),
  };
  return <Frame left={p.left} cards={cards} />;
}
