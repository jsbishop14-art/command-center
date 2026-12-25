import { lookup } from "node:dns/promises";
import fs from "node:fs";
import { isIP } from "node:net";
import { getDb } from "@/lib/db";
import { isInstalled } from "@/lib/installed";
import { liveFeeds } from "@/lib/feeds/mode";
import { nowEastern, todayEastern } from "@/lib/kanban/time";
import { featureOn } from "@/lib/assistant/features";
import { cityLink } from "./sheet";
import { listPermits, PERMITS_SOURCE } from "./store";

// "City says" (CC17 spec section 1): a test of reading a city's public permit page by code, twice a day.
// Only a plain read of a page anybody can open: no sign-in, no form, and no check meant to stop robots is
// ever attempted. A city that asks for one, or turns the read down, is marked "not available" and is not
// asked again. Nothing is written to the tracker.

export type Page = { status: number; type: string; body: string; location: string };
const AGENT = "permit-status-reader/1.0";
const MOST = 2_000_000;

// Tests and build sessions never reach a city: invented pages come from CC_STUB_CITY, a file of address -> page.
async function fetchPage(url: string): Promise<Page> {
  if (!isInstalled() || !liveFeeds()) {
    const file = process.env.CC_STUB_CITY;
    const pages = file && fs.existsSync(file) ? (JSON.parse(fs.readFileSync(file, "utf8")) as Record<string, Partial<Page> & { down?: true }>) : {};
    const p = pages[url];
    if (p?.down) throw new Error("no answer");
    return { status: p?.status ?? 404, type: p?.type ?? "text/html", body: p?.body ?? "", location: p?.location ?? "" };
  }
  const host = new URL(url).hostname;
  // The name must lead to the public internet, never to something on this network.
  const found = await lookup(host, { all: true });
  if (!found.length || found.some((a) => isPrivate(a.address))) throw new Error("not a public address");
  const res = await fetch(url, { redirect: "manual", headers: { "User-Agent": AGENT, Accept: "text/html, text/plain" }, signal: AbortSignal.timeout(20_000) });
  const body = Buffer.from(await res.arrayBuffer()).subarray(0, MOST).toString("utf8");
  return { status: res.status, type: res.headers.get("content-type") ?? "", body, location: res.headers.get("location") ?? "" };
}

export function isPrivate(ip: string): boolean {
  const v4 = /^(?:::ffff:)?(\d+)\.(\d+)\.\d+\.\d+$/i.exec(ip);
  if (v4) {
    const [a, b] = [Number(v4[1]), Number(v4[2])];
    return a === 0 || a === 10 || a === 127 || a >= 224 || (a === 100 && b >= 64 && b < 128) || (a === 169 && b === 254) || (a === 172 && b >= 16 && b < 32) || (a === 192 && b === 168);
  }
  return isIP(ip) !== 6 || /^(::1?$|f[cd]|fe[89ab]|ff)/i.test(ip);
}

