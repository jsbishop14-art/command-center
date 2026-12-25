"use client";

import { disconnectGoogleAction } from "@/app/(app)/settings/feed-actions";
import type { AssistantView } from "@/lib/assistant/view";
import { googleConnectHref } from "@/lib/feeds/connect-url";
import { whenLabel } from "@/lib/when";

type Forms = {
  Act: (p: { what: string; children: React.ReactNode; className?: string; testid?: string }) => React.ReactNode;
  Submit: (p: { children: React.ReactNode; testid?: string }) => React.ReactNode;
};
const DAYS = ["Sunday", "Monday", "Tuesday", "Wednesday", "Thursday", "Friday", "Saturday"];

// Settings, Assistant, Jobs and the day (CC17): the times, where his day starts, and the permit tracker.
export default function DaySettings({ view, Act, Submit }: { view: AssistantView["day"] } & Forms) {
  const number = { inputMode: "numeric" as const, style: { maxWidth: 70 } };
  return (
    <div id="jobs-day" data-testid="day-settings">
      <h3>Jobs and the day</h3>
      <Act what="day">
        <div className="people-grid">
          <label>Tomorrow&rsquo;s crew schedule, checked at <input type="time" name="crewAt" defaultValue={view.crewAt} data-testid="day-crew" /></label>
          <label>Text about it at <input type="time" name="crewTextAt" defaultValue={view.crewTextAt} data-testid="day-crew-text" /></label>
          <label>Missing daily logs at <input type="time" name="logsAt" defaultValue={view.logsAt} data-testid="day-logs" /></label>
          <label>Morning brief at <input type="time" name="morningAt" defaultValue={view.morningAt} data-testid="day-morning" /></label>
          <label>
            Weekly preview in the brief on{" "}
            <select name="weeklyDay" defaultValue={view.weeklyDay} data-testid="day-weekly">
              {DAYS.map((d, i) => <option key={d} value={i}>{d}</option>)}
            </select>
          </label>
          <label>Prep brief ready <input name="prepMinutes" defaultValue={view.prepMinutes} data-testid="day-prep" {...number} /> minutes before</label>
          <label>Added before Leave by <input name="cushion" defaultValue={view.cushion} data-testid="day-cushion" {...number} /> minutes</label>
          <label>A software build is quiet after <input name="stalledHours" defaultValue={view.stalledHours} data-testid="day-stalled" {...number} /> hours</label>
          <label>Address where the day starts <input name="base" defaultValue={view.base} maxLength={200} data-testid="day-base" /></label>
        </div>
        <Submit testid="day-save">Save</Submit>
      </Act>
      <p className="subtle">Drive times come from Apple&rsquo;s maps on the Mac mini. With no starting address, the first stop of the day has no drive time.</p>

      <h3>Permit tracker</h3>
      <div className="secret-row" data-testid="permits-connection">
        <span className="label">Your work Google account, read only</span>
        <span className={view.permits ? "badge-set" : "error"}>{view.permits ? "Connected" : "Not connected"}</span>
        {view.permits ? (
          <form action={disconnectGoogleAction}>
            <input type="hidden" name="target" value="permits" />
            <button className="btn ghost" type="submit" data-testid="permits-disconnect">Disconnect</button>
          </form>
        ) : (
          <a className="btn ghost" href={googleConnectHref("permits")} data-testid="permits-connect">Connect</a>
        )}
      </div>
      <Act what="permit-sheet">
        <label>Link of the tracker <input name="link" defaultValue={view.sheet ? `https://docs.google.com/spreadsheets/d/${view.sheet.id}` : ""} data-testid="permits-link" style={{ minWidth: 260 }} /></label>
        <label>Tab <input name="tab" defaultValue={view.sheet?.tab ?? ""} data-testid="permits-tab" style={{ maxWidth: 160 }} /></label>
        <Submit testid="permits-save">Save</Submit>
      </Act>
      <p className="subtle" data-testid="permits-read-at">
        Only this one tab is read, and nothing is ever written to it. The checklists of single jobs are never opened. Only Josh can change it.
        {view.permitsReadAt ? ` Last read ${whenLabel(view.permitsReadAt)}.` : ""}
      </p>
    </div>
  );
}
