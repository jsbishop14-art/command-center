import { getDb } from "@/lib/db";
import { featureOn } from "@/lib/assistant/features";
import { clearProblem } from "@/lib/assistant/problems";
import { nowEastern } from "@/lib/kanban/time";
import { readingFailed } from "./failed";
import { handleKey } from "./keys";
import { Directory } from "./people";
import { readCalls, readTranscripts, readVoicemails, ScriptError } from "./script";
import { myKey } from "./settings";
import { getMarks, listThreads } from "./store";

// Josh's voicemails (CC19 spec section 2). The app keeps only who, when and how long. What was said and the
// recording stay on the Mac and are read again each time, for him alone. People he left out or marked
// personal are gone before anything is kept.

const DAY = 86_400_000;
const KEEP_DAYS = 60; // as far back as the first sweep looks
export const LIST_DAYS = 14; // the Missed calls screen

export type SavedVoicemail = { id: number; key: string; at: string; seconds: number; words: boolean; doneAt: string | null };
const read = (where: string, ...a: unknown[]) =>
  (getDb().prepare(`SELECT row_id AS id, key, at, seconds, words, done_at AS doneAt FROM voicemails WHERE ${where} ORDER BY row_id`).all(...a) as (Omit<SavedVoicemail, "words"> & { words: number })[]).map((v): SavedVoicemail => ({ ...v, words: v.words === 1 }));

export const getVoicemail = (id: number): SavedVoicemail | null => read("row_id = ?", id)[0] ?? null;
export const allVoicemails = (): SavedVoicemail[] => read("1");

// Without the call history (its own Problem says so) voicemail still works; only "called back" is not seen.
const callsOrNone = (since: number) =>
  readCalls(since).catch((e) => {
    if (e instanceof ScriptError) return [];
    throw e;
  });

// On the timer. Follows the Mac's own list: a voicemail deleted there is gone here too.
export async function followVoicemails(now: Date = new Date()): Promise<void> {
  if (!featureOn("voicemail")) return;
  try {
    const since = now.getTime() - KEEP_DAYS * DAY;
    const found = await readVoicemails(since);
    // Spoken to, or texted by Josh, after it was left: no call back needed.
    const spoke = new Map<string, number>();
    const later = (key: string | null, at: number) => key && spoke.set(key, Math.max(spoke.get(key) ?? 0, at));
    if (featureOn("missed_calls")) for (const c of await callsOrNone(since)) if (c.made || c.answered) later(handleKey(c.handle), c.at);
    for (const t of listThreads()) if (t.lastMineAt) later(t.key, new Date(t.lastMineAt).getTime());
    const people = new Directory();
    const marks = getMarks();
    const kept = found.filter((v) => {
      const key = handleKey(v.handle);
      return !key || (key !== myKey() && !people.isLeftOut(key) && marks.get(key) !== "personal");
    });
    const db = getDb();
    db.transaction(() => {
      const ids = new Set(kept.map((v) => v.id));
      for (const old of allVoicemails()) if (!ids.has(old.id)) db.prepare("DELETE FROM voicemails WHERE row_id = ?").run(old.id);
      const put = db.prepare(
        `INSERT INTO voicemails (row_id, key, at, seconds, words, done_at) VALUES (@id, @key, @at, @seconds, @words, @done)
         ON CONFLICT(row_id) DO UPDATE SET key = excluded.key, at = excluded.at, seconds = excluded.seconds, words = excluded.words, done_at = COALESCE(done_at, excluded.done_at)`,
      );
      for (const v of kept) {
        const key = handleKey(v.handle) ?? "";
        const spokeAt = spoke.get(key) ?? 0;
        put.run({ id: v.id, key, at: nowEastern(new Date(v.at)), seconds: v.seconds, words: v.words ? 1 : 0, done: spokeAt > v.at ? nowEastern(new Date(spokeAt)) : null });
      }
    })();
    clearProblem("voicemail:read");
  } catch (e) {
    readingFailed("voicemail:read", "voicemail", e);
  }
}

// The ones still waiting for him: not called back, and not hidden as spam.
export function openVoicemails(now: Date = new Date()): SavedVoicemail[] {
  if (!featureOn("voicemail")) return [];
  const people = new Directory();
  return read("done_at IS NULL").filter((v) => now.getTime() - new Date(v.at).getTime() < LIST_DAYS * DAY && (!v.key || people.person(v.key).standing !== "hidden"));
}

export function finishVoicemails(where: { key: string } | { id: number }): void {
  const at = nowEastern();
  if ("id" in where) getDb().prepare("UPDATE voicemails SET done_at = ? WHERE row_id = ? AND done_at IS NULL").run(at, where.id);
  else getDb().prepare("UPDATE voicemails SET done_at = ? WHERE key = ? AND key != '' AND done_at IS NULL").run(at, where.key);
}

// What was said, for voicemails already in the list above and nobody else's.
export const wordsOf = (list: SavedVoicemail[]): Promise<Record<string, string>> => readTranscripts(list.filter((v) => v.words).map((v) => v.id));

export const lengthLabel = (seconds: number): string => (seconds < 60 ? `${seconds} sec` : `${Math.floor(seconds / 60)} min ${seconds % 60} sec`);
