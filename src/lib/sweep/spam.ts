import { getDb } from "@/lib/db";
import { getSetting, setSetting } from "@/lib/kanban/state";
import { nowEastern } from "@/lib/kanban/time";
import { SettingError } from "@/lib/assistant/settings";
import { addNeedsYou } from "@/lib/needs/store";
import { setMark } from "@/lib/phone/store";
import { usDigits } from "@/lib/texts/keys";
import { dropThread } from "@/lib/texts/store";

// Likely spam (CC15 spec section 4). A number the sweep or Phone lookup takes for spam is hidden from the
// Texts and Missed calls screens at once and shown once as a J item. Nothing is ever deleted. Command
// Center does not press Messages' own Delete and Report Junk: that could not be proved reliable in the
// build, so a confirmed number stays hidden and Josh reports it on his iPhone if he wants Apple to know.

export type SpamState = "likely" | "confirmed" | "wrong";
export type SpamRow = { key: string; state: SpamState; foundAt: string; decidedAt: string | null; decidedBy: string | null };
export const ON_IPHONE = "To tell Apple too, report it on your iPhone.";

const DAY = 86_400_000;
const AUTO_KEY = "sweep_auto_spam";
export const AUTO_SPAM_SOURCE = "sweep-auto-spam";
const MIN_CONFIRMED = 5;

export function listSpam(): SpamRow[] {
  return getDb().prepare("SELECT key, state, found_at AS foundAt, decided_at AS decidedAt, decided_by AS decidedBy FROM sweep_spam ORDER BY found_at DESC, key").all() as SpamRow[];
}
export const spamState = (key: string): SpamState | null => listSpam().find((r) => r.key === key)?.state ?? null;

// Hides the number. Returns false when it was judged before, so Josh's own answer is never overruled.
export function markLikely(key: string, now: Date): boolean {
  const added = getDb().prepare("INSERT INTO sweep_spam (key, state, found_at) VALUES (?, 'likely', ?) ON CONFLICT(key) DO NOTHING").run(key, nowEastern(now)).changes === 1;
  if (added) dropThread(key);
  return added;
}

export function confirmSpam(key: string, by: string, now: Date): void {
  const r = getDb().prepare("UPDATE sweep_spam SET state = 'confirmed', decided_at = ?, decided_by = ? WHERE key = ? AND state = 'likely'").run(nowEastern(now), by, key);
  const ten = usDigits(key);
  if (r.changes && ten) setMark(ten, "spam", by, "From a text", nowEastern(now)); // Phone lookup knows it too
}

// Josh says it is not spam: it is back on the Texts screen at the next look and never marked again.
export function notSpam(key: string, by: string, now: Date): void {
  const r = getDb().prepare("UPDATE sweep_spam SET state = 'wrong', decided_at = ?, decided_by = ? WHERE key = ? AND state != 'wrong'").run(nowEastern(now), by, key);
  const ten = usDigits(key);
  if (r.changes && ten) setMark(ten, "real", by, "Not spam", nowEastern(now));
}

// ---- Confirming by itself: off until Josh turns it on ------------------------------------------------------

export const autoSpamOn = (): boolean => getSetting(AUTO_KEY) === "1";

export function mayAutoSpam(now: Date): boolean {
  const all = listSpam();
  const since = (t: string | null) => (t ? now.getTime() - new Date(t).getTime() : 0);
  const confirmed = all.filter((r) => r.state === "confirmed");
  const wrongLately = all.some((r) => r.state === "wrong" && since(r.decidedAt) < 30 * DAY);
  return confirmed.length >= MIN_CONFIRMED && all.some((r) => since(r.foundAt) >= 30 * DAY) && !wrongLately;
}

export function setAutoSpam(on: boolean, by: string, now: Date = new Date()): void {
  if (by !== "josh") throw new SettingError("Only Josh can change this.");
  if (on && !mayAutoSpam(now)) throw new SettingError(`This can be turned on after 30 days with no wrong calls and ${MIN_CONFIRMED} confirmed.`);
  setSetting(AUTO_KEY, on ? "1" : "0");
}

export function offerAutoSpam(now: Date): void {
  if (autoSpamOn() || !mayAutoSpam(now)) return;
  if (getDb().prepare("SELECT 1 FROM needs_you WHERE source = ?").get(AUTO_SPAM_SOURCE)) return;
  addNeedsYou({
    source: AUTO_SPAM_SOURCE,
    sourceLabel: "Spam",
    ref: "offer",
    title: "Confirm likely spam without asking?",
    detail: "30 days with no wrong calls. Each one is still listed in the summary, with Not spam beside it. Settings turns it off again.",
    onlyJosh: true,
    actions: [{ kind: "run", label: "Turn it on", run: "sweep-auto-spam" }],
    at: nowEastern(now),
  });
}
