import { getDb } from "@/lib/db";
import { getSetting, setSetting } from "@/lib/kanban/state";
import { easternStamp, nowEastern } from "@/lib/kanban/time";
import { weekResetWall, nextResetStamp } from "@/lib/builds/budget";
import { SettingError } from "@/lib/assistant/settings";
import { addNeedsYou, settleNeedsYou } from "@/lib/needs/store";
import type { PlanReading, TokenCounts } from "./stream";

// The two token meters and the weekly cap (CC13 spec section 2). They are kept apart on purpose:
//   Command Center  exact tokens from this app's own runs (claude_calls), against the weekly cap
//   All Claude use  the whole plan's weekly percentage and reset time (claude_plan_usage)
// The week for the first one starts Monday 2:00 AM Eastern, the same week the build budget uses.

export type StartedBy = "sync" | "sweep" | "button";
export type CallOutcome = "ok" | "invalid" | "failed" | "timeout";

export const FEATURE_LABEL: Record<string, string> = {
  sync_inbox: "Sync: Inbox notes",
  sync_kanban: "Sync: Kanban updates",
  sync_schedule: "Sync: Schedule proposals",
  text_email_sweep: "Text and email sweep",
  draft_reply: "Draft reply",
  prepare_it: "Prepare it",
  receipt_read: "Receipts: reading",
  receipt_line: "Receipts: line item",
};

export function recordCall(c: {
  at: string;
  feature: string;
  startedBy: StartedBy;
  model: string;
  outcome: CallOutcome;
  tokens: TokenCounts;
  durationMs: number;
}): void {
  getDb()
    .prepare(
      `INSERT INTO claude_calls (at, feature, started_by, model, outcome, input_tokens, output_tokens,
         cache_creation_tokens, cache_read_tokens, total_tokens, duration_ms)
       VALUES (@at, @feature, @startedBy, @model, @outcome, @input, @output, @cacheCreation, @cacheRead, @total, @ms)`,
    )
    .run({
      at: c.at,
      feature: c.feature,
      startedBy: c.startedBy,
      model: c.model,
      outcome: c.outcome,
      ...c.tokens,
      ms: Math.round(c.durationMs),
    });
}

// ---- Command Center's own use ------------------------------------------------------------------

export type OwnUsage = {
  since: string; // Eastern wall time the week started
  tokens: number | null; // null = nothing could be read
  runs: number;
  notRead: number; // runs whose tokens were not reported; never counted as zero
  byFeature: { feature: string; label: string; tokens: number | null; runs: number; notRead: number }[];
};

export function ownUsageSince(sinceWall: string): OwnUsage {
  const rows = getDb()
    .prepare(
      `SELECT feature, SUM(total_tokens) AS tokens, COUNT(*) AS runs, SUM(total_tokens IS NULL) AS notRead
       FROM claude_calls WHERE substr(at, 1, 19) >= ? GROUP BY feature ORDER BY tokens DESC, feature`,
    )
    .all(sinceWall) as { feature: string; tokens: number | null; runs: number; notRead: number }[];
  const runs = rows.reduce((s, r) => s + r.runs, 0);
  const notRead = rows.reduce((s, r) => s + r.notRead, 0);
  const sum = rows.reduce((s, r) => s + (r.tokens ?? 0), 0);
  return {
    since: sinceWall,
    tokens: runs > 0 && notRead === runs ? null : sum,
    runs,
    notRead,
    byFeature: rows.map((r) => ({ ...r, label: FEATURE_LABEL[r.feature] ?? r.feature })),
  };
}

export function ownUsageThisWeek(now: Date = new Date()): OwnUsage {
  return ownUsageSince(weekResetWall(now));
}

// ---- The weekly cap ----------------------------------------------------------------------------

const CAP_KEY = "claude_weekly_cap";
const OVERRIDE_KEY = "claude_cap_override_until";
export const CAP_SOURCE = "claude-cap";
const ASK_KEY = "claude_cap_asked";

export function getWeeklyCap(): number | null {
  const n = Number(getSetting(CAP_KEY) || NaN);
  return Number.isFinite(n) && n > 0 ? n : null;
}

// Blank means no cap.
export function setWeeklyCap(raw: string): number | null {
  const text = raw.replace(/[,\s]/g, "");
  if (text === "") {
    setSetting(CAP_KEY, "");
    return null;
  }
  if (!/^\d{1,12}$/.test(text) || Number(text) === 0) {
    throw new SettingError("Enter the cap as a whole number of tokens, or leave it empty for no cap.");
  }
  setSetting(CAP_KEY, text);
  return Number(text);
}

export type CapState = { cap: number | null; used: number; reached: boolean; overrideUntil: string | null };

export function capState(now: Date = new Date()): CapState {
  const cap = getWeeklyCap();
  const used = ownUsageThisWeek(now).tokens ?? 0;
  const until = getSetting(OVERRIDE_KEY);
  const overrideUntil = until && new Date(until).getTime() > now.getTime() ? until : null;
  return { cap, used, reached: cap !== null && used >= cap && !overrideUntil, overrideUntil };
}

