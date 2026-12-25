import { getDb } from "@/lib/db";
import { getSetting, setSetting } from "@/lib/kanban/state";
import { nowEastern, todayEastern } from "@/lib/kanban/time";
import { featureOn } from "@/lib/assistant/features";
import { SettingError } from "@/lib/assistant/settings";
import { ConnectorError, readTool, writeTool } from "@/lib/ezconnector/client";
import { records, text } from "@/lib/ezconnector/answer";
import { SignInError } from "@/lib/ezconnector/oauth";
import { jobPlace, linkTo } from "@/lib/links";
import { addNeedsYou, closeOwnItem, updateNeedsYou } from "@/lib/needs/store";
import { openJobs } from "@/lib/receipts/item";
import { jobNamed } from "./named";

// Punch items (CC17 spec section 1). The form is filled in by code from the client's own words; Josh's press
// of Add is his approval of what it says. Nothing is written to EZ Binder any other way.

export const PUNCH_SOURCE = "punch_items";

// One plain pattern, not one put together from pieces: the production build damages \b in those.
const PLACE =
  /\b(?:(upstairs|downstairs|front|back|left|right|north|south|east|west|second floor|first floor)\s+)?(master bathroom|primary bathroom|guest bathroom|half bath|powder room|master bedroom|primary bedroom|guest bedroom|living room|family room|dining room|laundry room|mud room|utility room|front door|back door|front porch|back porch|pool deck|pool house|kitchen|bathroom|bedroom|bath|garage|patio|porch|hallway|hall|closet|pantry|foyer|entry|office|den|stairs|staircase|attic|roof|balcony|deck|driveway|yard|shower|ceiling|exterior|outside)\b/i;
const up = (s: string) => s.replace(/^./, (c) => c.toUpperCase());

// A title and a place out of what the client wrote. A photo alone gives neither, so he types them.
export function punchFrom(words: string): { title: string; location: string } {
  const flat = words.replace(/\s+/g, " ").trim();
  const place = PLACE.exec(flat);
  const said = (flat.split(/(?<=[.!?])\s|\n/).filter((s) => !/^(hi|hey|hello|good (morning|afternoon|evening)|thanks|thank you|ok|okay)\b[^a-z]*(\w+[,.!]*)?$/i.test(s.trim())).sort((a, b) => Number(!!PLACE.exec(b)) - Number(!!PLACE.exec(a)))[0] ?? "")
    .replace(/^(?:(?:hi|hey|hello)\b[^,.!]{0,20}[,.!]\s*)?(?:(?:just |also |and |so )*(?:wanted to let you know|noticed|we noticed|i noticed|can you|could you|please)\s+(?:that\s+)?)*/i, "")
    .replace(/[.!?]+$/, "")
    .trim();
  return { title: up(said.length > 90 ? `${said.slice(0, 90).replace(/\s+\S*$/, "")}` : said), location: place ? up(place[0].toLowerCase()) : "" };
}

export type PunchForm = { jobs: { id: string; name: string }[]; job: string; title: string; location: string };
// `known`: the names of the jobs this person is the client of.
export function punchForm(words: string, known: string[]): PunchForm {
  const jobs = openJobs();
  const theirs = jobs.filter((j) => known.some((k) => k.toLowerCase() === j.name.toLowerCase()));
  const job = theirs.length === 1 ? theirs[0].id : (jobNamed(words, theirs.length ? theirs : jobs)?.id ?? "");
  return { jobs: jobs.map(({ id, name }) => ({ id, name })), job, ...punchFrom(words) };
}

