import { getDb } from "@/lib/db";
import { getSetting, setSetting } from "@/lib/kanban/state";
import { getPeople, markSweepSince, SettingError } from "./settings";
import { getHeartbeatAddress } from "./heartbeat-settings";
import { connectorStatus, blockedTools } from "@/lib/ezconnector/state";
import { liveAI } from "@/lib/sync/mode";
import { lastCheck, myKey } from "@/lib/texts/settings";
import { getSecret } from "@/lib/secrets";
import { liveGitHub } from "@/lib/builds/mode";
import { getDay } from "@/lib/day/settings";
import { googleReady } from "@/lib/mail/api";
import { PERMIT_SHEET, sheetChoice } from "@/lib/permits/sheet";
import { mayWriteCalendar, readableCalendars } from "@/lib/mail/calendar";
import { mailReady } from "@/lib/mail/read";
import { allowedAddress, maySendMail } from "@/lib/mail/send";
import { REPORT_FEATURE, selfTest, TEST_COMMAND, type ReportKind } from "@/lib/sweep/self-test";
import type { ToolName } from "@/lib/ezconnector/tools";

// Every Assistant feature has a switch, off when it lands (ASSISTANT-HANDOFF sections 3 and 6). With
// every switch off the app behaves as it did before the Assistant. A feature a later build adds is
// listed here now with the build that brings it, and its switch cannot be turned on before then, so
// it is still off when it lands.

export type FeatureDef = {
  key: string;
  label: string;
  detail: string;
  build: "CC13" | "CC14" | "CC15" | "CC16" | "CC17" | "CC18" | "CC19";
  built: boolean;
  // What still has to be set up, in plain words. Empty = ready.
  setup?: () => string[];
  // EZ Binder tools it uses. A changed tool holds off only the features that use it.
  tools?: ToolName[];
};

const needsList = () => (switchOn("needs_you") ? [] : ["Turn on the Needs you list"]);
const needsTexts = () => (switchOn("texts") ? [] : ["Turn on the Texts screen"]);
// macOS's own permissions, as of the last Check under Texts and calls.
const allowed = (key: string) => (lastCheck()?.list.find((p) => p.key === key)?.ready ? [] : ["Press Check under Texts and calls below"]);
const needsSweep = () => (switchOn("text_email_sweep") ? [] : ["Turn on the Text and email sweep"]);
const needsCalendar = () => (mayWriteCalendar() ? [] : ["Connect the Josh work calendar again above, so it can be added to"]);
const needsMailSend = () => (!allowedAddress("summary") ? ["Enter your work address below for the email"] : maySendMail() ? [] : ["Connect Gmail again above, so the summary can be emailed"]);
const needsReceiptMail = () => (!allowedAddress("receipt") ? ["Enter the accounting receipt address below"] : maySendMail() ? [] : ["Connect Gmail again above, so overhead receipts can be forwarded"]);
const hasAuditAccounts = () => !!getDb().prepare("SELECT 1 FROM audit_accounts WHERE removed_at IS NULL").get();
const tested = (kind: ReportKind) => (selfTest(kind)?.ok ? [] : [`Run ${TEST_COMMAND[kind]} and a phone number in Terminal on the Mac mini`]);
const needsAnyCalendar = () => (readableCalendars().length ? [] : ["Connect a calendar above"]);
const needsEzb = () => (connectorStatus().state === "connected" ? [] : ["Connect EZ Binder below"]);

