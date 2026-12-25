import { getDb } from "@/lib/db";
import { nowEastern, todayEastern } from "@/lib/kanban/time";
import { addDays } from "@/lib/ezbinder/dates";
import { featureOn } from "@/lib/assistant/features";
import { SettingError } from "@/lib/assistant/settings";
import { ConnectorError, writeTool } from "@/lib/ezconnector/client";
import { inWords, text } from "@/lib/ezconnector/answer";
import { SignInError } from "@/lib/ezconnector/oauth";
import { jobPlace, linkTo } from "@/lib/links";
import { closeOwnItem, getNeedsItem, updateNeedsYou, type NeedsAction } from "@/lib/needs/store";
import { maskNumbers } from "@/lib/receipts/mask";
import { money, toCents } from "@/lib/receipts/words";
import { getItem, isOpen, type SweepItem } from "@/lib/sweep/items";
import type { Role } from "@/lib/users";

// Client payments (CC16 spec section 3). Two separate steps, always: Prepare it asks EZ Binder what it would
// record and records nothing. Only a later press or a later text from Josh records it, with his own words.

export const METHODS = { check: "Check", ach: "ACH", cash: "Cash", zelle: "Zelle", card_outside: "Card, outside EZ Binder" } as const;
export type Method = keyof typeof METHODS;
export const isMethod = (v: unknown): v is Method => typeof v === "string" && Object.hasOwn(METHODS, v);

export type Payment = {
  id: number; itemId: number | null; client: string; projectId: string | null; projectName: string; cents: number | null; method: Method | null; paidOn: string | null;
  state: "found" | "preparing" | "prepared" | "recording" | "recorded" | "skipped"; preparedId: string | null; preparedAt: string | null; readBack: string; said: string; doneAt: string | null;
};
const COLUMNS = "id, item_id AS itemId, client, project_id AS projectId, project_name AS projectName, cents, method, paid_on AS paidOn, state, prepared_id AS preparedId, prepared_at AS preparedAt, read_back AS readBack, said, done_at AS doneAt";
const find = (where: string, ...a: unknown[]) => getDb().prepare(`SELECT ${COLUMNS} FROM payments WHERE ${where}`).all(...a) as Payment[];
export const getPayment = (id: number): Payment | null => find("id = ?", id)[0] ?? null;
export const paymentOf = (itemId: number): Payment | null => find("item_id = ?", itemId)[0] ?? null;

const onlyJosh = (by: string) => {
  if (by !== "josh") throw new SettingError("Only Josh can do that.");
};
const plain = (e: unknown): string => {
  if (e instanceof ConnectorError) return [e.message, e.reason && maskNumbers(e.reason)].filter(Boolean).join(" ");
  if (e instanceof SignInError) return e.message;
  throw e;
};
// Moves it from one state to the next. Only one press can win.
const move = (id: number, from: Payment["state"], to: Payment["state"]): boolean => getDb().prepare("UPDATE payments SET state = ? WHERE id = ? AND state = ?").run(to, id, from).changes === 1;

// What this very process is in the middle of. On globalThis, because the timer and the buttons are separate bundles.
const g = globalThis as unknown as { __ccPayments?: Set<number> };
const busy = (): Set<number> => (g.__ccPayments ??= new Set());

const label = (p: Payment) => `${p.cents === null ? "a payment" : money(p.cents)}${p.method ? ` by ${METHODS[p.method].toLowerCase().replace("ach", "ACH").replace("ez binder", "EZ Binder")}` : ""}`;

const PREPARE: NeedsAction = { kind: "run", label: "Prepare it", run: "payment-prepare", josh: true };
const SKIP: NeedsAction = { kind: "run", label: "Skip it", run: "payment-skip", josh: true };
const MONEY: NeedsAction = { kind: "link", label: "Open in Money", href: "/money#payments" };
// He looks in EZ Binder, then says which.
const whichOne = (p: Payment): NeedsAction[] => [linkTo(jobPlace(p.projectId)), { kind: "run", label: "It was recorded", run: "payment-was", josh: true }, { kind: "run", label: "It was not", run: "payment-not", josh: true }];
export const paymentButtons = (): NeedsAction[] => [PREPARE, SKIP, MONEY];

