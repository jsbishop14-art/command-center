import { createHash } from "node:crypto";
import { getDb } from "@/lib/db";
import { getSetting, setSetting } from "@/lib/kanban/state";
import { nowEastern, todayEastern } from "@/lib/kanban/time";
import { addDays, daysFrom } from "@/lib/ezbinder/dates";
import { featureOn } from "@/lib/assistant/features";
import { clearProblem, raiseProblem } from "@/lib/assistant/problems";
import { SettingError } from "@/lib/assistant/settings";
import { dayLabel } from "@/lib/day/settings";
import { GoogleError } from "@/lib/mail/api";
import { linkTo } from "@/lib/links";
import { addNeedsYou, openFrom, settleNeedsYou } from "@/lib/needs/store";
import { maskNumbers } from "@/lib/receipts/mask";
import { trackerReady, trackerRows, type TrackerRow } from "./sheet";

// The open permits (CC17 spec section 1): what the tracker says, what the city says beside it, and an item
// once for each date or hold that needs him.

export const PERMITS_SOURCE = "permits";
export const DUE_DAYS = 7;
export const EXPIRY_DAYS = 60;

export type Permit = TrackerRow & { key: string; cityStatus: string; cityNote: string; cityAt: string | null; citySlot: string; at: string };
type Row = Omit<Permit, "waitingOn" | "nextAction" | "cityStatus" | "cityNote" | "cityAt" | "citySlot"> & { waiting_on: string; next_action: string; city_status: string; city_note: string; city_at: string | null; city_slot: string };

export const listPermits = (): Permit[] =>
  (getDb().prepare("SELECT * FROM permits ORDER BY COALESCE(due, '9999'), COALESCE(expires, '9999'), client, number").all() as Row[]).map(({ waiting_on, next_action, city_status, city_note, city_at, city_slot, ...r }) => ({
    ...r, waitingOn: waiting_on, nextAction: next_action, cityStatus: city_status, cityNote: city_note, cityAt: city_at, citySlot: city_slot,
  }));

const CLOSED = /\b(closed|finaled|finalled|complete|completed|c\.?o\.? issued|cancel+ed|void|voided|withdrawn|done)\b/i;
const NOTHING = /^(n\/?a|no|none|-+|—|false|0)?$/i;
export const onHold = (p: Pick<Permit, "hold" | "stage">): string => (!NOTHING.test(p.hold.trim()) ? p.hold.trim() : /\bon hold\b/i.test(p.stage) ? p.stage : "");
const keyOf = (r: TrackerRow) => createHash("sha256").update((r.number || `${r.client}|${r.address}`).toLowerCase().replace(/\s+/g, " ")).digest("hex").slice(0, 16);

export function savePermits(rows: TrackerRow[], now: Date): void {
  const db = getDb();
  const at = nowEastern(now);
  const open = rows.filter((r) => !CLOSED.test(r.stage));
  db.transaction(() => {
    const keep = new Set<string>();
    for (const r of open) {
      const key = keyOf(r);
      if (keep.has(key)) continue;
      keep.add(key);
      const m = Object.fromEntries(Object.entries(r).map(([k, v]) => [k, typeof v === "string" && k !== "link" ? maskNumbers(v) : v]));
      db.prepare(
        `INSERT INTO permits (key, client, address, number, stage, hold, waiting_on, next_action, due, expires, link, at)
         VALUES (@key, @client, @address, @number, @stage, @hold, @waitingOn, @nextAction, @due, @expires, @link, @at)
         ON CONFLICT(key) DO UPDATE SET client = excluded.client, address = excluded.address, number = excluded.number, stage = excluded.stage, hold = excluded.hold,
           waiting_on = excluded.waiting_on, next_action = excluded.next_action, due = excluded.due, expires = excluded.expires, at = excluded.at,
           city_status = CASE WHEN link = excluded.link THEN city_status ELSE '' END, city_note = CASE WHEN link = excluded.link THEN city_note ELSE '' END,
           city_at = CASE WHEN link = excluded.link THEN city_at ELSE NULL END, city_slot = CASE WHEN link = excluded.link THEN city_slot ELSE '' END, link = excluded.link`,
      ).run({ ...m, key, at });
    }
    for (const { key } of db.prepare("SELECT key FROM permits").all() as { key: string }[]) if (!keep.has(key)) db.prepare("DELETE FROM permits WHERE key = ?").run(key);
  })();
}

