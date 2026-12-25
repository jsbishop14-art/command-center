import { createHash } from "node:crypto";
import { getDb } from "@/lib/db";
import { getSetting, setSetting } from "@/lib/kanban/state";
import { nowEastern, todayEastern } from "@/lib/kanban/time";
import { addDays } from "@/lib/ezbinder/dates";
import { featureOn } from "@/lib/assistant/features";
import { clearProblem, raiseProblem } from "@/lib/assistant/problems";
import { getPeople, SettingError } from "@/lib/assistant/settings";
import { ClaudeError } from "@/lib/claude/run";
import type { StartedBy } from "@/lib/claude/usage";
import { ConnectorError } from "@/lib/ezconnector/client";
import { SignInError } from "@/lib/ezconnector/oauth";
import { GoogleError } from "@/lib/mail/api";
import { mailFile, mailMessage, mailReady, mailSince, myMailAddress, type Mail } from "@/lib/mail/read";
import { allowedAddress } from "@/lib/mail/send";
import { Directory, refreshJobs } from "@/lib/texts/people";
import { checked, readByClaude } from "./claude";
import { askLines, expensesAround, sameAs } from "./enter";
import { typeOf } from "./file";
import { showItem, suggest } from "./item";
import { maskAll, maskNumbers, showsNumber } from "./mask";
import { parseReceipt, type Hints, type Read } from "./parse";
import { textPdf } from "./pdf";
import { readFileText, toJpeg } from "./reader";
import { addReceipt, findReceipts, getReceipt, saveFile, updateReceipt, type NewReceipt } from "./store";
import { supplierKey } from "./words";

// Finding receipts (CC16 spec section 1): in Josh's work Gmail since the first of the month the feature was
// first used, and in photos and PDFs dropped on the screen. Code reads them; Claude is asked once, in one
// batch, about those it cannot. Nothing here enters or sends anything.

const SINCE = "receipts_since";
const WORDS = "{receipt invoice order purchase refund \"credit memo\" \"thank you for\" paid has:attachment}";
const MOST_MAILS = 150; // in one look; the rest wait for the next
const MOST_UNCLEAR = 20;

type Found = { ref: string; source: "email" | "drop"; mailId?: string; partId?: string | null; file?: string; fileName: string; text: string; hints: Hints; read: Read; own: boolean };

const readable = (text: string) => text.replace(/\s+/g, "").length >= 12;

// ---- One email ------------------------------------------------------------------------------------------------

async function fromMail(m: Mail, own: Set<string>): Promise<Found[]> {
  const toHimself = m.mine && m.to.length > 0 && m.to.every((a) => own.has(a));
  if (m.mine && !(toHimself && m.files.length)) return [];
  const day = todayEastern(new Date(m.at));
  const hints: Hints = { subject: m.subject, from: toHimself ? undefined : `${m.fromName} <${m.from}>`, day };
  const base = { source: "email" as const, mailId: m.id, hints, own: toHimself };
  const files: Found[] = [];
  for (const f of m.files.slice(0, 10)) {
    const image = /^image\//.test(f.type) || /\.(jpe?g|png|heic)$/i.test(f.name);
    if (!image && !/pdf/i.test(`${f.type} ${f.name}`)) continue;
    if ((image && f.size < 20_000 && !toHimself) || f.size > 25_000_000) continue; // a logo in a signature; far too big
    const data = await mailFile(m.id, f.part);
    const read = data && (await readFileText(data));
    if (!read) continue;
    // A photo he sent himself is a receipt he took. Anybody else's picture has to say so itself.
    if (!readable(read.text) && !toHimself) continue;
    files.push({ ...base, ref: `mail:${m.id}:${f.part}`, partId: f.part, fileName: maskAll(f.name).slice(0, 120), text: read.text, read: parseReceipt(read.text, hints) });
  }
  const body: Found = { ...base, ref: `mail:${m.id}`, partId: null, fileName: "", text: m.body, read: parseReceipt(m.body, hints) };
  const good = files.filter((f) => f.read.verdict !== "not");
  if (toHimself) return good;
  if (!good.length) return body.read.verdict === "not" ? [] : [body];
  // One receipt per file, not one per copy. What the file does not say, the email may.
  const kept = good.filter((f, i) => f.read.cents === null || !good.slice(0, i).some((g) => g.read.cents === f.read.cents && g.read.date === f.read.date));
  if (kept.length > 1) return kept;
  const [one] = kept;
  const r = one.read;
  const b = body.read;
  if (b.verdict === "not" || (b.cents !== null && r.cents !== null && b.cents !== r.cents)) return [one];
  const joined: Read = { ...r, cents: r.cents ?? b.cents, date: r.date ?? b.date, supplier: r.supplier || b.supplier, po: r.po || b.po, cards: r.cards.length ? r.cards : b.cards, items: r.items.length ? r.items : b.items, taxCents: r.taxCents ?? b.taxCents };
  if (r.verdict === "unclear" && b.verdict !== "unclear") joined.verdict = b.verdict;
  return [{ ...one, read: joined, text: `${one.text}\n${m.body}` }];
}