const MAX = { title: 200, location: 100, note: 1000 };
export async function addPunch(p: { projectId: string; title: string; location: string; note: string; formId: string; by: string }, now: Date = new Date()): Promise<string> {
  if (p.by !== "josh") throw new SettingError("Only Josh can approve this.");
  if (!featureOn(PUNCH_SOURCE)) throw new SettingError("Turn on Punch items in Settings first.");
  const job = openJobs().find((j) => j.id === p.projectId);
  if (!job) throw new SettingError("Pick the job.");
  const [title, location, note] = [p.title, p.location, p.note].map((x) => x.replace(/\s+/g, " ").trim());
  if (!title) throw new SettingError("Enter what has to be fixed.");
  if (title.length > MAX.title || location.length > MAX.location || note.length > MAX.note) throw new SettingError("Keep it shorter: 200 characters for the title, 100 for the place, 1,000 for the note.");
  if (!/^[\w-]{8,64}$/.test(p.formId)) throw new SettingError("Open the form again, then add it.");
  const ref = `add:${p.formId}`;
  // Every write to EZ Binder is tied to an item. The form's own number makes a double press the same one.
  if (getDb().prepare("SELECT 1 FROM needs_you WHERE source = ? AND source_ref = ?").get(PUNCH_SOURCE, ref)) return "Already added.";
  const { item } = addNeedsYou({ source: PUNCH_SOURCE, sourceLabel: "Punch items", ref, title: `Adding a punch item to ${job.name}: ${title}`, job: job.name, locked: true, onlyJosh: true, actions: [linkTo(jobPlace(job.id))], at: nowEastern(now) });
  try {
    await writeTool("add_punch_item", { project_id: job.id, title, ...(location ? { location } : {}), ...(note ? { description: note } : {}) }, { kind: "item", itemId: item.id, by: "josh" });
  } catch (e) {
    const refused = e instanceof SignInError || (e instanceof ConnectorError && e.refused);
    if (refused) closeOwnItem(item.id, "skipped", "app", nowEastern(now));
    else updateNeedsYou(item.id, { title: `Check whether this punch item is in EZ Binder: ${title}`, detail: `EZ Binder did not confirm it for ${job.name}. Look there before adding it again.`, locked: false });
    if (!(e instanceof SignInError || e instanceof ConnectorError)) throw e;
    throw new SettingError(refused ? `Not added. ${e.message}` : "EZ Binder did not confirm it. Look there before adding it again: the link is on Needs you.");
  }
  closeOwnItem(item.id, "finished", p.by, nowEastern(now));
  getDb().prepare("DELETE FROM day_briefs").run(); // a prep brief opened after this reads the job again
  await countPunch(job.id, now).catch(() => {}); // the item is in; the count is read again tomorrow
  return `Added to ${job.name}.`;
}

// ---- Open counts, shown on the job ----------------------------------------------------------------------

const CLOSED = /clos|complete|done|resolved|verified|cancel/i;
export const openPunchIn = (answer: unknown): string[] =>
  records(answer).filter((r) => !CLOSED.test(text(r, "status", "state")) && !text(r, "completed_at", "closed_at")).map((r) => [text(r, "title", "name", "description"), text(r, "location")].filter(Boolean).join(", "));

export async function countPunch(projectId: string, now: Date = new Date()): Promise<string[]> {
  const list = openPunchIn(await readTool<unknown>("list_punch_items", { project_id: projectId }));
  getDb().prepare("INSERT INTO punch_counts (project_id, open, at) VALUES (?, ?, ?) ON CONFLICT(project_id) DO UPDATE SET open = excluded.open, at = excluded.at").run(projectId, list.length, nowEastern(now));
  return list;
}

export const punchOpen = (projectId: string): number | null => (getDb().prepare("SELECT open FROM punch_counts WHERE project_id = ?").get(projectId) as { open: number } | undefined)?.open ?? null;

export type JobCount = { id: string; name: string; open: number };
export const punchCounts = (): JobCount[] =>
  featureOn(PUNCH_SOURCE) ? (getDb().prepare("SELECT j.project_id AS id, j.name, p.open FROM punch_counts p JOIN texts_jobs j ON j.project_id = p.project_id ORDER BY j.name").all() as JobCount[]) : [];

let tried = 0;
export const resetPunchForTest = (): void => void (tried = 0);
// Once a day for every open job.
export async function punchTick(now: Date = new Date()): Promise<void> {
  const today = todayEastern(now);
  if (!featureOn(PUNCH_SOURCE) || getSetting("punch_checked") === today || now.getTime() - tried < 30 * 60_000) return;
  tried = now.getTime();
  const jobs = openJobs();
  if (!jobs.length) return;
  try {
    for (const j of jobs) await countPunch(j.id, now);
    setSetting("punch_checked", today);
  } catch (e) {
    if (!(e instanceof ConnectorError || e instanceof SignInError)) throw e;
  }
}