export function addPayment(i: SweepItem): Payment {
  const d = i.data;
  getDb()
    .prepare("INSERT INTO payments (item_id, client, project_id, project_name, cents, method, paid_on, state) VALUES (?, ?, ?, ?, ?, ?, ?, 'found') ON CONFLICT(item_id) DO NOTHING")
    .run(i.id, d.name, d.projectId ?? null, d.projectId ? (i.job ?? "") : "", d.cents ?? null, d.method ?? null, d.date ?? null);
  return paymentOf(i.id)!;
}

const missing = (p: Payment) => [p.projectId ? "" : "the job", p.cents ? "" : "the amount", p.method ? "" : "how it was paid"].filter(Boolean);
export const stillNeeds = (p: Payment): string => (missing(p).length ? `Fill in ${missing(p).join(" and ")} on the Money screen first` : "");

function live(id: number, states: Payment["state"][]): { p: Payment; needsId: number } {
  const p = getPayment(id);
  const item = p?.itemId ? getItem(p.itemId) : null;
  if (!p || !item || !isOpen(item) || !states.includes(p.state)) throw new SettingError("That payment is already handled.");
  return { p, needsId: item.needsId! };
}

// What the message did not say, filled in by him.
export function fillIn(id: number, f: { projectId: string; amount: string; method: string; paidOn: string }, by: string, now: Date = new Date()): string {
  onlyJosh(by);
  const { needsId } = live(id, ["found"]);
  const job = getDb().prepare("SELECT name FROM texts_jobs WHERE project_id = ?").get(f.projectId) as { name: string } | undefined;
  if (!job) throw new SettingError("Pick the job.");
  const cents = toCents(f.amount);
  if (!cents || cents < 0) throw new SettingError("Enter the amount as dollars and cents.");
  if (!isMethod(f.method)) throw new SettingError("Pick how it was paid.");
  if (f.paidOn && (!/^20\d{2}-\d{2}-\d{2}$/.test(f.paidOn) || f.paidOn > addDays(todayEastern(now), 1))) throw new SettingError("Pick a date that has come.");
  getDb().prepare("UPDATE payments SET project_id = ?, project_name = ?, cents = ?, method = ?, paid_on = ? WHERE id = ?").run(f.projectId, job.name, cents, f.method, f.paidOn || null, id);
  updateNeedsYou(needsId, { job: job.name, detail: `${label(getPayment(id)!)}. Press Prepare it to see what EZ Binder will record` });
  return "Saved. Press Prepare it next.";
}

