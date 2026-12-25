import { maskNumbers } from "./mask";
import { toCents, toDate } from "./words";

// Reads a receipt's words by code (CC16 spec section 1). No Claude, no database. Everything it returns has
// card and account numbers cut to four digits. What it cannot read is `unclear`, and goes to Claude once.

export type Tender = { last4: string; cents: number | null };
export type Read = {
  verdict: "receipt" | "refund" | "not" | "unclear";
  supplier: string;
  date: string | null;
  cents: number | null; // a refund is negative
  taxCents: number | null;
  items: string[];
  po: string;
  cards: Tender[];
};
export type Hints = { subject?: string; from?: string; day: string }; // day: when it arrived, YYYY-MM-DD

const AMOUNT = /(?:^|[\s:$(])(\(?-?\s?\$?\s?-?(?:\d{1,3}(?:,\d{3})+|\d+)\.\d{2}\)?-?)(?=\s*(?:[a-z]{1,3}|usd)?\s*$)/i;
const amountAtEnd = (line: string): number | null => {
  const m = AMOUNT.exec(line);
  return m ? toCents(m[1]) : null;
};

const QUOTE = /\b(quote|quotation|estimate|proposal|bid|pro[- ]?forma)\b/i;
const STATEMENT = /\b(account statement|billing statement|monthly statement|statement (date|period|balance|of account|is ready)|your .{0,30}\bstatement\b|minimum payment|previous balance)\b/i;
const SHIPPING = /\b(has|have|was|were) shipped\b|\bshipped\b.{0,20}$|\bout for delivery\b|\b(has been|was) delivered\b|\bon (its|the) way\b|\btracking (number|no|#)|\bshipping (confirmation|notice|update)\b|\bpacking slip\b/i;
const RECEIPT = /\be?-?receipt\b|\border (confirmation|summary|total|#|number)|\bthank(s| you) for (your |shopping)|\b(sales?|cash) (slip|ticket)\b|\bamount paid\b|\btotal paid\b|\bpaid\b|\bpurchase\b|\bchange due\b|\bsubtotal\b/i;
const PAID = /\b(paid|payment (received|method|type)|tender(ed)?|change due|approved|auth(orization)? ?(code|#|no)|charged to|cash)\b|\bbalance( due)?\s*:?\s*\$?0?\.00\b/i;
const REFUND = /\b(refund (total|amount|issued|receipt|to|of|confirmation)|total refund|refunded|your refund|credit memo|return receipt|merchandise return|refund)\b/i;
const POLICY = /\b(return|refund) polic|\b(returns?|refunds?) (within|accepted|are|must|by|may|for \d)|\bno refunds?\b|\beligible for\b/i;

const BRAND = /\b(visa|master ?card|m\/?c|amex|american express|discover|debit|credit|card)\b/i;
const ENDS: RegExp[] = [/[x*•…]{2,}[\s-]*(\d{4})\b/i, /\bend(?:ing|s)(?: in| with)?:?\s*[x*•.…]*\s*(\d{4})\b/i, /\b(?:visa|master ?card|amex|american express|discover|debit card|credit card|debit|card)\b[ :#-]{0,3}(\d{4})(?![\d.,/-])/i];

function tenders(raw: string[]): Tender[] {
  const out: Tender[] = [];
  raw.forEach((line, i) => {
    // A till that printed the whole number: only its end is taken. Looked for first, so its beginning is never
    // mistaken for the last four.
    const whole = BRAND.test(line) || BRAND.test(raw[i - 1] ?? "") ? /(?<!\d)(?:\d[ -]?){9,15}(\d{4})(?!\d)/.exec(line)?.[1] : undefined;
    const last4 = whole ?? ENDS.map((re) => re.exec(line)?.[1]).find(Boolean);
    if (!last4) return;
    const cents = amountAtEnd(line);
    const had = out.find((t) => t.last4 === last4);
    if (had) had.cents ??= cents === null ? null : Math.abs(cents);
    else out.push({ last4, cents: cents === null ? null : Math.abs(cents) });
  });
  return out.slice(0, 6);
}

const PO = /\b(?:customer\s+|cust\.?\s+)?(?:p\.?\s?o\.?(?!\s*box)\b|purchase order|job(?=\s*(?:name|number|no\b|#|:)))(?:\s*\/\s*job)?(?:\s*(?:name|number|num\b|no\b\.?|#|id))*\s*[:#-]*\s*(.*)$/i;
const NEXT_LABEL = /\s{2,}\S|\b(terms|date|invoice|order|total|ship(ped)?|sales(person| rep)?|cashier|register|account|acct|customer|store|tax)\b\s*[:#]/i;
function poOf(lines: string[]): string {
  for (let i = 0; i < lines.length; i++) {
    const m = PO.exec(lines[i]);
    if (!m) continue;
    let v = m[1].trim();
    if (!v && lines[i + 1] && !/[:$]|\.\d{2}\b/.test(lines[i + 1])) v = lines[i + 1].trim();
    const cut = v.search(NEXT_LABEL);
    v = (cut > 0 ? v.slice(0, cut) : v).replace(/^[\s:#-]+|[\s:#-]+$/g, "").slice(0, 60);
    if (v && !/^(n\/?a|none|null|0+|x+)$/i.test(v)) return v;
  }
  return "";
}

const NOT_TOTAL = /\bsub-? ?total|\btotal (savings|saved|discount|items?|qty|quantity|tax|units|number|pieces|points|rewards)|\b(tax|items?|savings) total|\byou saved\b/i;
const TOTALS = [/\b(grand total|order total|invoice total|refund total|total refund(ed)?|refund amount|total paid|amount paid|total charged|total amount|total due)\b/i, /\btotal\b/i, /\b(balance paid|you paid|charged|amount)\b/i];
function totalOf(lines: string[]): number | null {
  for (const re of TOTALS) {
    let found: number | null = null;
    lines.forEach((l, i) => {
      if (!re.test(l) || NOT_TOTAL.test(l)) return;
      // The amount may be on the next line, when the file has it in its own column.
      const v = amountAtEnd(l) ?? (/^\s*-?\(?\$?\s?[\d,]+\.\d{2}\)?-?\s*$/.test(lines[i + 1] ?? "") ? amountAtEnd(lines[i + 1]) : null);
      if (v !== null) found = v;
    });
    if (found !== null) return found;
  }
  return null;
}

const NOT_ITEM = /\btotal|\btax\b|\bbalance\b|\bchange\b|\bcash\b|\btender|\bpaid\b|\bpayment|\bdiscount|\bsaving|\bsaved\b|\bshipping\b|\bdelivery\b|\bauth|\bamount\b|\brefund (to|total|amount)\b|\d{1,2}\/\d{1,2}\/\d{2}/i;
function itemsOf(lines: string[]): string[] {
  const out: string[] = [];
  for (const l of lines) {
    if (amountAtEnd(l) === null || NOT_ITEM.test(l) || ENDS.some((re) => re.test(l))) continue;
    const words = l.replace(AMOUNT, " ").replace(/[^A-Za-z\s'/-]/g, " ").replace(/\b[a-z]{1,2}\b/gi, " ").replace(/\s+/g, " ").trim();
    if (/[a-z]{3}/i.test(words)) out.push(words.slice(0, 60));
  }
  return [...new Set(out)].slice(0, 15);
}

const NOT_NAME = /\b(receipt|invoice|order|date|welcome|thank|customer|store #?\d|tel|phone|www|http|subtotal|total|cashier|register|page|sale|refund|return|p\.?o\.?)\b|@|^\W*$|^\d+\s+\w+.*\b(st|street|rd|road|ave|avenue|blvd|hwy|dr|drive|ln|lane|way|ct)\b/i;
const FREE = /@(gmail|yahoo|outlook|hotmail|icloud|aol|me|live|msn|comcast)\./i;
function supplierOf(lines: string[], from: string | undefined): string {
  if (from) {
    // "Sample Supply Receipts <no-reply@sample.example>": the name in front, or the address's own name.
    const name = from.replace(/<[^>]*>/, "").replace(/["']/g, "").replace(/\b(e?-?receipts?|orders?|billing|invoices?|no-?reply|do not reply|customer (care|service)|notifications?|support|sales)\b/gi, "").replace(/\s+/g, " ").replace(/^[\s,.-]+|[\s,.-]+$/g, "");
    if (!FREE.test(from)) {
      if (/[a-z]{2}/i.test(name) && !name.includes("@")) return name.slice(0, 80);
      const host = /@(?:[^>\s]*\.)?([a-z0-9-]{3,})\.[a-z.]{2,6}>?\s*$/i.exec(from)?.[1];
      if (host) return host;
    }
  }
  const line = lines.slice(0, 8).find((l) => /[a-z]{3}/i.test(l) && !NOT_NAME.test(l) && amountAtEnd(l) === null && !toDate(l));
  return (line ?? "").replace(/\s{2,}.*$/, "").replace(/\s+#?\d+$/, "").trim().slice(0, 80);
}

function dateOf(lines: string[], day: string): string | null {
  const dated = lines.map((l) => ({ label: /\bdate\b/i.test(l) && !/\b(due|ship|deliver|return|expir)/i.test(l), other: /\b(due|expir|deliver|return by|valid)/i.test(l), d: toDate(l) })).filter((x) => x.d && x.d <= day && !x.other);
  return (dated.find((x) => x.label) ?? dated[0])?.d ?? null;
}

export function parseReceipt(raw: string, h: Hints): Read {
  const rawLines = raw.replace(/\r\n?/g, "\n").replace(/[\u00a0\t]+/g, "  ").split("\n").map((l) => l.trim()).filter(Boolean);
  const lines = rawLines.map(maskNumbers);
  const subject = h.subject ?? "";
  const head = [subject, ...lines.slice(0, 6)].join("\n");
  const body = lines.join("\n");
  const cards = tenders(rawLines);
  const total = totalOf(lines);
  const paid = cards.length > 0 || PAID.test(body);

  const refund = (total !== null && total < 0) || REFUND.test(subject) || lines.some((l) => REFUND.test(l) && !POLICY.test(l));
  const read: Read = {
    verdict: "unclear",
    supplier: supplierOf(lines, h.from),
    date: dateOf(lines, h.day) ?? (h.from ? h.day : null),
    cents: total === null ? null : refund ? -Math.abs(total) : total,
    taxCents: lines.filter((l) => /\b(sales )?tax\b/i.test(l) && !/\btotal\b.*\btax|tax(able| id| exempt)/i.test(l)).map(amountAtEnd).find((v) => v !== null) ?? null,
    items: itemsOf(lines),
    po: poOf(lines),
    cards,
  };
  const not = (): Read => ({ ...read, verdict: "not" });
  if (STATEMENT.test(head) && !/\breceipt\b/i.test(head)) return not();
  if (QUOTE.test(head) && !paid) return not();
  if (SHIPPING.test(head) && !/\breceipt\b/i.test(head) && !cards.length) return not();
  if (!RECEIPT.test(`${subject}\n${body}`) && !refund && !cards.length) return not();
  // A bill that nobody has paid yet is not a receipt.
  if (/\binvoice\b/i.test(head) && !paid) return not();
  if (total === null || total === 0 || !read.date || !read.supplier) return read;
  // The parts have to add up when the receipt shows them. If they do not, a number was misread.
  const sub = lines.filter((l) => /\bsub-? ?total\b/i.test(l)).map(amountAtEnd).find((v) => v !== null);
  const extra = lines.some((l) => /\b(shipping|delivery|discount|tip|fee|deposit|coupon|saving)/i.test(l));
  if (sub != null && read.taxCents !== null && !extra && Math.abs(Math.abs(sub) + Math.abs(read.taxCents) - Math.abs(total)) > 1) return read;
  return { ...read, verdict: refund ? "refund" : "receipt" };
}