// ---- Claude, once, for what code could not read -----------------------------------------------------------------

// What is left after it: a reading, with blanks where neither could tell. null = not a receipt after all, or
// too little to be worth showing. "later" = Claude cannot be asked now, so the email is looked at again.
async function settle(list: Found[], startedBy: StartedBy, today: string): Promise<(Found | null | "later")[]> {
  const unclear = list.filter((f) => f.read.verdict === "unclear" && readable(f.text)).slice(0, MOST_UNCLEAR);
  let said = new Map<Found, Read>();
  let wait = false;
  if (unclear.length) {
    try {
      const answers = await readByClaude(unclear.map((f) => [f.hints.subject ? `Subject: ${f.hints.subject}` : "", f.text].filter(Boolean).join("\n")), startedBy);
      said = new Map(unclear.map((f, i) => [f, checked(answers[i], `${f.hints.subject ?? ""}\n${f.text}`, f.read, today)]));
    } catch (e) {
      if (!(e instanceof ClaudeError)) throw e;
      wait = e.kind !== "off" && e.kind !== "invalid";
    }
  }
  return list.map((f) => {
    if (f.read.verdict !== "unclear") return f;
    const read = said.get(f) ?? f.read;
    if (read.verdict === "not") return null;
    if (!said.has(f) && f.source === "email" && (wait || (readable(f.text) && !unclear.includes(f)))) return "later";
    if (read.verdict === "unclear" && read.cents === null && !f.own && f.source === "email" && !f.partId) return null;
    return { ...f, read };
  });
}

const onCard = (cards: { last4: string }[], list = getPeople().cardEndings) => cards.length > 0 && cards.every((c) => list.includes(c.last4));

const asReceipt = (f: Found, now: Date): NewReceipt => {
  const r = f.read;
  const business = onCard(r.cards);
  const missing = [r.supplier ? "" : "supplier", r.date ? "" : "date", r.cents ? "" : "total"].filter(Boolean);
  return {
    ref: f.ref, source: f.source, at: nowEastern(now), mailId: f.mailId ?? null, partId: f.partId ?? null, file: f.file ?? null, fileName: f.fileName,
    kind: r.verdict === "refund" || (r.cents ?? 0) < 0 ? "refund" : "receipt", supplier: maskNumbers(r.supplier), supplierKey: supplierKey(r.supplier), date: r.date, cents: r.cents, taxCents: r.taxCents,
    items: r.items.map(maskNumbers), po: maskNumbers(r.po), cards: r.cards, business, state: business ? "open" : "aside",
    note: missing.length ? `Could not read the ${missing.join(" or ")}` : r.verdict === "unclear" ? "Check it against the file: it could not be read for certain" : "",
  };
};

