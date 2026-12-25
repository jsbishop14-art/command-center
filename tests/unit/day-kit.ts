import fs from "node:fs";
import path from "node:path";
import { setSwitch } from "../../src/lib/assistant/features";
import { resetStalledForTest } from "../../src/lib/builds/stalled";
import { setDay } from "../../src/lib/day/settings";
import { findStop, stopsBetween, syncDay } from "../../src/lib/day/stops";
import { resetDayForTest } from "../../src/lib/day/tick";
import { books, type Books } from "../../src/lib/ezconnector/stub";
import { resetCrewForTest } from "../../src/lib/jobs/crew";
import { resetLogsForTest } from "../../src/lib/jobs/logs";
import { resetPunchForTest } from "../../src/lib/jobs/punch";
import { listNeedsYou } from "../../src/lib/needs/store";
import { resetPermitsForTest } from "../../src/lib/permits/store";
import { refreshJobs } from "../../src/lib/texts/people";
import { kit, now, setUp } from "./sweep-kit";

// What the CC17 tests share. Every name, address, permit and page is invented.

export const BASE = "1 Sample Base Rd, Sample Town";
export const OAK = "14 Sample Oak St, Sample Town";
export const PINE = "77 Placeholder Ln, Sample Town";
export const FAR = "900 Faraway Ave, Sample City";
export const JOBS: NonNullable<Books["projects"]> = [
  { id: "job-oak", name: "Sample Oak Kitchen", project_number: "S-101", status: "active", client: { id: "c1", name: "Sample Alder", mobile: "(561) 555-0111" }, address: OAK, line_items: [] },
  { id: "job-pine", name: "Pinewood Sample", project_number: "S-104", status: "active", client: "Sample Cedar", address: PINE, line_items: [] },
];

export async function setUpDay(...features: string[]): Promise<void> {
  for (const k of ["CC_STUB_EZB", "CC_LIVE_GITHUB"]) delete process.env[k];
  await setUp();
  books().projects = structuredClone(JOBS);
  await refreshJobs(now());
  process.env.CC_DRIVE_HELPER = path.resolve(__dirname, "../fixtures/fake_drive.py");
  process.env.CC_DRIVE_FIXTURE = kit.dir;
  process.env.CC_STUB_CITY = path.join(kit.dir, "city.json");
  for (const reset of [resetCrewForTest, resetLogsForTest, resetPunchForTest, resetPermitsForTest, resetDayForTest, resetStalledForTest]) reset();
  for (const f of features) setSwitch(f, true);
  setDay({ base: BASE });
}
export const drives = (answers: Record<string, unknown>) => fs.writeFileSync(path.join(kit.dir, "answers.json"), JSON.stringify(answers));
export const asked = (): { from: string; to: string; depart: number }[] => {
  const f = path.join(kit.dir, "calls.jsonl");
  return fs.existsSync(f) ? fs.readFileSync(f, "utf8").trim().split("\n").filter((l) => l.includes('"depart"')).map((l) => JSON.parse(l)) : [];
};
export const cities = (pages: Record<string, unknown>) => fs.writeFileSync(process.env.CC_STUB_CITY!, JSON.stringify(pages));
export const from = (source: string) => listNeedsYou("josh", now(), "josh").concat(listNeedsYou("christine", now(), "christine")).filter((i) => i.source === source);
export const called = (name: string) => books().log.filter((c) => c.name === name);
export async function stopNamed(title: string, owner: "josh" | "christine" = "josh") {
  await syncDay(now());
  const s = stopsBetween(owner, "2026-01-01", "2027-12-31").find((x) => x.title === title);
  return findStop(s!.ref)!;
}
