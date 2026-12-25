import type { Line } from "@/lib/ezconnector/answer";
import type { LineChoice, Receipt } from "./store";
import { findReceipts } from "./store";
import { alike, wordsOf } from "./words";

// Which line item a receipt belongs to, by code (CC16 spec section 1): first from what Josh chose before,
// then from words the receipt and the line share. The list is only a suggestion; he always confirms.

const PLAIN = new Set("the and for with item items misc general other work labor material materials allowance new each pack box case inch white black".split(" "));
const words = (list: string[]) => [...new Set(list.flatMap(wordsOf).filter((w) => w.length >= 3 && /[a-z]/.test(w) && !PLAIN.has(w)))];
const shared = (a: string[], b: string[]) => a.filter((w) => b.some((x) => x === w || (w.length >= 5 && (alike(w, x) > 0 || `${w}s` === x || `${x}s` === w)) || `${w}s` === x || `${x}s` === w));

const day = (d: string | null) => (d ? new Date(`${d}T12:00:00Z`).toLocaleDateString("en-US", { month: "short", day: "numeric", timeZone: "UTC" }) : "");

export type Ranked = { lines: LineChoice[]; clear: boolean };

export function rankLines(r: Pick<Receipt, "id" | "supplier" | "supplierKey" | "items" | "projectId">, lines: Line[]): Ranked {
  if (lines.length === 0) return { lines: [], clear: true };
  if (lines.length === 1) return { lines: [{ id: lines[0].id, name: lines[0].name, why: "The only line on this job" }], clear: true };
  const past = findReceipts("state IN ('entered', 'check') AND line_id IS NOT NULL AND id != ? ORDER BY filed_at DESC LIMIT 1000", r.id);
  const items = words(r.items);
  const scored = lines.map((l, order) => {
    let score = 0;
    const why: string[] = [];
    // The same line on this job, or the line of the same name on another job.
    const here = past.filter((p) => p.lineId === l.id);
    const there = past.filter((p) => p.projectId !== r.projectId && p.lineName.trim().toLowerCase() === l.name.trim().toLowerCase());
    const both = [...here, ...there];
    const sameItems = both.map((p) => ({ p, n: shared(items, words(p.items)) })).sort((a, b) => b.n.length - a.n.length)[0];
    if (sameItems?.n.length) {
      score += 5 + Math.min(3, sameItems.n.length);
      why.push(`You put ${sameItems.n.slice(0, 2).join(" and ")} here${sameItems.p.filedAt ? ` on ${day(sameItems.p.filedAt.slice(0, 10))}` : ""}`);
    }
    const seller = (list: Receipt[]) => (r.supplierKey ? list.filter((p) => p.supplierKey === r.supplierKey).length : 0);
    const [sellerHere, sellerThere] = [seller(here), seller(there)];
    if (sellerHere + sellerThere) {
      score += Math.min(3, sellerHere) * 1.5 + Math.min(3, sellerThere);
      const n = sellerHere + sellerThere;
      why.push(`You chose it for ${r.supplier} ${n === 1 ? "once" : `${n} times`} before`);
    }
    const lineWords = words([l.name, l.code]);
    const said = shared(lineWords, items);
    if (said.length) {
      score += 2 + said.length;
      why.push(`The receipt says ${said.slice(0, 2).join(" and ")}`);
    } else if (shared(lineWords, words([r.supplier])).length) {
      score += 1.5;
      why.push(`Matches the supplier's name`);
    }
    return { id: l.id, name: l.name, why: why[0] ?? "No earlier choice to go by", score, order };
  });
  scored.sort((a, b) => b.score - a.score || a.order - b.order);
  const [a, b] = scored;
  return { lines: scored.slice(0, 3).map(({ id, name, why }) => ({ id, name, why })), clear: a.score >= 3 && a.score >= b.score * 1.4 };
}
