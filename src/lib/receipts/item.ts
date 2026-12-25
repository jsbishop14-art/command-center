import { getDb } from "@/lib/db";
import { nowEastern } from "@/lib/kanban/time";
import { jobPlace, linkTo } from "@/lib/links";
import { addNeedsYou, closeOwnItem, getNeedsItem, updateNeedsYou, type NeedsAction } from "@/lib/needs/store";
import type { Line } from "@/lib/ezconnector/answer";
import { findReceipts, getReceipt, updateReceipt, type Receipt } from "./store";
import { rankLines } from "./lines";
import { clearJob, money, rankJobs, type JobText } from "./words";

// The Needs you item of a receipt, and which job it looks like (CC16 spec section 1). Every button that
// files something is Josh's only, and the item cannot be closed any other way while it is not filed.

export const RECEIPT_SOURCE = "receipt";

export type OpenJob = JobText & { lines: Line[] };
export const openJobs = (): OpenJob[] =>
  (getDb().prepare("SELECT project_id AS id, name, number, client_name AS client, address, lines FROM texts_jobs ORDER BY name").all() as (JobText & { lines: string })[]).map((j) => ({ ...j, lines: JSON.parse(j.lines) as Line[] }));

const dayName = (d: string) => new Date(`${d}T12:00:00Z`).toLocaleDateString("en-US", { month: "short", day: "numeric", year: "numeric", timeZone: "UTC" });
export const receiptName = (r: Pick<Receipt, "supplier" | "cents" | "date" | "fileName">): string =>
  [r.supplier || r.fileName || "Supplier not read", r.cents === null ? "total not read" : r.cents < 0 ? `refund of ${money(-r.cents)}` : money(r.cents), r.date ? dayName(r.date) : "date not read"].join(", ");

// Likely jobs, best first: what the PO looks like, then where he put this supplier before, then the jobs
// he used last.
function likelyJobs(r: Receipt, jobs: OpenJob[]): { id: string; name: string }[] {
  const past = findReceipts("filed_as = 'job' AND state IN ('entered', 'check') ORDER BY filed_at DESC LIMIT 200");
  const ids = [
    ...rankJobs(r.po, jobs).filter((j) => j.score >= 0.3).map((j) => j.id),
    ...past.filter((p) => r.supplierKey && p.supplierKey === r.supplierKey).map((p) => p.projectId),
    ...past.map((p) => p.projectId),
  ];
  return [...new Set(ids)].flatMap((id) => jobs.find((j) => j.id === id) ?? []).slice(0, 3).map(({ id, name }) => ({ id, name }));
}

// The job and the lines code suggests. Returns the lines to ask Claude about, when code has no clear first
// choice and Claude has not been asked before.
export function suggest(id: number, jobs: OpenJob[] = openJobs()): Line[] | null {
  const r = getReceipt(id)!;
  const job = r.projectId ? jobs.find((j) => j.id === r.projectId) : clearJob(rankJobs(r.po, jobs));
  const found = jobs.find((j) => j.id === job?.id);
  if (!found) {
    updateReceipt(id, { likely: likelyJobs(r, jobs), projectId: null, projectName: "", lines: [], lineCount: 0 });
    return null;
  }
  const ranked = rankLines({ ...r, projectId: found.id }, found.lines);
  updateReceipt(id, { likely: likelyJobs(r, jobs), projectId: found.id, projectName: found.name, lines: ranked.lines, lineCount: found.lines.length });
  return ranked.clear || r.askedLine ? null : found.lines;
}

const page = (r: Receipt) => `/receipts?r=${r.id}#r${r.id}`;

function buttons(r: Receipt): NeedsAction[] {
  if (r.state === "check") return [linkTo(jobPlace(r.projectId)), { kind: "link", label: "Open", href: page(r) }];
  if (r.state === "entering") return [linkTo(r.filedAs === "overhead" ? { to: "sent" } : jobPlace(r.projectId)), { kind: "link", label: "Open", href: page(r) }];
  const others: NeedsAction[] =
    r.source === "statement"
      ? [{ kind: "run", label: "Send back to the audit", run: "receipt-back", josh: true }]
      : [{ kind: "run", label: "Overhead", run: "receipt-overhead", josh: true }, { kind: "run", label: "Personal", run: "receipt-personal", josh: true }];
  if (r.projectId) return [{ kind: "link", label: "Confirm the line", href: page(r), josh: true }, ...others];
  return [
    ...r.likely.map((j): NeedsAction => ({ kind: "run", label: `Job: ${j.name}`, run: `receipt-job:${j.id}`, josh: true })),
    { kind: "link", label: r.likely.length ? "Another job" : "Job", href: page(r), josh: true },
    ...others,
  ];
}

function detail(r: Receipt): string {
  const po = r.po ? `PO: ${r.po}` : "No PO";
  const first = r.lines[0];
  return [
    r.note,
    r.state !== "open" ? "" : r.projectId ? `${po}. Looks like ${r.projectName}${first ? `, line "${first.name}" (${first.why})` : r.lineCount ? "" : ", which has no lines in EZ Binder"}` : `${po}. Job, Overhead or Personal?`,
    r.cards.length ? `Card ${r.cards.map((c) => `ending ${c.last4}`).join(" and ")}` : "",
  ]
    .filter(Boolean)
    .join(". ");
}

// Puts the item in step with the receipt: adds it, changes it, or closes it once the receipt is filed.
export function showItem(id: number, now: Date = new Date(), by = "app"): void {
  const r = getReceipt(id)!;
  const live = r.state === "open" || r.state === "entering" || r.state === "check";
  const has = r.needsId === null ? null : getNeedsItem(r.needsId);
  if (!live) {
    if (has?.status === "open") updateNeedsYou(has.id, { title: `Receipt: ${receiptName(r)}` }); // the history says what it was
    if (has?.status === "open") closeOwnItem(has.id, r.state === "back" || r.state === "aside" ? "skipped" : "finished", by, nowEastern(now));
    return;
  }
  const says = {
    title: r.state === "check" ? `Check in EZ Binder: ${receiptName(r)}` : r.state === "entering" ? `Not certain: ${receiptName(r)}` : `Receipt: ${receiptName(r)}`,
    detail: detail(r),
    job: r.projectName || null,
    actions: buttons(r),
    locked: r.state !== "check", // once it is in EZ Binder, he may close the reminder himself
  };
  if (has?.status === "open") return updateNeedsYou(has.id, says);
  const { item } = addNeedsYou({ source: RECEIPT_SOURCE, sourceLabel: "Receipt", ref: String(r.id), at: nowEastern(now), ...says });
  updateReceipt(r.id, { needsId: item.id });
}
