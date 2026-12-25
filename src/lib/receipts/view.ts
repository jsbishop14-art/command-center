import { featureOn } from "@/lib/assistant/features";
import type { Line } from "@/lib/ezconnector/answer";
import { go, jobPlace } from "@/lib/links";
import type { Role } from "@/lib/users";
import { openJobs, receiptName } from "./item";
import { findReceipts, type LineChoice, type Receipt } from "./store";
import { money } from "./words";

// What the Receipts screen shows. Both logins see it; only Josh gets buttons (CC16 spec check 9).

export type ReceiptCard = {
  id: number;
  name: string;
  supplier: string;
  date: string;
  total: string;
  tax: string;
  items: string[];
  po: string;
  cards: string[];
  source: Receipt["source"];
  fileName: string;
  see: { href: string; label: string; outside: boolean } | null;
  fix: { href: string; label: string } | null; // where he has to look or change something himself
  state: Receipt["state"];
  filedAs: Receipt["filedAs"];
  note: string;
  project: { id: string; name: string } | null;
  likely: { id: string; name: string }[];
  lines: LineChoice[];
  allLines: Line[];
  lineName: string;
  filedAt: string | null;
};

function card(r: Receipt, lines: Map<string, Line[]>, viewer: Role): ReceiptCard {
  return {
    id: r.id, name: receiptName(r), supplier: r.supplier, date: r.date ?? "", total: r.cents === null ? "" : (r.cents / 100).toFixed(2), tax: r.taxCents === null ? "" : money(r.taxCents),
    items: r.items, po: r.po, cards: r.cards.map((c) => `ending ${c.last4}${c.cents === null ? "" : ` for ${money(c.cents)}`}`), source: r.source, fileName: r.fileName,
    // His mailbox opens for him only; a dropped file is kept here and opens for both.
    see: r.file ? { href: `/api/receipts/${r.id}`, label: "See the file", outside: false } : r.mailId && viewer === "josh" ? { href: `https://mail.google.com/mail/u/0/#all/${encodeURIComponent(r.mailId)}`, label: "Open the email", outside: true } : null,
    fix: r.state === "check" || (r.state === "entering" && r.filedAs === "job") ? { href: go(jobPlace(r.projectId)), label: "Open in EZ Binder" } : r.state === "entering" && viewer === "josh" ? { href: go({ to: "sent" }), label: "Open Gmail's Sent folder" } : null,
    state: r.state, filedAs: r.filedAs, note: r.note,
    project: r.projectId ? { id: r.projectId, name: r.projectName } : null,
    likely: r.likely, lines: r.lines, allLines: (r.projectId && lines.get(r.projectId)) || [], lineName: r.lineName, filedAt: r.filedAt,
  };
}

// How often the first suggestion was the line he kept, by month. Only where there was a choice of lines.
export function firstSuggestions(): { month: string; right: number; of: number }[] {
  const by = new Map<string, { right: number; of: number }>();
  for (const r of findReceipts("state IN ('entered', 'check') AND first_line IS NOT NULL AND line_id IS NOT NULL")) {
    const m = by.get(r.filedAt!.slice(0, 7)) ?? { right: 0, of: 0 };
    by.set(r.filedAt!.slice(0, 7), { right: m.right + (r.firstLine === r.lineId ? 1 : 0), of: m.of + 1 });
  }
  return [...by].map(([month, v]) => ({ month, ...v })).sort((a, b) => b.month.localeCompare(a.month));
}

export function receiptsPage(viewer: Role) {
  const jobs = openJobs();
  const lines = new Map(jobs.map((j) => [j.id, j.lines]));
  const cards = (where: string) => findReceipts(where).map((r) => card(r, lines, viewer));
  return {
    on: featureOn("receipts"),
    jobs: jobs.map(({ id, name }) => ({ id, name })),
    open: cards("state = 'open' ORDER BY date, id"),
    unsure: cards("state = 'entering' ORDER BY id"),
    check: cards("state = 'check' AND EXISTS (SELECT 1 FROM needs_you n WHERE n.id = receipts.needs_id AND n.status = 'open') ORDER BY id"),
    aside: cards("state = 'aside' ORDER BY date DESC, id DESC LIMIT 200"),
    done: cards("state IN ('entered', 'check', 'sent', 'personal') OR (state = 'back' AND source != 'statement') ORDER BY filed_at DESC LIMIT 60"),
    suggestions: firstSuggestions(),
  };
}
export type ReceiptsView = ReturnType<typeof receiptsPage>;
export const openReceiptCount = (): number => findReceipts("state IN ('open', 'entering')").length;