// Suggests job and line, says when it looks already entered, and puts them on Needs you.
async function present(ids: number[], startedBy: StartedBy, now: Date): Promise<void> {
  await askLines(ids, startedBy);
  const dates = ids.map((id) => getReceipt(id)!.date).filter((d): d is string => !!d).sort();
  if (dates.length) {
    const last = dates[dates.length - 1];
    const from = dates[0] < addDays(last, -50) ? addDays(last, -50) : dates[0]; // EZ Binder answers for 62 days at most
    try {
      const expenses = await expensesAround(from, last);
      for (const id of ids) {
        const r = getReceipt(id)!;
        const same = sameAs(r, expenses);
        if (same) updateReceipt(id, { note: [r.note, same].filter(Boolean).join(". ") });
      }
    } catch (e) {
      if (!(e instanceof ConnectorError || e instanceof SignInError)) throw e; // checked again when he files it
    }
  }
  for (const id of ids) showItem(id, now);
}

// Receipts whose cards are on the list now, after he changed it in Settings.
export function recheckCards(now: Date = new Date()): number {
  if (!featureOn("receipts") || !featureOn("needs_you")) return 0;
  const list = getPeople().cardEndings;
  const hits = findReceipts("state = 'aside'").filter((r) => onCard(r.cards, list));
  for (const r of hits) {
    updateReceipt(r.id, { state: "open", business: true });
    suggest(r.id);
    showItem(r.id, now);
  }
  return hits.length;
}

// ---- The step in the sweep, and Look now --------------------------------------------------------------------------

const g = globalThis as unknown as { __ccReceipts?: boolean };

export async function receiptsStep(now: Date, startedBy: StartedBy): Promise<string> {
  if (!featureOn("needs_you")) return "Receipts: turn on the Needs you list first";
  if (!mailReady()) return "Receipts: connect Gmail to look for them";
  if (g.__ccReceipts) return "Receipts: already looking";
  g.__ccReceipts = true;
  try {
    const said = await look(now, startedBy);
    clearProblem("receipts:read");
    return said;
  } catch (e) {
    if (!(e instanceof GoogleError)) throw e;
    raiseProblem({ key: "receipts:read", label: "Receipts", reason: `${e.message} Nothing was lost: the next look reads it again.` });
    return `Receipts: stopped. ${e.message}`;
  } finally {
    g.__ccReceipts = false;
  }
}

async function look(now: Date, startedBy: StartedBy): Promise<string> {
  await refreshJobs(now).catch(() => false); // yesterday's job list still works
  recheckCards(now);
  const today = todayEastern(now);
  const since = Number(getSetting(SINCE) ?? Date.parse(`${today.slice(0, 7)}-01T00:00:00-05:00`));
  const seen = new Set((getDb().prepare("SELECT ref FROM sweep_seen WHERE channel = 'receipt'").all() as { ref: string }[]).map((r) => r.ref));
  const fresh = (await mailSince(since, WORDS)).filter((m) => !seen.has(m.id)).reverse(); // oldest first
  const me = fresh.length ? await myMailAddress() : "";
  const own = new Set([me, allowedAddress("summary")].filter(Boolean));
  const people = new Directory();
  const found: Found[] = [];
  const mails: string[] = [];
  for (const { id } of fresh.slice(0, MOST_MAILS)) {
    const m = await mailMessage(id, me);
    mails.push(id);
    if (m && (m.mine || people.person(`e:${m.from}`).standing !== "hidden")) found.push(...(await fromMail(m, own)));
  }
  const settled = await settle(found, startedBy, today);
  const later = new Set(found.filter((_, i) => settled[i] === "later").map((f) => f.mailId));
  // Saved and marked as read in one step, so a crash can neither lose a receipt nor read it twice.
  const made = getDb().transaction(() => {
    const ids = settled.flatMap((f) => {
      if (!f || f === "later" || later.has(f.mailId)) return [];
      const r = addReceipt(asReceipt(f, now));
      return r ? [r.id] : [];
    });
    const put = getDb().prepare("INSERT INTO sweep_seen (channel, ref, upto, at) VALUES ('receipt', ?, 0, ?) ON CONFLICT DO NOTHING");
    for (const id of mails) if (!later.has(id)) put.run(id, nowEastern(now));
    return ids;
  })();
  const waiting = later.size + Math.max(0, fresh.length - MOST_MAILS);
  if (!waiting) setSetting(SINCE, String(now.getTime() - 86_400_000)); // a day over, for mail that arrives late
  else if (getSetting(SINCE) === null) setSetting(SINCE, String(since));
  getDb().prepare("DELETE FROM sweep_seen WHERE channel = 'receipt' AND at < ?").run(nowEastern(new Date(now.getTime() - 90 * 86_400_000)));
  // Also any that were saved just before the app stopped, so never reached Needs you.
  await present(findReceipts("state = 'open' AND needs_id IS NULL ORDER BY id").map((r) => r.id), startedBy, now);
  const aside = made.filter((id) => getReceipt(id)!.state === "aside").length;
  if (!made.length && !waiting) return "Receipts: nothing new";
  return `Receipts: ${made.length} found${aside ? `, ${aside} not on a business card` : ""}${waiting ? `. ${waiting} email${waiting === 1 ? "" : "s"} wait for the next look` : ""}`;
}

