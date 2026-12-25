import { getDb } from "@/lib/db";
import { getSetting, setSetting } from "@/lib/kanban/state";
import { nowEastern, todayEastern } from "@/lib/kanban/time";
import { featureOn } from "@/lib/assistant/features";
import { getPeople } from "@/lib/assistant/settings";
import { listContacts, listDealRows } from "@/lib/deals/store";
import type { Contact } from "@/lib/deals/types";
import { listJobs } from "@/lib/ezbinder/store";
import { readTool } from "@/lib/ezconnector/client";
import { ezLink } from "@/lib/links";
import { addressOf, linesIn, records, str, type Loose } from "@/lib/ezconnector/answer";
import { connectorStatus } from "@/lib/ezconnector/state";
import { getMark } from "@/lib/phone/store";
import { address, handleKey, showKey, usDigits } from "./keys";
import { getMarks, type Mark } from "./store";

// Who a number belongs to, and whether Josh's texts with them may be read (CC14 spec section 1, "Who
// is read"). The order matters: the leave-out list always wins, then what Josh marked, then the
// people he works with, then a spam mark from Phone lookup. Anybody else is unknown.

export type Standing = "work" | "unknown" | "hidden";
export type Job = { name: string; active: boolean };
export type Person = {
  key: string;
  standing: Standing;
  name: string; // a name, or the number written out
  role: string; // Client, Lead, Sub, Contact, Marked work, or empty
  jobs: Job[];
  inEzBinder: boolean | null; // null = not asked yet
  emails: string[];
};

type EzbPerson = { key: string; found: number; name: string; company: string; kind: string; contact_id: string | null; checked_at: string };
type EzbJob = { project_id: string; name: string; client_id: string | null; client_name: string; client_keys: string };

const same = (a: string, b: string) => a.trim().toLowerCase() === b.trim().toLowerCase();

// Everything needed to place people, read once per pass.
export class Directory {
  private marks = getMarks();
  private lists = getPeople();
  private byKey = new Map<string, Contact>();
  private ezb = new Map<string, EzbPerson>();
  private jobs: EzbJob[];
  private activeJobIds: Set<string>;
  private dealJobs = new Map<number, string>();
  private leftOut: Set<string>;
  private listedWork: Set<string>;
  private spam: Set<string>;

  constructor() {
    const contacts = listContacts();
    for (const c of contacts) {
      for (const k of [handleKey(c.phone), ...c.emails.map(handleKey)]) if (k && !this.byKey.has(k)) this.byKey.set(k, c);
    }
    for (const p of getDb().prepare("SELECT * FROM texts_people").all() as EzbPerson[]) this.ezb.set(p.key, p);
    this.jobs = getDb().prepare("SELECT project_id, name, client_id, client_name, client_keys FROM texts_jobs").all() as EzbJob[];
    this.activeJobIds = new Set(listJobs().map((j) => j.jobId));
    for (const d of listDealRows()) if (d.jobId) this.dealJobs.set(d.id, d.jobId);
    this.leftOut = this.resolve(this.lists.leaveOut);
    this.listedWork = this.resolve(this.lists.workContacts);
    this.spam = new Set((getDb().prepare("SELECT key FROM sweep_spam WHERE state != 'wrong'").all() as { key: string }[]).map((r) => r.key));
  }

  // A line in Settings may be a number, an email or a name. A name covers every number known for it.
  private resolve(lines: string[]): Set<string> {
    const out = new Set<string>();
    for (const line of lines) for (const k of this.keysFor(line)) out.add(k);
    return out;
  }
  private keysFor(line: string): string[] {
    const direct = handleKey(line);
    if (direct) return [direct];
    const keys = [...this.byKey].filter(([, c]) => same(c.name, line) || (c.company && same(c.company, line))).map(([k]) => k);
    for (const p of this.ezb.values()) if (p.found && (same(p.name, line) || (p.company && same(p.company, line)))) keys.push(p.key);
    return keys;
  }

  // Lines in Settings that match nobody, so Josh knows they do nothing.
  unmatched(): string[] {
    return [...this.lists.leaveOut, ...this.lists.workContacts].filter((l) => this.keysFor(l).length === 0);
  }