export function forgetPermits(): void {
  getDb().prepare("DELETE FROM permits").run();
  setSetting("permits_read", "");
}

const name = (p: Permit) => [p.client || p.address, p.number].filter(Boolean).join(", ");

// One item for each reason, made once: the reason holds the date, so a date that moves is a new one.
export function raisePermits(now: Date): void {
  const today = todayEastern(now);
  const wanted = new Map<string, { p: Permit; title: string }>();
  for (const p of listPermits()) {
    if (p.due && p.due <= addDays(today, DUE_DAYS)) {
      const n = daysFrom(today, p.due);
      wanted.set(`${p.key}:due:${p.due}`, { p, title: `Permit ${name(p)}: ${p.nextAction || "next action"} ${n < 0 ? `was due ${dayLabel(p.due)}` : n === 0 ? "is due today" : `is due ${dayLabel(p.due)}`}` });
    }
    if (p.expires && p.expires <= addDays(today, EXPIRY_DAYS)) wanted.set(`${p.key}:expires:${p.expires}`, { p, title: `Permit ${name(p)} ${p.expires < today ? "expired" : "expires"} ${dayLabel(p.expires)}` });
    const hold = onHold(p);
    if (hold) wanted.set(`${p.key}:hold:${createHash("sha256").update(hold.toLowerCase()).digest("hex").slice(0, 8)}`, { p, title: `Permit ${name(p)} has a hold: ${hold}` });
  }
  for (const i of openFrom(PERMITS_SOURCE)) if (!wanted.has(i.sourceRef)) settleNeedsYou(PERMITS_SOURCE, i.sourceRef, nowEastern(now));
  for (const [ref, { p, title }] of wanted) {
    if (getDb().prepare("SELECT 1 FROM needs_you WHERE source = ? AND source_ref = ?").get(PERMITS_SOURCE, ref)) continue;
    addNeedsYou({
      source: PERMITS_SOURCE, sourceLabel: "Permits", ref, title, at: nowEastern(now),
      detail: [p.address, p.stage && `Stage: ${p.stage}`, p.waitingOn && `Waiting on: ${p.waitingOn}`, p.nextAction && `Next: ${p.nextAction}`].filter(Boolean).join(" · "),
      actions: [{ kind: "link", label: "Open Permits", href: "/permits" }, ...(p.link ? [linkTo({ to: "permit", id: p.key })] : [])],
    });
  }
}

const PROBLEM = "permits:sheet";
export async function readPermits(now: Date = new Date()): Promise<number> {
  if (!trackerReady()) throw new SettingError("Connect the permit tracker and choose its sheet in Settings first.");
  try {
    savePermits(await trackerRows(), now);
  } catch (e) {
    if (!(e instanceof GoogleError)) throw e;
    raiseProblem({ key: PROBLEM, label: "Permit tracker", reason: `The permit tracker could not be read. ${e.message}`, linkHref: "/settings#jobs-day", linkLabel: "Open Settings" });
    throw e;
  }
  clearProblem(PROBLEM);
  setSetting("permits_read", nowEastern(now));
  raisePermits(now);
  return listPermits().length;
}
export const permitsReadAt = (): string | null => getSetting("permits_read") || null;

const EVERY = 2 * 3_600_000;
let tried = 0;
export const resetPermitsForTest = (): void => void (tried = 0);
// Every two hours from 6 in the morning to 8 at night.
export async function permitsTick(now: Date = new Date()): Promise<void> {
  if (!featureOn(PERMITS_SOURCE) || !featureOn("needs_you") || !trackerReady()) return;
  const hour = Number(nowEastern(now).slice(11, 13));
  const last = permitsReadAt();
  if (hour < 6 || hour >= 20 || (last && now.getTime() - new Date(last).getTime() < EVERY) || now.getTime() - tried < 30 * 60_000) return;
  tried = now.getTime();
  try {
    await readPermits(now);
  } catch (e) {
    if (!(e instanceof GoogleError)) throw e;
  }
}