// ---- Dropped files ---------------------------------------------------------------------------------------------------

const MOST_BYTES = 15 * 1024 * 1024;

export async function dropReceipt(name: string, data: Buffer, now: Date = new Date()): Promise<string> {
  if (!featureOn("receipts")) throw new SettingError("Receipts are switched off in Settings.");
  if (!data.length) throw new SettingError("Pick a photo or a PDF first.");
  if (data.length > MOST_BYTES) throw new SettingError("That file is over 15 MB. Take the photo again at a smaller size.");
  const ref = `drop:${createHash("sha256").update(data).digest("hex").slice(0, 32)}`;
  if (findReceipts("ref = ?", ref).length) throw new SettingError("That file is already here. It was not added again.");
  const read = await readFileText(data);
  if (!read) throw new SettingError("That is not a PDF or a photo Command Center can read.");
  const today = todayEastern(now);
  const hints: Hints = { day: today };
  const found: Found = { ref, source: "drop", fileName: maskAll(name).slice(0, 120), text: read.text, hints, own: true, read: parseReceipt(read.text, hints) };
  if (!readable(read.text)) found.read = { ...found.read, verdict: "unclear" };
  if (found.read.verdict === "not") throw new SettingError("That does not look like a receipt: it reads as a quote, a statement, a shipping notice or an unpaid bill. Nothing was added.");
  const [settled] = await settle([found], "button", today);
  if (settled === null) throw new SettingError("That does not look like a receipt. Nothing was added.");
  // A file that shows a whole card or account number is not kept: a copy of its words with it cut is.
  const saved = showsNumber(read.text) ? textPdf(maskNumbers(read.text)) : typeOf(data) === "application/pdf" ? data : await toJpeg(data, 2_200_000);
  if (!saved) throw new SettingError("That photo could not be saved. Try a JPEG or a PDF.");
  const file = saveFile(`${ref.slice(5)}.${typeOf(saved) === "application/pdf" ? "pdf" : "jpg"}`, saved);
  const r = addReceipt({ ...asReceipt(settled === "later" ? found : settled, now), file });
  if (!r) throw new SettingError("That file is already here. It was not added again.");
  await refreshJobs(now).catch(() => false);
  if (r.state === "aside") return r.cards.length ? "Added under Not on a business card: that card is not on your list in Settings." : "Added under Not on a business card: no card ending could be read.";
  await present([r.id], "button", now);
  return "Added. Confirm it below.";
}