// Step one. EZ Binder says what it would record; nothing is recorded.
export async function preparePayment(id: number, by: string, now: Date = new Date()): Promise<string> {
  onlyJosh(by);
  if (!featureOn("payments")) throw new SettingError("Payments are switched off in Settings.");
  const { p, needsId } = live(id, ["found", "prepared"]);
  if (missing(p).length) throw new SettingError(`${stillNeeds(p)}.`);
  if (!move(id, p.state, "preparing")) throw new SettingError("It is being prepared.");
  busy().add(id);
  try {
    return await prepare(id, p, needsId, now);
  } finally {
    busy().delete(id);
  }
}
async function prepare(id: number, p: Payment, needsId: number, now: Date): Promise<string> {
  const approval = { kind: "item", itemId: needsId, by: "josh" } as const;
  const back = (why: string): never => {
    getDb().prepare("UPDATE payments SET state = 'found', prepared_id = NULL, prepared_at = NULL WHERE id = ?").run(id);
    updateNeedsYou(needsId, { detail: `Not prepared, and nothing was recorded. ${why}`, draft: null, actions: paymentButtons() });
    throw new SettingError(`Not prepared. ${why}`);
  };
  let answer: unknown;
  try {
    // Prepared once before and turned down: that one is let go first.
    if (p.preparedId) await writeTool("discard_prepared_payment", { prepared_payment_id: p.preparedId }, approval).catch(() => null);
    answer = await writeTool<unknown>("prepare_payment", { project_id: p.projectId, amount: p.cents! / 100, method: p.method, ...(p.paidOn ? { payment_date: p.paidOn } : {}) }, approval);
  } catch (e) {
    return back(plain(e));
  }
  const preparedId = text(answer, "prepared_payment_id", "prepared_payment.id", "prepared.id", "id");
  if (!preparedId) return back("EZ Binder's answer had no payment in it.");
  const readBack = inWords(answer).map(maskNumbers).join(". ").slice(0, 1000);
  getDb().prepare("UPDATE payments SET state = 'prepared', prepared_id = ?, prepared_at = ?, read_back = ? WHERE id = ?").run(preparedId, now.toISOString(), readBack, id);
  updateNeedsYou(needsId, {
    title: `Record this payment? ${p.client}, ${label(p)}`,
    detail: `EZ Binder read back: ${readBack || "nothing"}. Nothing is recorded until you say so here or by number`,
    draft: `Yes, record ${label(p)} from ${p.client} for ${p.projectName}.`,
    actions: [{ kind: "run", label: "Record it", run: "payment-record", josh: true }, SKIP, MONEY],
  });
  return "Prepared. Read what EZ Binder says, then press Record it.";
}

// Step two, never in the same step as the first: his words have to come after it was prepared.
export async function recordPayment(id: number, words: string, by: string, saidAt: Date, now: Date = new Date()): Promise<string> {
  onlyJosh(by);
  if (!featureOn("payments")) throw new SettingError("Payments are switched off in Settings.");
  const { p, needsId } = live(id, ["found", "preparing", "prepared"]);
  if (p.state !== "prepared") throw new SettingError("Press Prepare it in Command Center first, and read what EZ Binder says.");
  if (saidAt.getTime() <= new Date(p.preparedAt!).getTime()) throw new SettingError("That was said before it was prepared. Say it again now that you have seen it.");
  const said = maskNumbers(words).replace(/\s+/g, " ").trim().slice(0, 500);
  if (!said) throw new SettingError("Your own words are needed to record a payment.");
  if (!move(id, "prepared", "recording")) throw new SettingError("It is being recorded.");
  getDb().prepare("UPDATE payments SET said = ? WHERE id = ?").run(said, id);
  busy().add(id);
  try {
    await writeTool("approve_prepared_payment", { prepared_payment_id: p.preparedId!, person_said: said }, { kind: "item", itemId: needsId, by: "josh" });
  } catch (e) {
    const why = plain(e);
    if (e instanceof ConnectorError && e.refused) {
      move(id, "recording", "prepared");
      updateNeedsYou(needsId, { detail: `Not recorded. ${why}`, actions: [{ kind: "run", label: "Record it", run: "payment-record", josh: true }, { ...PREPARE, label: "Prepare it again" }, SKIP, MONEY] });
      throw new SettingError(`Not recorded. ${why}`);
    }
    updateNeedsYou(needsId, {
      detail: `${why} It is not certain whether it was recorded. Look at the job's payments in EZ Binder, then say which`,
      draft: null,
      actions: whichOne(p),
    });
    throw new SettingError(`Not certain. ${why} Look in EZ Binder.`);
  } finally {
    busy().delete(id);
  }
  return finish(id, needsId, now);
}
function finish(id: number, needsId: number, now: Date): string {
  getDb().prepare("UPDATE payments SET state = 'recorded', done_at = ? WHERE id = ?").run(nowEastern(now), id);
  const p = getPayment(id)!;
  updateNeedsYou(needsId, { title: `Payment recorded: ${p.client}, ${label(p)}`, detail: "" });
  closeOwnItem(needsId, "finished", "josh", nowEastern(now));
  return `Recorded in EZ Binder: ${label(p)} for ${p.projectName}.`;
}