  isLeftOut(key: string): boolean {
    return this.leftOut.has(key);
  }
  leftOutKeys(): string[] {
    return [...this.leftOut];
  }

  // Groups are read only when he picks them, with the button or by name in Settings.
  groupPicked(key: string, title: string): boolean {
    return this.marks.get(key) === "group" || (!!title && this.lists.groupChats.some((g) => same(g, title)));
  }

  person(key: string): Person {
    const contact = this.byKey.get(key);
    const ez = this.ezb.get(key);
    const mark: Mark | undefined = this.marks.get(key);
    const ezFound = ez?.found === 1 ? ez : null;
    const jobs = this.jobsOf(key, contact, ezFound);
    const known = !!contact || !!ezFound || jobs.length > 0 || this.listedWork.has(key);
    let standing: Standing;
    if (this.leftOut.has(key) || mark === "personal" || mark === "spam") standing = "hidden";
    else if (mark === "work" || known) standing = "work";
    else {
      const ten = usDigits(key);
      // Only somebody unknown can be hidden as likely spam (CC15 spec section 4).
      standing = this.spam.has(key) || (ten && getMark(ten)?.label === "spam") ? "hidden" : "unknown";
    }
    const client = jobs.length > 0 && !ezFound && !contact ? this.clientJobs(key, null)[0]?.client_name : "";
    const role = ezFound
      ? { client: "Client", lead: "Lead", sub: "Sub" }[ezFound.kind] ?? "EZ Binder"
      : client
        ? "Client"
        : contact
          ? "Contact"
          : standing === "work"
            ? "Marked work"
            : "";
    return {
      key,
      standing,
      name: ezFound?.name || ezFound?.company || contact?.name || client || showKey(key),
      role,
      jobs,
      inEzBinder: ezFound || client ? true : ez ? false : null,
      emails: [...new Set([...(contact?.emails ?? []), ...(key.startsWith("e:") ? [key.slice(2)] : [])])],
    };
  }

  private clientJobs(key: string, ez: EzbPerson | null): EzbJob[] {
    return this.jobs.filter(
      (j) =>
        (JSON.parse(j.client_keys) as string[]).includes(key) ||
        (!!ez?.contact_id && j.client_id === ez.contact_id) ||
        (ez?.kind === "client" && !!j.client_name && (same(j.client_name, ez.name) || same(j.client_name, ez.company))),
    );
  }

  // Jobs this person is the client of. texts_jobs holds open jobs only, so each is active.
  private jobsOf(key: string, contact: Contact | undefined, ez: EzbPerson | null): Job[] {
    const jobs: Job[] = this.clientJobs(key, ez).map((j) => ({ name: j.name, active: true }));
    for (const d of contact?.deals ?? []) {
      const jobId = this.dealJobs.get(d.id);
      if (!jobs.some((j) => same(j.name, d.name))) jobs.push({ name: d.name, active: !!jobId && this.activeJobIds.has(jobId) });
    }
    return jobs;
  }
}

// ---- Asking EZ Binder --------------------------------------------------------------------------------
// One person at a time by number or email, because the connector has no "list everyone". People he left
// out or marked personal or spam are never asked about.

const FOUND_FOR_DAYS = 7;
const NOT_FOUND_FOR_DAYS = 1;
const ASK_AT_ONCE = 10;

// Every number and email written anywhere on the record, as keys.
function keysOn(r: unknown): string[] {
  if (!r || typeof r !== "object") return [];
  return Object.entries(r as Loose).flatMap(([k, v]) => (/(phone|mobile|cell|tel|email)/i.test(k) && typeof v === "string" ? [handleKey(v)] : [])).filter((k): k is string => !!k);
}
const nameOf = (r: Loose) => str(r.name) || str(r.full_name) || str(r.display_name) || [str(r.first_name), str(r.last_name)].filter(Boolean).join(" ");

export const canAskEzBinder = () => featureOn("ez_connector") && connectorStatus().state === "connected";

