import { getDb } from "@/lib/db";
import { nowEastern } from "@/lib/kanban/time";
import { featureOn, setSwitch } from "@/lib/assistant/features";
import { clearProblem, raiseProblem } from "@/lib/assistant/problems";
import { address } from "@/lib/texts/keys";
import { Directory } from "@/lib/texts/people";
import { reportOnScreen, ScriptError, type ReportState } from "@/lib/texts/script";
import { getMarks } from "@/lib/texts/store";
import { failSelfTest, REPORT_FEATURE, selfTest, TEST_COMMAND, type ReportKind } from "./self-test";

// Reports a stranger Josh confirmed as spam to Apple, with Messages' and Phone's own buttons (CC19 spec
// sections 1 and 2). Off until its self-test passed on this Mac. It says "reported" only when that was
// proved; anything else leaves the thread hidden and hands Josh the step with a link.

export const canReport = (kind: ReportKind): boolean => featureOn(REPORT_FEATURE[kind]) && selfTest(kind)?.ok === true;

export type Reported = { ok: true; said: string } | { ok: false; why: string };

const WHY: Record<Exclude<ReportState, "reported" | "gone">, string> = {
  known: "Apple knows this sender, so it offers no report",
  not_this_one: "The window did not show this very sender, so nothing was pressed",
  changed: "The window looks different than before, so nothing was reported and the switch is off again",
  not_allowed: "macOS does not let Command Center press buttons. Press Check in Settings to see the fix",
  unproved: "It was pressed, but it could not be shown that it worked",
};
const LABEL = { text: "Report spam in Messages", voicemail: "Report spam voicemail" } as const;

// One at a time: there is one screen.
const g = globalThis as unknown as { __ccReporting?: Promise<unknown> };

export function reportToApple(kind: ReportKind, ref: string, key: string, now: Date): Promise<Reported> {
  const work = (g.__ccReporting ?? Promise.resolve()).then(() => attempt(kind, ref, key, now));
  g.__ccReporting = work.catch(() => {});
  return work;
}

const save = (kind: ReportKind, ref: string, state: "trying" | "reported" | "failed", why: string, now: Date) =>
  getDb()
    .prepare("INSERT INTO spam_reports (kind, ref, state, why, at) VALUES (?, ?, ?, ?, ?) ON CONFLICT(kind, ref) DO UPDATE SET state = excluded.state, why = excluded.why, at = excluded.at")
    .run(kind, ref, state, why, nowEastern(now));

export type ReportRow = { kind: ReportKind; ref: string; state: "trying" | "reported" | "failed"; why: string; at: string };
export const reportRow = (kind: ReportKind, ref: string): ReportRow | null => (getDb().prepare("SELECT * FROM spam_reports WHERE kind = ? AND ref = ?").get(kind, ref) as ReportRow | undefined) ?? null;

async function attempt(kind: ReportKind, ref: string, key: string, now: Date): Promise<Reported> {
  if (reportRow(kind, ref)?.state === "reported") return { ok: true, said: "Reported to Apple" };
  if (!canReport(kind)) return { ok: false, why: "" };
  // Never someone he works with, left out or marked himself, whatever the item says.
  const mark = getMarks().get(key);
  const people = new Directory();
  if (people.person(key).standing === "work" || people.isLeftOut(key) || mark === "personal" || mark === "work") return { ok: false, why: WHY.known };
  save(kind, ref, "trying", "", now);
  let state: ReportState;
  try {
    state = await reportOnScreen(kind === "text" ? { kind, handle: address(key) } : { kind, id: Number(ref) });
  } catch (e) {
    if (!(e instanceof ScriptError)) throw e;
    const why = kind === "text" ? "Messages could not be read just now" : "Voicemail could not be read just now";
    save(kind, ref, "failed", why, now);
    return { ok: false, why };
  }
  if (state === "reported") {
    save(kind, ref, "reported", "", now);
    clearProblem(`report:${kind}`);
    return { ok: true, said: "Reported to Apple" };
  }
  if (state === "gone") {
    save(kind, ref, "failed", "It was already deleted", now);
    return { ok: true, said: "Already deleted on your devices, so there was nothing to report" };
  }
  save(kind, ref, "failed", WHY[state], now);
  if (state === "changed" || strikes(kind) >= 3) switchOff(kind, state, now);
  return { ok: false, why: WHY[state] };
}

// Failures in a row, not counting senders Apple knows.
function strikes(kind: ReportKind): number {
  const rows = getDb().prepare("SELECT state, why FROM spam_reports WHERE kind = ? AND why NOT IN (?, 'It was already deleted') ORDER BY julianday(at) DESC, rowid DESC LIMIT 3").all(kind, WHY.known) as { state: string }[];
  return rows.length === 3 && rows.every((r) => r.state === "failed") ? 3 : 0;
}

function switchOff(kind: ReportKind, state: ReportState, now: Date): void {
  const why = state === "changed" ? "The window looks different than when the test passed" : "Three reports in a row did not work";
  setSwitch(REPORT_FEATURE[kind], false, now);
  failSelfTest(kind, why, now);
  raiseProblem({
    key: `report:${kind}`,
    label: LABEL[kind],
    reason: `${why}, so the switch is off again. Spam stays hidden and each item says how to report it yourself. To try again, run ${TEST_COMMAND[kind]} on the Mac mini, then turn the switch on.`,
    linkHref: "/settings#messages",
    linkLabel: "Open Settings",
    at: nowEastern(now),
  });
}
