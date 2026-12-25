import { getDb } from "@/lib/db";
import { getSetting, setSetting } from "@/lib/kanban/state";
import { nowEastern } from "@/lib/kanban/time";
import { featureOn } from "@/lib/assistant/features";
import { SettingError } from "@/lib/assistant/settings";
import { clearProblem, raiseProblem } from "@/lib/assistant/problems";
import { ClaudeError } from "@/lib/claude/run";
import type { StartedBy } from "@/lib/claude/usage";
import { GoogleError } from "@/lib/mail/api";
import { mailReady } from "@/lib/mail/read";
import { addNeedsYou, settleNeedsYou } from "@/lib/needs/store";
import { collectTravel, markTravel } from "@/lib/personal/travel";
import { saveTravel } from "@/lib/personal/trips";
import { canAskEzBinder, refreshJobs } from "@/lib/texts/people";
import { showKey } from "@/lib/texts/keys";
import { ScriptError } from "@/lib/texts/script";
import { allVoicemails } from "@/lib/texts/voicemail";
import { acquireSyncLock, isSyncInProgress, releaseSyncLock } from "@/lib/sync-lock";
import { sortBatch } from "./claude";
import { collect, FIRST_DONE, MAIL_SINCE, markSeen, MAX_BATCH, type Conversation } from "./collect";
import { findItems, forgetWords, getItem, isOpen, needsOf, saveItem, settleThread, updateItem, type SweepItem } from "./items";
import { land } from "./land";
import { autoOn, examples, forgetExamples, neverAuto, offerAuto } from "./learn";
import { plan, type JobRef } from "./plan";
import { sendDraft } from "./replies";
import { offerAutoSpam } from "./spam";
import { autoSentLine, makeSummary, sendSummaries } from "./summary";

// One sweep (CC15 spec section 1): code settles what it can, Claude is asked once about the rest, code
// carries it out, and the summary goes out. Nothing new: no Claude call and no summary. If Claude cannot
// answer, nothing is marked as read, so the next sweep brings it again.

export const REVIEW_SOURCE = "sweep-review";

const openJobs = (): JobRef[] => getDb().prepare("SELECT project_id AS id, name FROM texts_jobs ORDER BY name").all() as JobRef[];
export const reviewList = (): SweepItem[] => findItems("state = 'review'");
export const firstRunDone = (): boolean => !!getSetting(FIRST_DONE);

export async function sweepStep(now: Date, startedBy: StartedBy): Promise<string> {
  if (!featureOn("needs_you")) return "Turn on the Needs you list first, so there is somewhere to put what is found";
  if (!featureOn("texts") && !featureOn("voicemail") && !mailReady()) return "Nothing to read: turn on Texts or connect Gmail";
  const lock = !isSyncInProgress(); // holds the updater off while Claude works
  if (lock) acquireSyncLock(`sweep-${now.getTime()}`);
  try {
    return await sweep(now, startedBy);
  } catch (e) {
    if (!(e instanceof ClaudeError || e instanceof GoogleError || e instanceof ScriptError)) throw e;
    const reason = e instanceof ScriptError ? "Messages cannot be read right now." : e.message;
    raiseProblem({ key: "sweep:read", label: "Text and email sweep", reason: `${reason} Nothing was lost: the next sweep reads it again.` });
    return `The sweep stopped. ${reason} The next one reads it again`;
  } finally {
    if (lock) releaseSyncLock();
  }
}

async function sweep(now: Date, startedBy: StartedBy): Promise<string> {
  const first = !firstRunDone();
  if (canAskEzBinder()) await refreshJobs(now).catch(() => false); // yesterday's job list still works
  const got = await collect(now);
  const jobs = openJobs();
  getDb().transaction(() => markSeen(got.settled, now))();
  const travel = await collectTravel(now); // confirmation emails for Trips, in the same call
  markTravel(travel.done, now);
  let asked = 0;
  let found = 0;
  // One call for everything. Only the first run, with 60 days to read, may need more than one.
  for (let from = 0; from === 0 || (first && from < got.ask.length); from += MAX_BATCH) {
    const batch = got.ask.slice(from, from + MAX_BATCH);
    const trips = from === 0 ? travel.ask : [];
    const { items: results, travel: booked } = batch.length || trips.length ? await sortBatch(batch, jobs.map((j) => j.name), examples(), startedBy, now, trips) : { items: [], travel: [] };
    // Saved and marked as read in one step, so a crash can neither lose a message nor repeat an item.
    const made = getDb().transaction(() => {
      const items: SweepItem[] = [];
      batch.forEach((c, i) => {
        plan(c, results[i], jobs, now).forEach((p, n) => {
          p.data.neverAuto = p.draft ? neverAuto(c, p.draft, results[i].sure, results[i].payment, p.replyKind) : null;
          const item = saveItem(c, p, n, now);
          if (item) items.push(item);
        });
        markSeen(c.seen, now);
      });
      for (const { key, voicemail } of from === 0 ? got.spamByLookup : []) {
        const c = lookupSpam(key, voicemail, now);
        const item = featureOn("spam") ? saveItem(c, { kind: "spam", title: `Likely spam${voicemail ? " voicemail" : ""}: ${showKey(key)}`, detail: "Phone lookup says likely telemarketer", job: null, draft: null, replyKind: null, data: { name: showKey(key), key, known: false, group: false, sure: true, payment: false, quote: "", ...(voicemail ? { voicemail } : {}) } }, 0, now) : null;
        if (item) items.push(item);
      }
      trips.forEach((m, i) => saveTravel(m, booked[i], now));
      markTravel(trips, now);
      return items;
    })();
    // He answered it himself: the older item about that conversation is over.
    for (const c of batch) if (c.lines[c.lines.length - 1]?.mine) settleThread(c.thread, null, now);
    asked += batch.length;
    found += made.length;
    if (!first) for (const i of made) await carryOut(i, now);
  }
  const left = got.ask.length - asked;
  travel.finish();
  settleAnswered(now);
  if (left === 0) setSetting(MAIL_SINCE, String(now.getTime() - 10 * 60_000));
  clearProblem("sweep:read");
  if (first) {
    setSetting(FIRST_DONE, nowEastern(now));
    if (reviewList().length) {
      addNeedsYou({
        source: REVIEW_SOURCE,
        sourceLabel: "Text and email sweep",
        ref: "first-run",
        title: `Your 60-day review list is ready: ${reviewList().length} to look at`,
        detail: "Nothing on it is done until you approve it, all at once or one by one.",
        onlyJosh: true,
        actions: [{ kind: "link", label: "Open the list", href: "/summary#review" }],
        at: nowEastern(now),
      });
    }
  }
  offerAuto(now);
  offerAutoSpam(now);
  makeSummary(now, first ? reviewList().length : 0);
  await sendSummaries(now);
  const more = left ? `. ${left} more wait for the next sweep` : "";
  const trips = travel.ask.length ? `. ${travel.ask.length} travel email${travel.ask.length === 1 ? "" : "s"} read` : "";
  if (asked === 0 && found === 0) return `Texts and email: nothing new${trips}`;
  return `Texts and email: ${asked} conversation${asked === 1 ? "" : "s"} read, ${found} item${found === 1 ? "" : "s"} found${more}${trips}`;
}

