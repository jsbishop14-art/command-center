// One heavy job at a time on this Mac (CC13 spec section 3a). The lock is a folder, made by one
// atomic mkdir, holding a file `owner` with the owner's name, process id and start time. Command
// Center and the other build both follow this (docs/guides/beside_another_build.md).
//
// Rules: a live lock is never broken. A lock whose process is gone is cleared. Nothing here ever
// signals a process: signal 0 only asks whether it is running.
//
// Plain JavaScript so the installer can use it before anything is installed:
//   node scripts/heavy-lock.mjs acquire "<name>" <pid>   exit 0 = taken, 3 = held (prints by whom)
//   node scripts/heavy-lock.mjs release <pid>
//   node scripts/heavy-lock.mjs owner                    prints the live owner's name, or nothing
import { execFileSync } from "node:child_process";
import fs from "node:fs";
import path from "node:path";
import { pathToFileURL } from "node:url";

export const DEFAULT_LOCK = "/Users/Shared/heavy-work.lock";

export function lockPath() {
  return process.env.CC_HEAVY_LOCK || DEFAULT_LOCK;
}

const ownerFile = (dir) => path.join(dir, "owner");

function readOwnerIn(dir) {
  let text;
  try {
    text = fs.readFileSync(ownerFile(dir), "utf8");
  } catch {
    return null;
  }
  const get = (key) => new RegExp(`^${key}=(.*)$`, "m").exec(text)?.[1]?.trim() ?? "";
  const pid = Number(get("pid"));
  return { name: get("name") || "another program", pid: Number.isInteger(pid) && pid > 0 ? pid : null, started: get("started") };
}

export function isRunning(pid) {
  try {
    process.kill(pid, 0);
    return true;
  } catch (e) {
    return e.code !== "ESRCH"; // not allowed to ask = it exists
  }
}

// When a running process started, in ms, or null if that cannot be read.
function processStart(pid) {
  try {
    const out = execFileSync("/bin/ps", ["-o", "lstart=", "-p", String(pid)], {
      encoding: "utf8",
      env: { LC_ALL: "C" },
      stdio: ["ignore", "pipe", "ignore"],
    });
    const ms = Date.parse(out.trim());
    return Number.isNaN(ms) ? null : ms;
  } catch {
    return null;
  }
}

// A process that started after the lock was taken is a different one that got the same number.
function isGone(owner) {
  if (owner.pid === null) return false; // cannot tell, so leave it alone
  if (!isRunning(owner.pid)) return true;
  const taken = Date.parse(owner.started);
  const began = processStart(owner.pid);
  return !Number.isNaN(taken) && began !== null && began > taken + 5000;
}

// Who holds the lock now: null = free, or left by a process that is gone.
export function lockHolder() {
  const dir = lockPath();
  if (!fs.existsSync(dir)) return null;
  const owner = readOwnerIn(dir);
  if (!owner) return { name: "another program (it left no name)", pid: null, started: "" };
  return isGone(owner) ? null : owner;
}

function same(a, b) {
  return !!a && !!b && a.pid === b.pid && a.started === b.started && a.name === b.name;
}

// Move a dead lock aside in one step, then check that what was moved is the dead one. If somebody
// took the lock in between, theirs is put straight back.
function clearIfGone() {
  const dir = lockPath();
  const owner = readOwnerIn(dir);
  if (!owner || !isGone(owner)) return;
  const aside = `${dir}.cleared-${process.pid}-${Date.now()}`;
  try {
    fs.renameSync(dir, aside);
  } catch {
    return; // someone else cleared it
  }
  if (same(readOwnerIn(aside), owner)) {
    fs.rmSync(aside, { recursive: true, force: true });
    return;
  }
  try {
    fs.renameSync(aside, dir);
  } catch {
    // Taken again already. Leave the moved folder as it is rather than delete someone's lock.
  }
}

// Try once. { ok: true } or { ok: false, holder }.
export function tryAcquire(name, pid = process.pid) {
  const dir = lockPath();
  clearIfGone();
  try {
    fs.mkdirSync(dir);
  } catch (e) {
    if (e.code !== "EEXIST") throw e;
    return { ok: false, holder: lockHolder() ?? { name: "another program", pid: null, started: "" } };
  }
  fs.writeFileSync(ownerFile(dir), `name=${name}\npid=${pid}\nstarted=${new Date().toISOString()}\n`);
  return { ok: true };
}

// Give it back. Only ever removes a lock this process id holds.
export function release(pid = process.pid) {
  const dir = lockPath();
  if (readOwnerIn(dir)?.pid !== pid) return false;
  fs.rmSync(dir, { recursive: true, force: true });
  return true;
}

if (process.argv[1] && import.meta.url === pathToFileURL(fs.realpathSync(process.argv[1])).href) {
  const [cmd, a, b] = process.argv.slice(2);
  if (cmd === "acquire" && a && Number(b) > 0) {
    const r = tryAcquire(a, Number(b));
    if (!r.ok) {
      console.log(`${r.holder.name}${r.holder.pid ? ` (process ${r.holder.pid})` : ""}`);
      process.exit(3);
    }
  } else if (cmd === "release" && Number(a) > 0) {
    release(Number(a));
  } else if (cmd === "owner") {
    const h = lockHolder();
    if (h) console.log(h.name);
  } else {
    console.error("usage: heavy-lock.mjs acquire NAME PID | release PID | owner");
    process.exit(2);
  }
}