// After an answer that never came: he looked.
export function wasRecorded(id: number, yes: boolean, by: string, now: Date = new Date()): string {
  onlyJosh(by);
  const { p, needsId } = live(id, ["recording"]);
  if (yes) return finish(id, needsId, now);
  move(id, "recording", "found");
  getDb().prepare("UPDATE payments SET prepared_id = NULL, prepared_at = NULL, said = '' WHERE id = ?").run(id);
  updateNeedsYou(needsId, { title: `${p.client} paid ${label(p)}`, detail: "Press Prepare it to start again", actions: paymentButtons() });
  return "It can be prepared again.";
}

export async function skipPayment(id: number, by: string, now: Date = new Date()): Promise<string> {
  onlyJosh(by);
  const { p, needsId } = live(id, ["found", "prepared"]);
  if (p.state === "prepared") {
    if (!move(id, "prepared", "preparing")) throw new SettingError("It is being handled.");
    busy().add(id);
    try {
      await writeTool("discard_prepared_payment", { prepared_payment_id: p.preparedId! }, { kind: "item", itemId: needsId, by: "josh" });
    } catch (e) {
      const why = plain(e);
      // Turned down: EZ Binder no longer has it. Anything else: it may still be there, so it stays here too.
      if (!(e instanceof ConnectorError && e.refused)) {
        move(id, "preparing", "prepared");
        throw new SettingError(`Not discarded yet. ${why}`);
      }
    } finally {
      busy().delete(id);
    }
    move(id, "preparing", "skipped");
  } else move(id, "found", "skipped");
  getDb().prepare("UPDATE payments SET done_at = ? WHERE id = ?").run(nowEastern(now), id);
  updateNeedsYou(needsId, { title: `Payment not recorded: ${p.client}, ${label(p)}`, detail: "" });
  closeOwnItem(needsId, "skipped", "josh", nowEastern(now));
  return "Skipped. Nothing was recorded.";
}

// On the timer: a crash between two steps, told from one still under way by what this process is doing. Preparing records nothing, so it can simply be done again; a payment that was
// being recorded is his to look up.
export function settleStuck(): void {
  for (const p of find("state IN ('preparing', 'recording')")) {
    const item = p.itemId ? getItem(p.itemId) : null;
    if (!item || !isOpen(item) || busy().has(p.id)) continue;
    const asks = getNeedsItem(item.needsId!)!.actions.some((a) => a.kind === "run" && a.run === "payment-was");
    if (p.state === "recording" && asks) continue; // he was asked already
    if (p.state === "preparing") getDb().prepare("UPDATE payments SET state = 'found', prepared_id = NULL, prepared_at = NULL WHERE id = ?").run(p.id);
    updateNeedsYou(item.needsId!, p.state === "preparing"
      ? { detail: "Command Center stopped while preparing it. Nothing was recorded", draft: null, actions: paymentButtons() }
      : { detail: "Command Center stopped while recording it. Look at the job's payments in EZ Binder, then say which", draft: null, actions: whichOne(p) });
  }
}

// What the Money screen lists. One that is only found was made from Josh's messages, so it is his alone until
// it has been prepared.
export function listPayments(viewer: Role): (Payment & { label: string; needs: string; open: boolean })[] {
  return find("1 ORDER BY id DESC LIMIT 200")
    .map((p) => {
      const item = p.itemId ? getItem(p.itemId) : null;
      const open = !!item?.needsId && getNeedsItem(item.needsId)?.status === "open";
      return { ...p, label: label(p), needs: open && p.state === "found" ? stillNeeds(p) : "", open };
    })
    .filter((p) => (p.state === "found" ? viewer === "josh" && p.open : p.state !== "skipped"))
    .slice(0, 50);
}
