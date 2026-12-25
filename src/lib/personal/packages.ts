import { getDb } from "@/lib/db";
import { featureOn, switchOn } from "@/lib/assistant/features";
import { clearProblem, raiseProblem } from "@/lib/assistant/problems";
import { SettingError } from "@/lib/assistant/settings";
import { dayLabel } from "@/lib/day/settings";
import { addDays, daysFrom } from "@/lib/ezbinder/dates";
import { getSetting, setSetting } from "@/lib/kanban/state";
import { nowEastern, todayEastern } from "@/lib/kanban/time";
import { linkTo } from "@/lib/links";
import { GoogleError, googleReady } from "@/lib/mail/api";
import { INTAKE_MAIL, mailMessage, mailSince, myMailAddress, WORK_MAIL, type Mail } from "@/lib/mail/read";
import { addNeedsYou, openFrom, settleNeedsYou } from "@/lib/needs/store";
import { Directory } from "@/lib/texts/people";
import { whenLabel } from "@/lib/when";
import { readShipping, type Shipping, type Status } from "./shipping";
import { trackingPage } from "./tracking";

// Packages on their way (CC18 spec section 1), from shipping emails in the connected Gmail accounts. Code only.
// What an email said is kept as a few fields, never its words. The newest email about a package decides its
// status, and the screen says when that email came.

export const PACKAGE = "package";
export type Box = "gmail" | "intake";
export const BOXES = [["gmail", WORK_MAIL], ["intake", INTAKE_MAIL]] as const;

export type Package = {
  id: number; store: string; order: string; carrier: string; tracking: string; box: Box; thread: string; status: Status;
  expected: string | null; asOf: string; deliveredOn: string | null; lateSaid: string | null; hiddenAt: string | null;
};
type Row = { id: number; store: string; order_no: string; carrier: string; tracking: string; box: Box; thread: string; status: Status; expected: string | null; as_of: string; delivered_on: string | null; late_said: string | null; hidden_at: string | null };
const toPackage = (r: Row): Package => ({ id: r.id, store: r.store, order: r.order_no, carrier: r.carrier, tracking: r.tracking, box: r.box, thread: r.thread, status: r.status, expected: r.expected, asOf: r.as_of, deliveredOn: r.delivered_on, lateSaid: r.late_said, hiddenAt: r.hidden_at });
const all = (): Package[] => (getDb().prepare("SELECT * FROM packages ORDER BY id").all() as Row[]).map(toPackage);

export const STATUS_LABEL: Record<Status, string> = { shipped: "On its way", out: "Out for delivery", late: "Delayed", delivered: "Delivered", cancelled: "Cancelled" };
const STAYS = 3; // days after delivery
const SILENT = 45; // days without any email: the store never said it came

const ended = (p: Package) => p.status === "delivered" || p.status === "cancelled";
function onList(p: Package, today: string): boolean {
  if (p.hiddenAt) return false;
  const since = daysFrom(p.deliveredOn ?? p.asOf.slice(0, 10), today);
  return ended(p) ? since < STAYS : since <= SILENT;
}
// Soonest first; what has come is at the end.
export const listPackages = (now: Date = new Date()): Package[] =>
  all()
    .filter((p) => onList(p, todayEastern(now)))
    .sort((a, b) => Number(ended(a)) - Number(ended(b)) || (a.expected ?? "9999").localeCompare(b.expected ?? "9999") || a.id - b.id);

export const canTrack = (p: Package): boolean => !!trackingPage(p.carrier, p.tracking);
export const isLate = (p: Package, today: string): boolean => !ended(p) && !!p.expected && today >= addDays(p.expected, 2);

export function hidePackage(id: number, now: Date = new Date()): void {
  const r = getDb().prepare("UPDATE packages SET hidden_at = ? WHERE id = ? AND hidden_at IS NULL").run(nowEastern(now), id);
  if (!r.changes) throw new SettingError("That package is no longer on the list.");
  settleLate(now);
}

const plain = (s: string) => s.toLowerCase().replace(/[^a-z0-9]/g, "");
// The package an email is about: by tracking number, then by order at the same store, then by its thread.
function match(s: Shipping, box: Box, thread: string): Package | undefined {
  const list = all().reverse(); // newest first
  const byNumber = s.tracking && list.find((p) => p.tracking === s.tracking);
  if (byNumber) return byNumber;
  const free = list.filter((p) => !p.tracking || !s.tracking); // two different numbers are two packages
  const best = (hits: Package[]) => hits.find((p) => !ended(p)) ?? hits[0];
  return best(free.filter((p) => s.order && p.order === s.order && (s.byCarrier || plain(p.store) === plain(s.store)))) ?? best(free.filter((p) => p.box === box && p.thread === thread && (!p.order || !s.order || p.order === s.order)));
}

export function savePackage(s: Shipping, m: { box: Box; thread: string; at: number }): void {
  const at = nowEastern(new Date(m.at));
  const old = match(s, m.box, m.thread);
  if (!old) {
    if (s.status === "cancelled") return; // cancelled before it ever shipped
    getDb()
      .prepare("INSERT INTO packages (store, order_no, carrier, tracking, box, thread, status, expected, as_of, delivered_on) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?)")
      .run(s.store, s.order, s.carrier, s.tracking, m.box, m.thread, s.status, s.expected, at, s.status === "delivered" ? at.slice(0, 10) : null);
    return;
  }
  const newer = m.at >= new Date(old.asOf).getTime();
  const status = newer ? s.status : old.status;
  getDb()
    .prepare("UPDATE packages SET store = ?, order_no = ?, carrier = ?, tracking = ?, box = ?, thread = ?, status = ?, expected = ?, as_of = ?, delivered_on = ? WHERE id = ?")
    .run(
      / package$/.test(old.store) && !s.byCarrier ? s.store : old.store, old.order || s.order, old.carrier || s.carrier, old.tracking || s.tracking,
      newer ? m.box : old.box, newer ? m.thread : old.thread, status,
      (newer ? s.expected ?? old.expected : old.expected ?? s.expected), newer ? at : old.asOf,
      status === "delivered" ? (old.deliveredOn ?? at.slice(0, 10)) : null, old.id,
    );
}

