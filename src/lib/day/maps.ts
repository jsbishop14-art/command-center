import { execFile } from "node:child_process";
import { createHash } from "node:crypto";
import fs from "node:fs";
import path from "node:path";
import { dbPath } from "@/lib/db";
import { isInstalled } from "@/lib/installed";
import { clearProblem, raiseProblem } from "@/lib/assistant/problems";

// Who is asked how long a drive takes (CC17 spec section 2). Today one: the Mac's own maps, through the small
// helper in scripts/drive, with no key and no account. A second provider is another entry in PROVIDERS; it
// would be asked only when the one before it had no answer. Not built.

export type DriveWhy = "bad_address" | "no_route" | "limited" | "slow" | "failed";
export type DriveAnswer = { ok: true; minutes: number } | { ok: false; why: DriveWhy };
export type DriveProvider = { name: string; ask: (from: string, to: string, depart: Date) => Promise<DriveAnswer> };

const WHYS: DriveWhy[] = ["bad_address", "no_route", "limited", "slow", "failed"];
const REASON: Record<DriveWhy, string> = {
  bad_address: "Maps does not know this address",
  no_route: "Maps found no way to drive there",
  limited: "Maps asked to wait",
  slow: "Maps did not answer in time",
  failed: "Maps gave no answer",
};
export const whyWords = (why: string): string => REASON[why as DriveWhy] ?? REASON.failed;

const run = (file: string, args: string[], input: string | null, timeout: number) =>
  new Promise<{ ok: boolean; out: string; late: boolean }>((resolve) => {
    const child = execFile(file, args, { timeout, encoding: "utf8", maxBuffer: 1_000_000 }, (err, out) => resolve({ ok: !err, out, late: !!err?.killed }));
    child.stdin?.on("error", () => {});
    child.stdin?.end(input ?? "");
  });

// The installed copy builds the helper once, into its own data folder, and again when its source changes.
// Everywhere else only a stand-in named in CC_DRIVE_HELPER is run, so no test or build session asks Maps.
async function helper(): Promise<string | null> {
  if (!isInstalled()) return process.env.CC_DRIVE_HELPER || null;
  const source = path.join(process.cwd(), "scripts", "drive", "drive.swift");
  const dir = path.join(path.dirname(path.resolve(dbPath())), "drive");
  const bin = path.join(dir, `drive-${createHash("sha256").update(fs.readFileSync(source)).digest("hex").slice(0, 12)}`);
  if (fs.existsSync(bin)) return bin;
  fs.mkdirSync(dir, { recursive: true });
  const made = await run("/usr/bin/xcrun", ["swiftc", "-O", "-o", `${bin}.new`, source], null, 180_000);
  if (!made.ok) {
    raiseProblem({ key: "day:maps", label: "Drive times", reason: "The Mac's maps helper could not be built, so there are no drive times. Apple's Command Line Tools have to be installed on the Mac mini.", linkHref: "/settings#jobs-day", linkLabel: "Open Settings" });
    return null;
  }
  for (const f of fs.readdirSync(dir)) if (f !== `${path.basename(bin)}.new`) fs.rmSync(path.join(dir, f), { force: true });
  fs.renameSync(`${bin}.new`, bin);
  clearProblem("day:maps");
  return bin;
}

const appleMaps: DriveProvider = {
  name: "Apple Maps",
  ask: async (from, to, depart) => {
    const bin = await helper();
    if (!bin) return { ok: false, why: "failed" };
    const r = await run(bin, [], `${JSON.stringify({ from, to, depart: Math.floor(depart.getTime() / 1000) })}\n`, isInstalled() ? 30_000 : Number(process.env.CC_DRIVE_WAIT_MS || 30_000));
    if (r.late) return { ok: false, why: "slow" };
    try {
      const a = JSON.parse(r.out) as { ok?: boolean; minutes?: number; why?: DriveWhy };
      if (a.ok && Number.isFinite(a.minutes) && a.minutes! >= 0) return { ok: true, minutes: Math.round(a.minutes!) };
      return { ok: false, why: WHYS.includes(a.why!) ? a.why! : "failed" };
    } catch {
      return { ok: false, why: "failed" };
    }
  },
};

export const PROVIDERS: DriveProvider[] = [appleMaps];

export async function askDrive(from: string, to: string, depart: Date): Promise<DriveAnswer> {
  let last: DriveAnswer = { ok: false, why: "failed" };
  for (const p of PROVIDERS) {
    last = await p.ask(from, to, depart);
    if (last.ok) return last;
  }
  return last;
}