export const FEATURES: FeatureDef[] = [
  { key: "needs_you", build: "CC13", built: true, label: "Needs you list", detail: "One list of everything waiting on you, on Home, in the menu and as a count on the touch screen" },
  { key: "token_meters", build: "CC13", built: true, label: "Token meters", detail: "Command Center's own Claude use and your whole plan's use, on the Sync popup and touch screen 2", setup: () => (liveAI() ? [] : ["Turn on live Claude (CC_LIVE_AI=1, see the go-live guide)"]) },
  { key: "outage_alert", build: "CC13", built: true, label: "Outage alert", detail: "Calls your outside monitor every 5 minutes, so it can tell you when this Mac stops answering", setup: () => (getHeartbeatAddress() ? [] : ["Enter the monitor's address below"]) },
  { key: "ez_connector", build: "CC13", built: true, label: "EZ Binder connection", detail: "Reads EZ Binder through its own connector, and checks once a day that nothing there changed", setup: () => [...needsEzb(), ...needsList()], tools: ["list_projects"] },
  { key: "sweep_schedule", build: "CC13", built: true, label: "Scheduled sweep", detail: "Runs the sweep at the days and times below. It has nothing to read until the texts and email features are on" },

  { key: "texts", build: "CC14", built: true, label: "Texts screen", detail: "Work texts, who is waiting on you and who you are waiting on. Only Josh sees it", setup: () => [...allowed("disk"), ...needsEzb()] },
  { key: "urgent_texts", build: "CC14", built: true, label: "Urgent text alert", detail: "A client with an active job has waited 2 hours", setup: () => [...needsTexts(), ...(myKey() ? [] : ["Enter Josh's mobile number below"]), ...allowed("automation"), ...needsList()] },
  { key: "missed_calls", build: "CC14", built: true, label: "Missed calls", detail: "A call-back list from this Mac's call history. Only Josh sees it", setup: () => [...allowed("calls"), ...(switchOn("texts") ? [] : ["Turn on the Texts screen, so texting back clears a call"])] },
  { key: "send_replies", build: "CC14", built: true, label: "Send approved replies", detail: "Sends a text reply you approved from your own number", setup: () => [...needsTexts(), ...allowed("automation")] },

  { key: "text_email_sweep", build: "CC15", built: true, label: "Text and email sweep", detail: "Finds what needs you in new work texts and email. The first run covers 60 days and only makes a list for you to approve", setup: () => [...needsList(), ...(liveAI() ? [] : ["Turn on live Claude (CC_LIVE_AI=1, see the go-live guide)"]), ...(switchOn("texts") || mailReady() ? [] : ["Turn on the Texts screen or connect Gmail"])] },
  { key: "promises", build: "CC15", built: true, label: "Promises", detail: "Reminds you of what you said you would do", setup: () => needsSweep() },
  { key: "leads", build: "CC15", built: true, label: "Leads", detail: "A card, a first reply and three open times for a visit", setup: () => [...needsSweep(), ...needsCalendar()] },
  { key: "appointments", build: "CC15", built: true, label: "Appointments and deliveries", detail: "Puts agreed times on your work calendar, and confirmed deliveries in EZ Binder too", setup: () => [...needsSweep(), ...needsCalendar(), ...needsEzb(), ...(getSetting("sweep_delivery_person") ? [] : ["Choose the delivery person below"])], tools: ["create_appointment", "get_project_team"] },
  { key: "text_approvals", build: "CC15", built: true, label: "Summary and approvals by text", detail: "A numbered summary after each sweep, by text, email and on Home, that you can answer by text", setup: () => [...needsSweep(), ...needsTexts(), ...(myKey() ? [] : ["Enter Josh's mobile number below"]), ...(switchOn("send_replies") ? [] : ["Turn on Send approved replies"]), ...allowed("automation"), ...needsMailSend()] },
  { key: "reply_learning", build: "CC15", built: true, label: "Reply learning", detail: "Drafts learn from the replies you keep and edit. Nothing sends by itself until you turn that kind on below", setup: () => needsSweep() },
  { key: "spam", build: "CC15", built: true, label: "Spam by confirmation", detail: "Hides likely spam from new numbers and asks you to confirm. Each one has a link to report it to Apple on your iPhone", setup: () => [...needsSweep(), ...needsTexts()] },
  { key: "prepare_it", build: "CC15", built: true, label: "Change orders and bids", detail: "Flags extra work and bids, with a Prepare it button", setup: () => needsSweep() },

  { key: "receipts", build: "CC16", built: true, label: "Receipts", detail: "Finds receipts in work email and dropped files. Job receipts go to EZ Binder with the line item you confirm, overhead to accounting", setup: () => [...needsList(), ...needsEzb(), ...(mailReady() ? [] : ["Connect Gmail above"]), ...(getPeople().cardEndings.length ? [] : ["Enter your business card endings below"]), ...needsReceiptMail()], tools: ["list_projects", "get_project", "create_expense", "list_expenses"] },
  { key: "statement_audit", build: "CC16", built: true, label: "Statement audit", detail: "On the 1st, a pinned item to check last month's bank and card statements. It stays until every account is reconciled", setup: () => [...needsList(), ...needsEzb(), ...(hasAuditAccounts() ? [] : ["Add your bank and card accounts below"])], tools: ["list_expenses"] },
  { key: "payments", build: "CC16", built: true, label: "Payments", detail: "A client says they paid: Prepare it shows what EZ Binder would record, and a later yes from you records it", setup: () => [...needsSweep(), ...needsEzb()], tools: ["list_projects", "get_project", "prepare_payment", "approve_prepared_payment", "discard_prepared_payment"] },
  { key: "overdue_invoices", build: "CC16", built: true, label: "Overdue invoices", detail: "Past due invoices by client, oldest first, one reminder a week each, with a Draft reply button", setup: () => [...needsList(), ...needsEzb()], tools: ["list_open_receivables"] },
  { key: "estimate_followups", build: "CC16", built: true, label: "Estimate follow-ups", detail: "Sent estimates with no answer after the days set below, the same way", setup: () => [...needsList(), ...needsEzb()], tools: ["list_estimates"] },

  { key: "voicemail", build: "CC19", built: true, label: "Voicemail", detail: "Shows each voicemail with its transcript beside its missed call, and the sweep reads the transcript like a text. Only Josh sees it", setup: () => [...(switchOn("missed_calls") ? [] : ["Turn on Missed calls"]), ...allowed("voicemail")] },
  { key: "report_junk", build: "CC19", built: true, label: "Report spam in Messages", detail: "When you confirm a text as spam, presses Messages' own Delete and Report button on this Mac. Strangers only. Cannot be turned on before its self-test passed", setup: () => [...tested("text"), ...(switchOn("spam") ? [] : ["Turn on Spam by confirmation"]), ...allowed("window")] },
  { key: "report_voicemail", build: "CC19", built: true, label: "Report spam voicemail", detail: "The same for a voicemail, with the Phone app's own Report Spam button. It has its own self-test", setup: () => [...tested("voicemail"), ...(switchOn("voicemail") ? [] : ["Turn on Voicemail"]), ...allowed("window")] },

  { key: "crew_check", build: "CC17", built: true, label: "Crew schedule check", detail: "Sunday to Thursday afternoon: an item when nobody is on tomorrow's crew schedule in EZ Binder, and one text to you if it is still empty later", setup: () => [...needsList(), ...needsEzb(), ...(myKey() ? [] : ["Enter Josh's mobile number below for the text"]), ...allowed("automation")], tools: ["get_schedule"] },
  { key: "missing_logs", build: "CC17", built: true, label: "Missing daily logs", detail: "Each morning, the days in the last 14 with clocked time and no daily log, by job", setup: () => [...needsList(), ...needsEzb()], tools: ["find_missing_daily_logs"] },
  { key: "punch_items", build: "CC17", built: true, label: "Punch items", detail: "An Add punch item button beside a client's text, which adds it to EZ Binder when you confirm the form, and the open count on each job", setup: () => [...needsEzb(), ...needsTexts()], tools: ["list_punch_items", "add_punch_item"] },
  { key: "permits", build: "CC17", built: true, label: "Permits", detail: "Reads the one permit tracker you choose. Items for a date in 7 days, a hold or an expiry in 60 days, and a Permits screen with what the city says beside it", setup: () => [...needsList(), ...(googleReady(PERMIT_SHEET) ? [] : ["Connect the permit tracker below"]), ...(sheetChoice() ? [] : ["Choose the permit tracker's sheet and tab below"])] },
  { key: "day_plan", build: "CC17", built: true, label: "Day plan with drive times", detail: "Your stops in order with the drive in traffic, when to leave, and gaps that are too tight. It suggests and never moves an appointment", setup: () => [...needsAnyCalendar(), ...(getDay().base ? [] : ["Enter where your day starts below"])] },
  { key: "prep_brief", build: "CC17", built: true, label: "Prep brief", detail: "Who, where, the job, last messages, open punch items, money owed, last daily log, permit stage and open promises, ready before each meeting", setup: () => [...needsList(), ...needsAnyCalendar(), ...needsEzb()], tools: ["list_punch_items", "list_daily_logs"] },
  { key: "morning_brief", build: "CC17", built: true, label: "Morning brief", detail: "The day ahead each morning, on Home, touch screen 1 and by email to yourself", setup: () => [...needsAnyCalendar(), ...needsMailSend()] },
  { key: "daily_recap", build: "CC17", built: true, label: "Daily recap", detail: "What was handled, what is still open and tomorrow's first items, in the last sweep summary of the day", setup: () => [...(switchOn("text_approvals") ? [] : ["Turn on Summary and approvals by text"]), ...(switchOn("sweep_schedule") ? [] : ["Turn on the Scheduled sweep"])] },
  { key: "weekly_preview", build: "CC17", built: true, label: "Weekly preview", detail: "The week by day, overlaps and the oldest open items, in Monday's morning brief", setup: () => (switchOn("morning_brief") ? [] : ["Turn on the Morning brief"]) },
  { key: "build_status", build: "CC17", built: true, label: "Build status", detail: "An item when a software build that is not paused has pushed nothing for the hours set below", setup: () => [...needsList(), ...(liveGitHub() ? [] : ["Turn on live GitHub (CC_LIVE_GITHUB=1, see the GitHub token guide)"]), ...(getSecret("github_token") ? [] : ["Enter the GitHub token under Keys above"])] },

  { key: "reminders", build: "CC18", built: true, label: "Repeating reminders", detail: "Bills, birthdays, maintenance and appointments that come around. Each one is a Needs you item when it is due", setup: () => needsList() },
  { key: "shared_lists", build: "CC18", built: true, label: "Shared lists", detail: "Groceries, household, errands and any you add. You and Christine both use them, on a phone too, and touch screen 1 has a button to add to them" },
  { key: "hand_over", build: "CC18", built: true, label: "Hand to the other person", detail: "A button on every reminder, list and card that gives it to the other one of you. Whoever gave it sees on Home when it is done", setup: () => needsList() },
  { key: "packages", build: "CC18", built: true, label: "Packages", detail: "What is arriving and when, from shipping emails in your connected Gmail. Two days late makes an item", setup: () => [...(mailReady() ? [] : ["Connect Gmail above"]), ...needsList()] },
  { key: "trips", build: "CC18", built: true, label: "Trips", detail: "Groups flight, hotel and car confirmations from your email into a trip. A new one is a question first: yours, or Not mine", setup: () => [...needsSweep(), ...needsList(), ...(mailReady() ? [] : ["Connect Gmail above"])] },
];