// ---- Reading the mailboxes -----------------------------------------------------------------------------------------

const WORDS = '{shipped shipment "on its way" "on the way" "out for delivery" delivered "in transit" tracking arriving "delivery date" delayed}';
const EVERY = 15 * 60_000;
const FIRST_LOOK = 14 * 86_400_000;
const MOST = 100; // in one look; the rest wait for the next
const g = globalThis as unknown as { __ccPackages?: { last: number; busy: boolean } };
const state = () => (g.__ccPackages ??= { last: 0, busy: false });
export const resetPackagesForTest = (): void => void (g.__ccPackages = undefined);

export const lastLook = (): string | null => getSetting("packages_read");

export async function packagesTick(now: Date = new Date()): Promise<void> {
  const s = state();
  if (!featureOn("packages") || s.busy) return;
  if (now.getTime() - s.last >= EVERY || now.getTime() < s.last) {
    s.busy = true;
    s.last = now.getTime();
    try {
      for (const [box, target] of BOXES) if (googleReady(target)) await readBox(box, now);
      clearProblem("packages:read");
      setSetting("packages_read", nowEastern(now));
    } catch (e) {
      if (!(e instanceof GoogleError)) throw e;
      raiseProblem({ key: "packages:read", label: "Packages", reason: `${e.message} Nothing was lost: the next look reads it again.` });
    } finally {
      s.busy = false;
    }
  }
  settleLate(now);
}

// Emails not looked at yet for packages or trips, oldest first. Ids only.
export async function freshMail(what: "package" | "trip", box: Box, since: number, words: string): Promise<{ id: string; threadId: string }[]> {
  const seen = getDb().prepare("SELECT 1 FROM personal_mail WHERE what = ? AND box = ? AND id = ?");
  const target = box === "gmail" ? WORK_MAIL : INTAKE_MAIL;
  return (await mailSince(since, words, target)).filter((m) => !seen.get(what, box, m.id)).reverse();
}
export const seenMail = (what: "package" | "trip", box: Box, id: string, now: Date): void =>
  void getDb().prepare("INSERT INTO personal_mail (what, box, id, at) VALUES (?, ?, ?, ?) ON CONFLICT DO NOTHING").run(what, box, id, nowEastern(now));

async function readBox(box: Box, now: Date): Promise<void> {
  const target = box === "gmail" ? WORK_MAIL : INTAKE_MAIL;
  const key = `packages_since_${box}`;
  const since = Number(getSetting(key) ?? now.getTime() - FIRST_LOOK);
  const fresh = await freshMail("package", box, since, WORDS);
  const me = fresh.length ? await myMailAddress(target) : "";
  const people = new Directory();
  for (const { id, threadId } of fresh.slice(0, MOST)) {
    const m: Mail | null = await mailMessage(id, me, target);
    const s = m && !m.mine && people.person(`e:${m.from}`).standing !== "hidden" ? readShipping(m, todayEastern(new Date(m.at))) : null;
    getDb().transaction(() => {
      if (m && s) savePackage(s, { box, thread: threadId, at: m.at });
      seenMail("package", box, id, now);
    })();
  }
  // Already late on the first look: they are on the list, but a pile of old news is not made into items.
  if (getSetting(key) === null) for (const p of listPackages(now)) if (isLate(p, todayEastern(now))) getDb().prepare("UPDATE packages SET late_said = expected WHERE id = ?").run(p.id);
  if (fresh.length <= MOST) setSetting(key, String(now.getTime() - 86_400_000)); // a day over, for mail that arrives late
  else if (getSetting(key) === null) setSetting(key, String(since));
  getDb().prepare("DELETE FROM personal_mail WHERE at < ?").run(nowEastern(new Date(now.getTime() - 200 * 86_400_000)));
}

// ---- Late --------------------------------------------------------------------------------------------------------------

// Two days past the day it was expected: one item, once for that day. It closes by itself when the package
// comes or gets a new day.
function settleLate(now: Date): void {
  const today = todayEastern(now);
  const late = new Map(listPackages(now).filter((p) => isLate(p, today)).map((p): [string, Package] => [`${p.id}:${p.expected}`, p]));
  for (const i of openFrom(PACKAGE)) if (!late.has(i.sourceRef)) settleNeedsYou(PACKAGE, i.sourceRef, nowEastern(now));
  if (!switchOn("needs_you")) return;
  for (const [ref, p] of late) {
    if (p.lateSaid === p.expected) continue;
    addNeedsYou({
      source: PACKAGE, sourceLabel: "Packages", ref, title: `Late: ${p.store}, expected ${dayLabel(p.expected!)}`,
      detail: `${STATUS_LABEL[p.status]} as of the email of ${whenLabel(p.asOf)}.${p.order ? ` Order ${p.order}.` : ""}`,
      actions: [...(canTrack(p) ? [linkTo({ to: "package", id: p.id })] : []), { kind: "link", label: "Open packages", href: "/packages" }], at: nowEastern(now),
    });
    getDb().prepare("UPDATE packages SET late_said = expected WHERE id = ?").run(p.id);
  }
}