export async function askEzBinder(keys: string[], now: Date = new Date()): Promise<number> {
  if (!canAskEzBinder()) return 0;
  const saved = new Map((getDb().prepare("SELECT key, found, checked_at FROM texts_people").all() as Pick<EzbPerson, "key" | "found" | "checked_at">[]).map((p) => [p.key, p]));
  const due = keys.filter((k) => {
    const p = saved.get(k);
    return !p || now.getTime() - new Date(p.checked_at).getTime() > (p.found ? FOUND_FOR_DAYS : NOT_FOUND_FOR_DAYS) * 86_400_000;
  });
  for (const key of due.slice(0, ASK_AT_ONCE)) savePerson(key, await lookUp(key), now);
  return Math.min(due.length, ASK_AT_ONCE);
}

type Found = { name: string; company: string; kind: string; contactId: string | null };
async function lookUp(key: string): Promise<Found | null> {
  const ten = usDigits(key);
  // EZ Binder may keep the number as typed, so try the bare digits, then the usual way of writing it.
  const queries = ten ? [ten, `${ten.slice(0, 3)}-${ten.slice(3, 6)}-${ten.slice(6)}`] : [address(key)];
  for (const tool of ["search_contacts", "search_subcontractors"] as const) {
    for (const query of queries) {
      const hit = records(await readTool<unknown>(tool, { query })).find((r) => keysOn(r).includes(key)); // the same number, not just a likeness
      if (!hit) continue;
      const type = str(hit.contact_type) || str(hit.type);
      return {
        name: nameOf(hit),
        company: str(hit.company_name) || str(hit.company),
        kind: tool === "search_subcontractors" ? "sub" : /lead/i.test(type) ? "lead" : "client",
        contactId: str(hit.id) || null,
      };
    }
  }
  return null;
}

export function savePerson(key: string, p: Found | null, now: Date = new Date()): void {
  getDb()
    .prepare(
      `INSERT INTO texts_people (key, found, name, company, kind, contact_id, checked_at) VALUES (@key, @found, @name, @company, @kind, @id, @at)
       ON CONFLICT(key) DO UPDATE SET found = excluded.found, name = excluded.name, company = excluded.company, kind = excluded.kind,
         contact_id = excluded.contact_id, checked_at = excluded.checked_at`,
    )
    .run({ key, found: p ? 1 : 0, name: p?.name ?? "", company: p?.company ?? "", kind: p?.kind ?? "", id: p?.contactId ?? null, at: nowEastern(now) });
}

// EZ Binder's open jobs and their clients, once a day.
const JOBS_CHECKED = "texts_jobs_checked";
const CLOSED = /clos|complete|cancel|lost|archiv|declin/i;
export async function refreshJobs(now: Date = new Date()): Promise<boolean> {
  if (!canAskEzBinder() || getSetting(JOBS_CHECKED) === todayEastern(now)) return false;
  const open = records(await readTool<unknown>("list_projects")).filter((p) => str(p.id) && !CLOSED.test(str(p.status)));
  const rows: Loose[] = [];
  for (const p of open) {
    const answer = (await readTool<Loose>("get_project", { project_id: str(p.id) })) ?? {};
    const project = (answer.project && typeof answer.project === "object" ? answer.project : answer) as Loose;
    const client = project.client && typeof project.client === "object" ? (project.client as Loose) : null;
    rows.push({
      id: str(p.id),
      name: str(p.name),
      clientId: client ? str(client.id) || null : str(project.client_id) || null,
      clientName: client ? nameOf(client) || str(client.company_name) : str(project.client) || str(project.client_name),
      keys: JSON.stringify(keysOn(client)),
      number: String(p.project_number ?? project.project_number ?? ""),
      address: addressOf(project) || addressOf(p),
      lines: JSON.stringify(linesIn(answer)),
      link: ezLink(str(p.link)) || ezLink(str(project.link)),
      at: nowEastern(now),
    });
  }
  // All read before anything is replaced, so a failure half way keeps yesterday's list.
  const db = getDb();
  db.transaction(() => {
    db.prepare("DELETE FROM texts_jobs").run();
    const add = db.prepare("INSERT INTO texts_jobs (project_id, name, client_id, client_name, client_keys, number, address, lines, link, checked_at) VALUES (@id, @name, @clientId, @clientName, @keys, @number, @address, @lines, @link, @at)");
    for (const r of rows) add.run(r);
    setSetting(JOBS_CHECKED, todayEastern(now));
  })();
  return true;
}