// Runs Claude again until the week resets. Nothing else changes.
export function overrideCap(now: Date = new Date()): string {
  const until = nextResetStamp(now);
  setSetting(OVERRIDE_KEY, until);
  settleNeedsYou(CAP_SOURCE, weekResetWall(now).slice(0, 10), nowEastern(now));
  return until;
}

export function addCapItem(now: Date = new Date()): void {
  const s = capState(now);
  addNeedsYou({
    source: CAP_SOURCE,
    sourceLabel: "Claude use",
    ref: weekResetWall(now).slice(0, 10),
    title: "Claude is stopped: Command Center reached its weekly cap",
    detail:
      `Used ${s.used.toLocaleString("en-US")} of ${(s.cap ?? 0).toLocaleString("en-US")} tokens this week. ` +
      "Everything that does not use Claude keeps working. Claude starts again Monday at 2:00 AM, or now if you override.",
    actions: [
      { kind: "run", label: "Override until Monday", run: "claude-cap-override" },
      { kind: "link", label: "Change the cap", href: "/settings#assistant" },
    ],
    at: nowEastern(now),
  });
}

// One month after the first real run, ask Josh once for a cap, with the real weekly use (Josh,
// 2026-12-24 07:25: "1 month with no cap"). Not asked if a cap is already set.
export function askForCapIfDue(now: Date = new Date()): boolean {
  if (getWeeklyCap() !== null || getSetting(ASK_KEY)) return false;
  const first = getDb().prepare("SELECT MIN(at) AS at FROM claude_calls").get() as { at: string | null };
  if (!first.at) return false;
  const due = new Date(first.at);
  due.setUTCMonth(due.getUTCMonth() + 1);
  if (now.getTime() < due.getTime()) return false;
  const weekAgo = (n: number) => easternStamp(new Date(now.getTime() - n * 7 * 86_400_000)).slice(0, 19);
  const last4 = ownUsageSince(weekAgo(4));
  const last1 = ownUsageSince(weekAgo(1));
  const say = (n: number | null) => (n === null ? "not read" : `${n.toLocaleString("en-US")} tokens`);
  const missed = last4.notRead ? ` ${last4.notRead} runs did not report their tokens and are not in these numbers.` : "";
  addNeedsYou({
    source: "claude-cap-ask",
    sourceLabel: "Claude use",
    ref: "first-month",
    title: "Set a weekly cap for Command Center's Claude use",
    detail:
      `The first month is over. Last 7 days: ${say(last1.tokens)}. ` +
      `Average week over the last 4: ${say(last4.tokens === null ? null : Math.round(last4.tokens / 4))}.${missed}`,
    actions: [{ kind: "link", label: "Set the cap", href: "/settings#assistant" }],
    at: nowEastern(now),
  });
  setSetting(ASK_KEY, nowEastern(now));
  return true;
}

// ---- All Claude use ----------------------------------------------------------------------------

export type PlanUsage = { pct: number | null; resetsAt: string | null; readAt: string | null };

export function savePlanReading(r: PlanReading, now: Date = new Date()): void {
  const cur = planUsage(now);
  // A run that names the same week but leaves the percentage out does not erase one read earlier.
  if (r.pct === null && cur.pct !== null && (r.resetsAt === null || r.resetsAt === cur.resetsAt)) return;
  getDb()
    .prepare(
      `INSERT INTO claude_plan_usage (id, pct, resets_at, read_at) VALUES (1, ?, ?, ?)
       ON CONFLICT(id) DO UPDATE SET pct = excluded.pct, resets_at = excluded.resets_at, read_at = excluded.read_at`,
    )
    .run(r.pct, r.resetsAt, nowEastern(now));
}

// The last reading. Once its week has reset the percentage is out of date, so it is "not read" again.
export function planUsage(now: Date = new Date()): PlanUsage {
  const r = getDb().prepare("SELECT pct, resets_at, read_at FROM claude_plan_usage WHERE id = 1").get() as
    | { pct: number | null; resets_at: string | null; read_at: string }
    | undefined;
  if (!r) return { pct: null, resetsAt: null, readAt: null };
  const weekOver = r.resets_at
    ? new Date(r.resets_at).getTime() <= now.getTime()
    : now.getTime() - new Date(r.read_at).getTime() > 7 * 86_400_000;
  if (weekOver) return { pct: null, resetsAt: null, readAt: r.read_at };
  return { pct: r.pct, resetsAt: r.resets_at, readAt: r.read_at };
}

export type Meters = {
  own: OwnUsage;
  cap: CapState;
  plan: PlanUsage;
};

export function readMeters(now: Date = new Date()): Meters {
  return { own: ownUsageThisWeek(now), cap: capState(now), plan: planUsage(now) };
}