const lookupSpam = (key: string, voicemail: number | undefined, now: Date): Conversation => ({
  channel: voicemail ? "voicemail" : "text", thread: voicemail ? `v:${key}` : key, key, name: showKey(key), known: false, group: false, role: "", jobs: [], subject: null, lines: [], upto: `lookup-${now.getTime()}`, seen: [],
});

// Lands it, then sends the reply by itself if, and only if, Josh switched that kind on and code finds
// nothing on the never list.
export async function carryOut(i: SweepItem, now: Date): Promise<void> {
  await land(i, now);
  const item = getItem(i.id)!;
  if (!["question", "waiting"].includes(item.kind) || !item.draft || item.data.neverAuto !== null || !autoOn(item.replyKind)) return;
  if (!featureOn("text_approvals") || !featureOn("send_replies")) return; // it must be listed in a summary
  const r = await sendDraft(item.id, null, `auto:${item.replyKind}`, now);
  if (r.kind === "sent") updateItem(item.id, { outcome: autoSentLine(item, item.draft) });
}

// Texts he answered from his phone since: their open items close by themselves.
function settleAnswered(now: Date): void {
  const rows = getDb().prepare("SELECT key, last_at AS last, last_mine_at AS mine FROM texts_threads WHERE last_mine_at IS NOT NULL").all() as { key: string; last: string; mine: string }[];
  for (const t of rows) {
    if (new Date(t.mine).getTime() < new Date(t.last).getTime()) continue;
    const open = findItems("thread = ? AND state = 'landed'", t.key).filter((i) => isOpen(i) && new Date(i.at).getTime() < new Date(t.mine).getTime());
    if (open.length) settleThread(t.key, null, now);
  }
  // The same for voicemails he called or texted back.
  const answered = new Set(allVoicemails().filter((v) => v.doneAt).map((v) => v.id));
  for (const i of findItems("thread LIKE 'v:%' AND state = 'landed'")) if (isOpen(i) && answered.has(i.data.voicemail!)) settleThread(i.thread, null, now);
}

// ---- The first run's review list ------------------------------------------------------------------------------

// Approve carries the item out exactly as a later sweep would. Nothing ever sends by itself from here.
export async function approveReview(ids: number[] | "all", by: string, now: Date = new Date()): Promise<string> {
  if (by !== "josh") throw new SettingError("Only Josh can approve these.");
  const list = reviewList().filter((i) => ids === "all" || ids.includes(i.id));
  for (const i of list) await land(i, now);
  closeReview(now);
  return list.length ? `${list.length} approved. What needs you is on Needs you.` : "That is already handled.";
}

export function dropReview(ids: number[] | "all", by: string, now: Date = new Date()): string {
  if (by !== "josh") throw new SettingError("Only Josh can approve these.");
  const list = reviewList().filter((i) => ids === "all" || ids.includes(i.id));
  for (const i of list) updateItem(i.id, { state: "dropped" });
  closeReview(now);
  return list.length ? `${list.length} dropped.` : "That is already handled.";
}

function closeReview(now: Date): void {
  // These were on the review list, so the next summary does not count them as news.
  getDb().prepare("UPDATE sweep_items SET summary_id = 0 WHERE state = 'landed' AND summary_id IS NULL").run();
  if (reviewList().length === 0) settleNeedsYou(REVIEW_SOURCE, "first-run", nowEastern(now));
}

// ---- The timer --------------------------------------------------------------------------------------------------

// Between sweeps: a summary that waited for alert hours, and words that are 30 days old.
export async function sweepUpkeep(now: Date = new Date()): Promise<void> {
  if (featureOn("text_approvals")) await sendSummaries(now);
  const day = nowEastern(now).slice(0, 10);
  if (getSetting("sweep_tidied") === day || !firstRunDone()) return;
  setSetting("sweep_tidied", day);
  forgetExamples(now);
  forgetWords(now);
  const old = nowEastern(new Date(now.getTime() - 90 * 86_400_000));
  getDb().prepare("DELETE FROM sweep_seen WHERE channel = 'email' AND at < ?").run(old);
}

export const openNumbered = (): SweepItem[] => findItems("number IS NOT NULL").filter((i) => needsOf(i)?.status === "open");