// What a site's robots.txt says for every program. A rule for this path means no.
export function robotsAllow(txt: string, path: string): boolean {
  let mine = false;
  let naming = false;
  let best = { length: -1, allow: true };
  for (const raw of txt.split(/\r?\n/)) {
    const m = /^\s*(user-agent|allow|disallow)\s*:\s*([^#]*)/i.exec(raw);
    if (!m) continue;
    const [what, value] = [m[1].toLowerCase(), m[2].trim()];
    if (what === "user-agent") {
      if (!naming) mine = false;
      naming = true;
      mine ||= value === "*";
      continue;
    }
    naming = false;
    if (!mine || !value) continue;
    const re = new RegExp(`^${value.replace(/[.+?^${}()|[\]\\]/g, "\\$&").replace(/\*/g, ".*").replace(/\\\$$/, "$")}`);
    if (re.test(path) && (value.length > best.length || (value.length === best.length && what === "allow"))) best = { length: value.length, allow: what === "allow" };
  }
  return best.allow;
}

const plain = (html: string): string[] =>
  html
    .replace(/<(script|style|noscript|select|option)\b[\s\S]*?<\/\1>/gi, " ")
    .replace(/<!--[\s\S]*?-->/g, " ")
    .replace(/<\/?(td|th|tr|div|p|li|dt|dd|br|h\d|label|span|table|b|strong)\b[^>]*>/gi, "\n")
    .replace(/<[^>]+>/g, " ")
    .replace(/&nbsp;|&#160;/gi, " ")
    .replace(/&amp;/gi, "&")
    .split("\n")
    .map((l) => l.replace(/\s+/g, " ").trim())
    .filter(Boolean);

const ROBOT_CHECK = /captcha|are you (a )?(human|robot)|verify you are human|unusual traffic|access denied|request blocked|cf-challenge|just a moment\.\.\./i;
const SIGN_IN = /<input[^>]+type=["']?password/i;
const LABEL = /^(?:permit|record|application|case|current|project)?\s*status\s*:?$/i;
const INLINE = /^(?:permit|record|application|case|current|project)?\s*status\s*:\s*(.+)$/i;
const looksLikeStatus = (s: string) => /^[A-Za-z][A-Za-z0-9 ,/&()'-]{1,59}$/.test(s) && !/^(date|type|number|address|description|search|all|select|name|owner)\b/i.test(s);

export type CityAnswer = { kind: "read"; status: string } | { kind: "blocked"; why: string } | { kind: "changed" } | { kind: "down" };

export function readCityPage(p: Page): CityAnswer {
  if ([401, 403, 407, 429, 451, 503].includes(p.status) && (p.status !== 503 || ROBOT_CHECK.test(p.body))) return { kind: "blocked", why: "the city's site turned the read down" };
  if (p.status >= 500) return { kind: "down" };
  if (p.status !== 200 || !/html|plain/i.test(p.type)) return { kind: "changed" };
  const lines = plain(p.body);
  // Some pages that show everything also carry a sign-in box, so the status is looked for first.
  for (let i = 0; i < lines.length; i++) {
    const said = INLINE.exec(lines[i])?.[1] ?? (LABEL.test(lines[i]) ? lines[i + 1] ?? "" : "");
    if (looksLikeStatus(said)) return { kind: "read", status: said };
  }
  if (ROBOT_CHECK.test(p.body)) return { kind: "blocked", why: "the city's site checks for robots" };
  if (SIGN_IN.test(p.body)) return { kind: "blocked", why: "the city's site asks for a sign-in" };
  return { kind: "changed" };
}

// Reads one public page, following at most three moves, each held to the same rules.
export async function askCity(link: string): Promise<CityAnswer> {
  let url = cityLink(link);
  try {
    for (let hop = 0; url && hop < 4; hop++) {
      const u = new URL(url);
      const robots = await fetchPage(`${u.origin}/robots.txt`);
      if (robots.status === 200 && /plain/i.test(robots.type) && !robotsAllow(robots.body, u.pathname + u.search)) return { kind: "blocked", why: "the city's site asks programs not to read it" };
      const p = await fetchPage(url);
      if (p.status < 300 || p.status >= 400) return readCityPage(p);
      const next = cityLink(new URL(p.location, url).toString());
      if (/\/(login|signin|sign-in|account)\b/i.test(next)) return { kind: "blocked", why: "the city's site asks for a sign-in" };
      url = next;
    }
  } catch {
    return { kind: "down" };
  }
  return { kind: "changed" };
}

export type CitySite = { host: string; why: string; at: string };
export const blockedCities = (): CitySite[] => getDb().prepare("SELECT host, why, at FROM city_sites ORDER BY host").all() as CitySite[];
export function tryCityAgain(host: string): void {
  getDb().prepare("DELETE FROM city_sites WHERE host = ?").run(host);
  for (const p of listPermits()) if (p.link && new URL(p.link).hostname === host) getDb().prepare("UPDATE permits SET city_note = '', city_slot = '' WHERE key = ?").run(p.key);
}

const SLOTS = ["07:00", "13:00"];
const g = globalThis as unknown as { __ccCityBusy?: boolean };
// Twice a day, one page at a time. The last status read stays on the screen with its own time.
export async function cityTick(now: Date = new Date()): Promise<void> {
  if (!featureOn(PERMITS_SOURCE) || g.__ccCityBusy) return;
  const time = nowEastern(now).slice(11, 16);
  const slot = [...SLOTS].reverse().find((s) => s <= time);
  if (!slot || time >= "20:00") return;
  const at = `${todayEastern(now)}T${slot}`;
  const due = listPermits().filter((p) => p.link && p.citySlot < at);
  if (!due.length) return;
  g.__ccCityBusy = true;
  try {
    const save = getDb().prepare("UPDATE permits SET city_status = COALESCE(@status, city_status), city_note = @note, city_at = CASE WHEN @status IS NULL THEN city_at ELSE @at END, city_slot = @slot WHERE key = @key");
    for (const p of due) {
      const host = new URL(p.link).hostname;
      const shut = blockedCities().some((c) => c.host === host);
      const a: CityAnswer = shut ? { kind: "blocked", why: "" } : await askCity(p.link);
      if (a.kind === "blocked" && !shut) getDb().prepare("INSERT INTO city_sites (host, why, at) VALUES (?, ?, ?) ON CONFLICT(host) DO NOTHING").run(host, a.why, nowEastern(now));
      const note = a.kind === "read" ? "" : a.kind === "blocked" ? "Not available" : a.kind === "changed" ? "No status could be found on the page" : "The city's site did not answer";
      save.run({ key: p.key, status: a.kind === "read" ? a.status : a.kind === "blocked" ? "" : null, note, at: nowEastern(now), slot: at });
    }
  } finally {
    g.__ccCityBusy = false;
  }
}
