import { alike, wordsOf } from "@/lib/receipts/words";

// THE ONE RULE FOR REPEATS IN THE WEEK (CC20 spec section 2). Josh's work calendar and EZ Binder often hold
// the same thing. This decides what is shown once, what is shown twice, and what he is asked about. It is
// used by Home on the desktop and on the phone and by nothing else. Pure code: no database, no Claude, and
// it changes only what is shown.

export type Entry = {
  id: string; // source, the id there, and the day: "ez:task-1@2026-12-07"
  source: string; // "ez" or a calendar's slug
  label: string; // where it came from, in words
  date: string;
  start: string | null; // "09:00", or null for all day
  end: string | null;
  title: string;
  place: string;
  jobId: string | null;
  jobName: string;
  jobWords: string; // the job's name, client and address: never a shared word for the work
  who: string[]; // the crew, from EZ Binder
  made: string | null; // the same mark on two entries: the app made both for one item
  kind: string; // EZ Binder's: crew, task, inspection or holiday. '' on a calendar
};
export type Item = { key: string; date: string; start: string | null; end: string | null; title: string; jobId: string | null; jobName: string; who: string[]; entries: Entry[] };
export type Ask = { a: Item; b: Item };
export type Joined = { items: Item[]; asks: Ask[] };

export type Answer = { a: string; b: string; sigA: string; sigB: string; answer: "same" | "different" };
// An answer holds while both stay as they were: another day, time or title and it is over.
export const signature = (e: Entry): string => [e.date, e.start ?? "", e.end ?? "", e.title.trim().toLowerCase()].join("|");
export const pairKey = (a: string, b: string): string => (a < b ? `${a} ${b}` : `${b} ${a}`);

const CLOSE = 15;
const minutes = (t: string) => Number(t.slice(0, 2)) * 60 + Number(t.slice(3, 5));
const apart = (a: Entry, b: Entry): number | null => (a.start && b.start ? Math.abs(minutes(a.start) - minutes(b.start)) : null);

const FILLER = new Set("the a an at on in of for to and with w by from re job project st street rd road ave avenue dr drive ln lane ct court blvd am pm".split(" "));
// Words for any visit. They count as the same work only when nothing in the titles says otherwise.
const ANY_VISIT = new Set("meeting meet visit call appointment appt site phone walk walkthrough check stop".split(" "));

// A shared word for the work itself. The job's own name is on both by definition, so it never counts.
export function sharedWork(a: Entry, b: Entry): boolean {
  const own = [...wordsOf(a.jobWords), ...wordsOf(b.jobWords)];
  const work = (e: Entry) => wordsOf(e.title).filter((w) => w.length > 1 && !/^\d+$/.test(w) && !FILLER.has(w) && !own.some((o) => alike(o, w) > 0));
  const [wa, wb] = [work(a), work(b)];
  const [sa, sb] = [wa, wb].map((l) => l.filter((w) => !ANY_VISIT.has(w)));
  const share = (x: string[], y: string[]) => x.some((w) => y.some((v) => alike(w, v) > 0));
  if (share(sa, sb)) return true;
  if (sa.length && sb.length) return false;
  return share(wa.filter((w) => w !== "site"), wb.filter((w) => w !== "site"));
}

const ORDER = ["ez", "josh_work", "josh_personal", "christine"];
const byTime = (x: { start: string | null; title: string }, y: { start: string | null; title: string }) => (x.start ?? "").localeCompare(y.start ?? "") || x.title.localeCompare(y.title);

function toItem(entries: Entry[]): Item {
  const [first] = entries;
  const timed = entries.find((e) => e.start) ?? first;
  const job = entries.find((e) => e.jobId) ?? first;
  return { key: entries.map((e) => e.id).join("+"), date: first.date, start: timed.start, end: timed.end, title: first.title, jobId: job.jobId, jobName: job.jobName, who: [...new Set(entries.flatMap((e) => e.who))], entries };
}

// `rule: false` is only for the test that shows the repeats come back without it.
export function joinWeek(entries: Entry[], answers: Answer[] = [], { rule = true }: { rule?: boolean } = {}): Joined {
  const inOrder = [...entries].sort((x, y) => x.date.localeCompare(y.date) || byTime(x, y) || ORDER.indexOf(x.source) - ORDER.indexOf(y.source) || x.id.localeCompare(y.id));
  if (!rule) return { items: inOrder.map((e) => toItem([e])), asks: [] };

  const said = new Map<string, "same" | "different">();
  const byId = new Map(entries.map((e) => [e.id, e]));
  for (const n of answers) {
    const [a, b] = [byId.get(n.a), byId.get(n.b)];
    if (a && b && signature(a) === n.sigA && signature(b) === n.sigB) said.set(pairKey(n.a, n.b), n.answer);
  }
  const answer = (a: Entry, b: Entry) => said.get(pairKey(a.id, b.id));

  // Google calendars: the same title, start and end is one entry, unless he said it is not.
  const groups: Entry[][] = [];
  for (const e of inOrder.filter((x) => x.source !== "ez")) {
    const same = groups.find((g) => signature(g[0]) === signature(e) && g.every((m) => answer(m, e) !== "different"));
    if (same) same.push(e);
    else groups.push([e]);
  }

  // EZ Binder beside them, one to one: the surest match first, then the closest in time.
  const ez = inOrder.filter((x) => x.source === "ez");
  type Pair = { e: Entry; g: Entry[]; rank: number; gap: number; join: boolean };
  const pairs: Pair[] = [];
  for (const e of ez) {
    for (const g of groups) {
      if (g[0].date !== e.date) continue;
      const his = g.map((m) => answer(e, m));
      if (his.includes("different")) continue;
      const gap = apart(e, g[0]);
      const made = !!e.made && g.some((m) => m.made === e.made);
      const job = !!e.jobId && g.some((m) => m.jobId === e.jobId);
      const otherJob = !!e.jobId && g.some((m) => m.jobId && m.jobId !== e.jobId);
      const close = gap !== null && gap <= CLOSE;
      const rank = his.includes("same") ? 0 : made && (gap === null || close) ? 1 : job && close && g.some((m) => sharedWork(e, m)) ? 2 : (made && !otherJob) || job ? 3 : 4;
      if (rank < 4) pairs.push({ e, g, rank, gap: gap ?? 24 * 60, join: rank < 3 });
    }
  }
  pairs.sort((x, y) => x.rank - y.rank || x.gap - y.gap || x.e.id.localeCompare(y.e.id) || x.g[0].id.localeCompare(y.g[0].id));
  const used = new Set<Entry>();
  const items: Item[] = [];
  const asks: Ask[] = [];
  for (const p of pairs) {
    if (used.has(p.e) || used.has(p.g[0])) continue;
    used.add(p.e).add(p.g[0]);
    if (p.join) items.push(toItem([p.e, ...p.g]));
    else asks.push({ a: toItem([p.e]), b: toItem(p.g) });
  }
  for (const e of ez) if (!used.has(e)) items.push(toItem([e]));
  for (const g of groups) if (!used.has(g[0])) items.push(toItem(g));
  const order = (x: Item, y: Item) => x.date.localeCompare(y.date) || byTime(x, y) || x.key.localeCompare(y.key);
  return { items: items.sort(order), asks: asks.sort((x, y) => order(x.a, y.a)) };
}

// Every entry behind what is shown, for comparing the two layouts and for the tests.
export const idsOf = (j: Joined): string[] => [...j.items, ...j.asks.flatMap((q) => [q.a, q.b])].flatMap((i) => i.entries.map((e) => e.id)).sort();