const BY_KEY = new Map(FEATURES.map((f) => [f.key, f] as const));

function def(key: string): FeatureDef {
  const f = BY_KEY.get(key);
  if (!f) throw new Error(`Unknown feature: ${key}`);
  return f;
}

// Josh's own choice for the switch, whatever else is going on.
export function switchOn(key: string): boolean {
  return def(key).built && getSetting(`assistant_on_${key}`) === "1";
}

// Tools this feature uses that EZ Binder has changed (EZ-BINDER-CONNECTOR.md, daily check).
function changedTools(f: FeatureDef): string[] {
  const blocked = blockedTools();
  return (f.tools ?? []).filter((t) => blocked.includes(t));
}

// Whether the feature may act now: its switch is on and nothing it relies on has changed. The
// switch itself is left alone, so it comes back by itself once EZ Binder matches again.
export function featureOn(key: string): boolean {
  return switchOn(key) && changedTools(def(key)).length === 0;
}

export function setSwitch(key: string, on: boolean, now: Date = new Date()): void {
  const f = def(key);
  if (on && !f.built) throw new SettingError(`${f.label} arrives in ${f.build}. It cannot be turned on yet.`);
  for (const kind of ["text", "voicemail"] as const) {
    if (on && key === REPORT_FEATURE[kind] && !selfTest(kind)?.ok) throw new SettingError(`${f.label} can be turned on after its self-test passed on this Mac: ${TEST_COMMAND[kind]}.`);
  }
  if (on && key === "sweep_schedule" && !switchOn(key)) markSweepSince(now); // earlier times today are not "missed"
  setSetting(`assistant_on_${key}`, on ? "1" : "0");
}

export type FeatureStatus = {
  key: string;
  label: string;
  detail: string;
  build: string;
  built: boolean;
  on: boolean;
  setup: string[]; // what it still needs
  held: string | null; // why it is not acting although its switch is on
};

export function listFeatures(): FeatureStatus[] {
  return FEATURES.map((f) => {
    const changed = changedTools(f);
    return {
      key: f.key,
      label: f.label,
      detail: f.detail,
      build: f.build,
      built: f.built,
      on: switchOn(f.key),
      setup: f.built ? (f.setup?.() ?? []) : [`Arrives in ${f.build}`],
      held: changed.length ? `Off for now: EZ Binder changed ${changed.join(", ")}` : null,
    };
  });
}
