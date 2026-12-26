import { getSetting, setSetting } from "@/lib/kanban/state";
import { SettingError } from "@/lib/assistant/settings";
import { toDate } from "@/lib/receipts/words";
import { GoogleError } from "@/lib/feeds/google-why";
import { googleCall, googleReady } from "@/lib/mail/api";
import type { Target } from "@/lib/feeds/google";

// THE ONLY FILE THAT READS A GOOGLE SHEET (CC17 spec section 1). It reads one tab of one sheet, the main
// permit tracker Josh chose in Settings, and refuses any other. The per-job checklists hold portal
// passwords, so they are never opened. The tab's headings are read first, and after that only the columns
// named below: any other column stays unread. Reading only: nothing is ever written.

export const PERMIT_SHEET: Target = { kind: "permits" };
const API = "https://sheets.googleapis.com/v4/spreadsheets";
const KEY = "permit_sheet";

export type SheetChoice = { id: string; tab: string };
export function sheetChoice(): SheetChoice | null {
  const [id, tab] = (getSetting(KEY) ?? "").split("\n");
  return id && tab ? { id, tab } : null;
}

const ID = /^[A-Za-z0-9_-]{20,100}$/;
export function setSheet(link: string, tab: string): SheetChoice | null {
  const raw = link.trim();
  if (!raw && !tab.trim()) {
    setSetting(KEY, "");
    return null;
  }
  const id = /^https:\/\/docs\.google\.com\/spreadsheets\/(?:u\/\d+\/)?d\/([A-Za-z0-9_-]+)/.exec(raw)?.[1] ?? raw;
  if (!ID.test(id)) throw new SettingError("Paste the link of the permit tracker from the browser.");
  const name = tab.trim();
  if (!name || name.length > 100 || /[\r\n]/.test(name)) throw new SettingError("Enter the name of the tab, as it is written at the bottom of the sheet.");
  setSetting(KEY, `${id}\n${name}`);
  return { id, tab: name };
}

export class NotTheTracker extends GoogleError {}

// Every read goes through here. The sheet and tab asked for must be the ones in Settings.
export async function readTracker(ask: SheetChoice, ranges: string[], how: "FORMATTED_VALUE" | "FORMULA" = "FORMATTED_VALUE"): Promise<string[][][]> {
  const chosen = sheetChoice();
  if (!chosen || ask.id !== chosen.id || ask.tab !== chosen.tab) throw new NotTheTracker("Only the permit tracker chosen in Settings may be read.");
  if (!ranges.every((r) => /^[A-Z]{0,3}\d{0,5}:[A-Z]{0,3}\d{0,5}$/.test(r))) throw new NotTheTracker("Only cells of the chosen tab may be read.");
  const q = new URLSearchParams({ valueRenderOption: how, majorDimension: "ROWS" });
  for (const r of ranges) q.append("ranges", `'${chosen.tab.replace(/'/g, "''")}'!${r}`);
  const a = await googleCall<{ valueRanges?: { values?: unknown[][] }[] }>(PERMIT_SHEET, `${API}/${chosen.id}/values:batchGet?${q}`);
  return ranges.map((_, i) => (a.valueRanges?.[i]?.values ?? []).map((row) => row.map((c) => String(c ?? "").trim())));
}

// ---- The columns --------------------------------------------------------------------------------------------

