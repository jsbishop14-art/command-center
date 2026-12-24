import "server-only";
import { execFileSync } from "node:child_process";
import { isInstalled } from "@/lib/installed";
import { runUpdate, type UpdaterOps } from "../../../scripts/updater/core";
import { readUpdaterState, recordCheck, updaterWaiting, type UpdaterState } from "../../../scripts/updater/ops";

// The Settings → Updates section (CC12 spec §1, check 2). It shows which version is live, when the
// last update check ran and how it went, and runs a check on command. The 3 AM scheduled pass and
// this button both write their result into the same updater state file (scripts/updater/ops.ts), so
// Settings always reflects the latest pass whoever ran it.

export type UpdatesStatus = {
  live: { merge: string; title: string; at: string } | null;
  lastCheck: { at: string; outcome: string; detail: string } | null;
  waitingFor: string | null; // the program using the Mac, while the updater waits for it
};

export function getUpdatesStatus(): UpdatesStatus {
  const s = readUpdaterState();
  return {
    live: s.liveMerge
      ? { merge: s.liveMerge, title: s.liveTitle ?? "", at: s.liveAt ?? "" }
      : null,
    lastCheck: s.lastCheck ?? null,
    waitingFor: updaterWaiting()?.holder ?? null,
  };
}

// Ops for the dev / CI / build-session path: there is no git remote to pull, so report the live
// version as the latest (→ "up to date") without touching git or the network. The update steps are
// never reached because runUpdate() short-circuits at step 1. Only the Mac mini (CC_INSTALLED=1)
// runs the real updater, which really fetches and updates.
function devOps(s: UpdaterState): UpdaterOps {
  const unreachable = (): never => {
    throw new Error("updater: the live update path runs only on the Mac mini (CC_INSTALLED=1)");
  };
  return {
    log: () => {},
    liveMerge: () => s.liveMerge,
    latestMergeOnMain: () => s.liveMerge, // same as live → up to date, no git/network
    syncInProgress: () => false,
    backup: unreachable,
    apply: unreachable,
    migrationApplied: () => false,
    readBack: () => ({ ok: true, detail: "" }),
    activate: () => {},
    restart: () => {},
    smoke: () => ({ ok: true, detail: "" }),
    restore: () => ({ databaseCopiedAside: null }),
    raiseAlert: () => {},
    recordLive: () => {},
  };
}

// Check for updates now. On the Mac mini this starts the updater's own launchd job and returns at
// once: the job runs outside the app, so an update can restart the app, and a wait for the other
// build never holds up a page. It records its result, which Settings then shows. If the job is
// already running, launchd leaves it alone. Everywhere else it runs the pure runUpdate() over devOps,
// so the button and its result work without a git remote.
export type Run = (cmd: string, args: string[]) => void;
const realRun: Run = (cmd, args) => void execFileSync(cmd, args, { stdio: "ignore", timeout: 15_000 });

export const UPDATER_JOB = "com.bishop.commandcenter.updater";

export function runCheckNow(run: Run = realRun): { started: boolean } {
  if (!isInstalled()) {
    recordCheck(runUpdate(devOps(readUpdaterState())));
    return { started: false };
  }
  run("/bin/launchctl", ["kickstart", `gui/${process.getuid!()}/${UPDATER_JOB}`]);
  return { started: true };
}
