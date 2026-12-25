import { getSetting, setSetting } from "@/lib/kanban/state";
import { nowEastern } from "@/lib/kanban/time";

// The last run of the self-test Josh does in Terminal (scripts/messages/selftest), which writes it. The two
// report switches can be turned on only after a pass (CC19 spec sections 1 and 2).

export type ReportKind = "text" | "voicemail";
export const REPORT_FEATURE = { text: "report_junk", voicemail: "report_voicemail" } as const;
export const TEST_COMMAND = { text: "scripts/messages/selftest --report-junk", voicemail: "scripts/messages/selftest --report-voicemail" } as const;

export type SelfTest = { at: string; ok: boolean; why: string; macos: string };
const key = (kind: ReportKind) => `selftest_${REPORT_FEATURE[kind]}`;

export function selfTest(kind: ReportKind): SelfTest | null {
  try {
    const t = JSON.parse(getSetting(key(kind)) ?? "null") as SelfTest | null;
    return t && typeof t.at === "string" ? { at: t.at, ok: t.ok === true, why: String(t.why ?? ""), macos: String(t.macos ?? "") } : null;
  } catch {
    return null;
  }
}

// The window is not what the test passed on, so that pass counts no more.
export function failSelfTest(kind: ReportKind, why: string, now: Date): void {
  setSetting(key(kind), JSON.stringify({ at: nowEastern(now), ok: false, why, macos: selfTest(kind)?.macos ?? "" }));
}
