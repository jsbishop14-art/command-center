// One updater pass that shares the Mac (CC13 spec section 3a). The heavy-work lock is taken only when
// there is an update to install, and given back afterwards whatever happened. If another build has it,
// look again every 5 minutes for up to 2 hours, then leave the update for the next night and say so.
import { runUpdate, type UpdateOutcome, type UpdaterOps } from "./core";

export const LOCK_NAME = "Command Center updater";
export const LOCK_CHECK_MS = 5 * 60_000;
export const LOCK_WAIT_MS = 2 * 60 * 60_000;

export type PassOutcome = UpdateOutcome | { status: "deferred-heavy"; holder: string };

export type PassDeps = {
  tryLock(name: string): { ok: true } | { ok: false; holder: { name: string } };
  unlock(): void;
  setWaiting(holder: string | null): void; // shown in Settings while it waits
  now(): number;
  sleep(ms: number): Promise<void>;
};

export async function runPass(ops: UpdaterOps, d: PassDeps): Promise<PassOutcome> {
  const latest = ops.latestMergeOnMain();
  if (!latest || latest === ops.liveMerge()) return runUpdate(ops); // nothing heavy to do
  const giveUpAt = d.now() + LOCK_WAIT_MS;
  try {
    for (;;) {
      const lock = d.tryLock(LOCK_NAME);
      if (lock.ok) break;
      if (d.now() >= giveUpAt) {
        ops.log(`updater: ${lock.holder.name} was still working after 2 hours; left for the next night`);
        return { status: "deferred-heavy", holder: lock.holder.name };
      }
      ops.log(`updater: waiting for ${lock.holder.name}`);
      d.setWaiting(lock.holder.name);
      await d.sleep(LOCK_CHECK_MS);
    }
  } finally {
    d.setWaiting(null);
  }
  try {
    return runUpdate(ops);
  } finally {
    d.unlock();
  }
}

// Update installs and builds run in macOS's background class with nice, so the other build is
// slowed as little as possible. The app itself runs at normal priority.
export function lowPriority(cmd: string, args: string[], hasTaskpolicy: boolean): [string, string[]] {
  return hasTaskpolicy ? ["/usr/sbin/taskpolicy", ["-b", "/usr/bin/nice", "-n", "10", cmd, ...args]] : [cmd, args];
}
