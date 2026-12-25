import { getDb } from "../../src/lib/db";
import { setSwitch } from "../../src/lib/assistant/features";
import { setPeople } from "../../src/lib/assistant/settings";
import { checkTools } from "../../src/lib/ezconnector/client";
import { books, saveBooks, type Books } from "../../src/lib/ezconnector/stub";
import { setAllowedAddress } from "../../src/lib/mail/send";
import { stubMail } from "../../src/lib/mail/stub";
import { findReceipts, type Receipt } from "../../src/lib/receipts/store";
import { receiptsStep } from "../../src/lib/receipts/find";
import { ago, kit, mail, MIN, now, setUp } from "./sweep-kit";
import fs from "node:fs";
import path from "node:path";

// What the CC16 tests share. Every name, job, card and amount is invented.

export const ACCOUNTING = "receipts@accounting.example";
export const CARD = "1111";
export const CARD2 = "2222";
export const PERSONAL_CARD = "9999";
const line = (id: string, name: string, cost_code = "") => ({ id, name, cost_code, kind: "line" });
export const JOBS: NonNullable<Books["projects"]> = [
  { id: "job-oak", name: "Sample Oak Kitchen", project_number: "S-101", status: "active", client: "Sample Alder", address: "14 Sample Oak St", line_items: [line("oak-tile", "Tile"), line("oak-paint", "Painting"), line("oak-plumb", "Plumbing fixtures"), line("oak-elec", "Electrical")] },
  { id: "job-harbor-n", name: "Harbor Test North", project_number: "S-102", status: "active", client: "Sample Birch", address: "200 Example Harbor Rd", line_items: [line("hn-frame", "Framing"), line("hn-roof", "Roofing")] },
  { id: "job-harbor-s", name: "Harbor Test South", project_number: "S-103", status: "active", client: "Sample Birch", address: "210 Example Harbor Rd", line_items: [line("hs-frame", "Framing"), line("hs-tile", "Tile")] },
  { id: "job-pine", name: "Pinewood Sample", project_number: "S-104", status: "active", client: "Sample Cedar", address: "77 Placeholder Ln", line_items: [line("pine-all", "Everything")] },
];

export async function setUpReceipts(over: Partial<Books> = {}): Promise<void> {
  delete process.env.CC_STUB_EZB;
  await setUp();
  setAllowedAddress("receipt", ACCOUNTING);
  setPeople({ cardEndings: [CARD, CARD2], workContacts: [], groupChats: [], leaveOut: [] });
  Object.assign(books(), { projects: structuredClone(JOBS), lineField: true }, over);
  saveBooks(books());
  await checkTools();
  for (const f of ["receipts"]) setSwitch(f, true);
}

export type Paper = { supplier?: string; date?: string; total?: string; po?: string; items?: string[]; tail?: string[]; card?: string };
export const paper = (p: Paper = {}): string =>
  [
    p.supplier ?? "Sample Tile Supply",
    `Date: ${p.date ?? "12/01/2026"}`,
    ...(p.po ? [`PO: ${p.po}`] : []),
    ...(p.items ?? ["PORCELAIN TILE 12X24    84.00"]),
    `TOTAL   $${p.total ?? "84.00"}`,
    ...(p.tail ?? [`VISA ending in ${p.card ?? CARD}`]),
    "Thank you for your purchase",
  ].join("\n");
let order = 0; // each a second after the one before, so they are read in the order written
export const receiptMail = (p: Paper = {}, subject = "Your receipt") => mail({ from: `${p.supplier ?? "Sample Tile Supply"} <no-reply@store.example>`, subject, body: paper(p), at: ago(30 * MIN) + 1000 * ++order });

export const look = () => receiptsStep(now(), "sweep");
export const all = () => findReceipts("1 ORDER BY id");
export const last = (): Receipt => findReceipts("1 ORDER BY id DESC LIMIT 1")[0];
export const calls = (name: string) => books().log.filter((c) => c.name === name);
export const emails = () => stubMail().sent;
export const claudeCalls = () => fs.readdirSync(kit.dir).filter((f) => f.startsWith("prompt-")).length;
export const setRaw = (raw: unknown) => fs.writeFileSync(path.join(kit.dir, "answers.json"), JSON.stringify({ raw }));
export const dump = (): string =>
  (getDb().prepare("SELECT name FROM sqlite_master WHERE type = 'table' AND name NOT LIKE 'sqlite_%'").all() as { name: string }[]).map((t) => JSON.stringify(getDb().prepare(`SELECT * FROM "${t.name}"`).all())).join("\n");
