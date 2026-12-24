import fs from "node:fs";
import path from "node:path";

// The updater never runs while a Sync is in progress (spec §3). runSync() writes this lock file at
// its start and removes it at its end (CC13; until then nothing called acquire, so the updater's
// check never held). A lock left by a crash is ignored: its process is gone, or it is over an hour
// old, which no Sync is.
const STALE_MS = 60 * 60_000;

export function syncLockPath(): string {
  const kanban = process.env.CC_KANBAN_DIR || path.join(process.cwd(), "kanban");
  return path.join(kanban, ".sync.lock");
}

export function isSyncInProgress(now: number = Date.now()): boolean {
  let lock: { pid?: number; at?: string };
  try {
    lock = JSON.parse(fs.readFileSync(syncLockPath(), "utf8"));
  } catch (e) {
    // No file: no Sync. A file that is there but unreadable is being written right now.
    return (e as NodeJS.ErrnoException).code !== "ENOENT";
  }
  if (lock.at && now - new Date(lock.at).getTime() > STALE_MS) return false;
  if (typeof lock.pid !== "number") return true;
  try {
    process.kill(lock.pid, 0); // signal 0 only asks whether it is running
    return true;
  } catch (e) {
    return (e as NodeJS.ErrnoException).code !== "ESRCH";
  }
}

export function acquireSyncLock(runId: string): void {
  const p = syncLockPath();
  fs.mkdirSync(path.dirname(p), { recursive: true });
  fs.writeFileSync(p, JSON.stringify({ runId, pid: process.pid, at: new Date().toISOString() }));
}

export function releaseSyncLock(): void {
  fs.rmSync(syncLockPath(), { force: true });
}