export type Column = "client" | "address" | "number" | "stage" | "hold" | "waitingOn" | "nextAction" | "due" | "expires" | "link";
// The first pattern that fits a heading decides, and one naming a password or a login never fits at all.
const HEADINGS: [Column, RegExp][] = [
  ["expires", /expir/i],
  ["waitingOn", /waiting|ball in|pending with/i],
  ["nextAction", /next (action|step)|to do next/i],
  ["due", /\bdue\b|deadline|follow.?up/i],
  ["hold", /\bholds?\b/i],
  ["link", /\b(link|url|web ?page|web ?site|city page)\b/i],
  ["number", /permit.*(#|no\b|num|id)|^permits?$|application.*(#|no\b|num)|record (#|no\b|num)/i],
  ["stage", /stage|status/i],
  ["address", /address|property|site|location/i],
  ["client", /client|customer|owner|job|project|name/i],
];
const NEVER = /pass ?word|passcode|\bpin\b|log ?in|user ?name|credential|\bpwd?\b/i;

export function columnsIn(heading: string[]): Partial<Record<Column, number>> {
  const out: Partial<Record<Column, number>> = {};
  for (const [column, re] of HEADINGS) {
    const i = heading.findIndex((h, n) => h && !NEVER.test(h) && re.test(h) && !Object.values(out).includes(n) && (column !== "number" || !/portal/i.test(h)));
    if (i >= 0) out[column] = i;
  }
  return out;
}
const letter = (n: number): string => (n >= 26 ? letter(Math.floor(n / 26) - 1) : "") + String.fromCharCode(65 + (n % 26));

export type TrackerRow = Record<Exclude<Column, "due" | "expires">, string> & { due: string | null; expires: string | null };
const LAST_ROW = 2000;

// Every row of the tracker with a client or an address and something said about it.
export async function trackerRows(): Promise<TrackerRow[]> {
  const chosen = sheetChoice();
  if (!chosen) throw new GoogleError("No permit tracker is chosen in Settings.");
  const [top] = await readTracker(chosen, ["A1:AZ10"]);
  const at = top.findIndex((r) => {
    const c = columnsIn(r);
    return (c.client !== undefined || c.address !== undefined) && c.number !== undefined && (c.stage !== undefined || c.nextAction !== undefined);
  });
  if (at < 0) throw new NotTheTracker("That tab does not look like the permit tracker: it needs headings for the client or address, the permit number, and the stage or next action.");
  const columns = Object.entries(columnsIn(top[at])) as [Column, number][];
  const cells = (n: number) => `${letter(n)}${at + 2}:${letter(n)}${LAST_ROW}`;
  const shown = await readTracker(chosen, columns.map(([, n]) => cells(n)));
  // The link may sit behind the permit number, as =HYPERLINK("address","number").
  const linked = columns.filter(([c]) => c === "link" || c === "number");
  const formulas = await readTracker(chosen, linked.map(([, n]) => cells(n)), "FORMULA");
  const rows: TrackerRow[] = [];
  for (let i = 0; i < Math.max(0, ...shown.map((c) => c.length)); i++) {
    const v = Object.fromEntries(columns.map(([c], n) => [c, (shown[n][i]?.[0] ?? "").slice(0, 300)])) as Partial<Record<Column, string>>;
    if (!(v.client || v.address) || !(v.number || v.stage || v.nextAction)) continue;
    const link = linked.map((_, n) => cityLink(/https:\/\/[^\s"')]+/.exec(formulas[n][i]?.[0] ?? "")?.[0] ?? "")).find(Boolean) ?? "";
    rows.push({
      client: v.client ?? "", address: v.address ?? "", number: v.number ?? "", stage: v.stage ?? "", hold: v.hold ?? "", waitingOn: v.waitingOn ?? "", nextAction: v.nextAction ?? "", link,
      due: toDate(v.due ?? ""), expires: toDate(v.expires ?? ""),
    });
  }
  return rows;
}

// A public web address on an ordinary site: https, a name with a dot, no sign-in in it, not a number, not
// this network, and not a Google file (which could be a checklist).
export function cityLink(raw: string): string {
  let u: URL;
  try {
    u = new URL(raw);
  } catch {
    return "";
  }
  const host = u.hostname.toLowerCase();
  const name = /^([a-z0-9-]+\.)+[a-z]{2,}$/.test(host) && !/(^|\.)(local|localhost|internal|lan|home|arpa|test|invalid)$/.test(host);
  if (u.protocol !== "https:" || u.username || u.password || u.port || !name || /(^|\.)(google|googleapis|goo)\.[a-z.]+$/.test(host)) return "";
  return u.toString();
}

export const trackerReady = (): boolean => googleReady(PERMIT_SHEET) && sheetChoice() !== null;
