import { afterEach, beforeEach, describe, expect, it } from "vitest";
import { spawn, spawnSync, type ChildProcess } from "node:child_process";
import fs from "node:fs";
import net from "node:net";
import { tmpdir } from "node:os";
import path from "node:path";
import { lockHolder, release, tryAcquire } from "../../scripts/heavy-lock.mjs";
import { portHolder, RETRY_MS, waitForPort } from "../../scripts/serve.mjs";
import { LOCK_CHECK_MS, LOCK_NAME, LOCK_WAIT_MS, lowPriority, runPass, type PassDeps } from "../../scripts/updater/pass";
import type { UpdaterOps } from "../../scripts/updater/core";
import { runCheckNow } from "../../src/lib/builds/updates";

// CC13 checks 8 and 9: living beside another build on the same Mac. A stand-in program plays the
// other build. Ports 3191 to 3198 only.

const REPO = path.resolve(__dirname, "../..");
let dir: string;
let started: ChildProcess[] = [];

beforeEach(() => {
  dir = fs.mkdtempSync(path.join(tmpdir(), "cc-beside-"));
  process.env.CC_HEAVY_LOCK = path.join(dir, "heavy-work.lock");
});
afterEach(() => {
  for (const c of started) c.kill(); // only what this test started
  started = [];
  delete process.env.CC_HEAVY_LOCK;
  delete process.env.CC_INSTALLED;
  fs.rmSync(dir, { recursive: true, force: true });
});

// The other build: a program listening on a port, on every address, as it does today.
async function otherProgram(port: number): Promise<ChildProcess> {
  const c = spawn(process.execPath, ["-e", `require("net").createServer().listen(${port},()=>console.log("up"))`], { stdio: ["ignore", "pipe", "inherit"] });
  started.push(c);
  await new Promise((r) => c.stdout!.once("data", r));
  return c;
}
const alive = (c: ChildProcess) => c.exitCode === null && c.signalCode === null;
const answers = (port: number) =>
  new Promise<boolean>((r) => {
    const s = net.connect(port, "127.0.0.1", () => (s.destroy(), r(true)));
    s.on("error", () => r(false));
  });

describe("port taken at start (check 9)", () => {
  it("names the program, waits 60 seconds each time, leaves it alone, and starts once it is free", async () => {
    const other = await otherProgram(3191);
    const said: string[] = [];
    const waits: number[] = [];
    await waitForPort(3191, {
      say: (m) => said.push(m),
      sleep: async (ms) => {
        waits.push(ms);
        expect(alive(other)).toBe(true);
        expect(await answers(3191)).toBe(true);
        if (waits.length === 3) {
          other.kill(); // the other program ends by itself
          await new Promise((r) => other.once("exit", r));
        }
      },
    });
    expect(waits).toEqual([60_000, 60_000, 60_000]);
    expect(RETRY_MS).toBe(60_000);
    expect(said[0]).toContain(`port 3191 is in use by node (process ${other.pid})`);
    expect(await portHolder(3191)).toBeNull();
  });

  it("the real start command waits instead of failing, and the other program is untouched", { timeout: 20_000 }, async () => {
    const other = await otherProgram(3192);
    const c = spawn(process.execPath, [path.join(REPO, "scripts/serve.mjs"), "-p", "3192"], { stdio: ["ignore", "ignore", "pipe"] });
    started.push(c);
    const msg = await new Promise<string>((r) => c.stderr!.once("data", (d) => r(String(d))));
    expect(msg).toContain("in use by node");
    expect(msg).toContain("60 seconds");
    expect(fs.readFileSync(path.join(REPO, "scripts/serve.mjs"), "utf8")).toContain('"start", "-H", HOST, "-p"'); // 127.0.0.1 only
    await new Promise((r) => setTimeout(r, 300));
    expect(alive(c)).toBe(true);
    expect(alive(other)).toBe(true);
  });
});

describe("heavy-work lock (check 9)", () => {
  const dead = () => spawnSync(process.execPath, ["-e", "0"]).pid;

  it("held, released, and never given up to somebody else's release", async () => {
    const other = await otherProgram(3193);
    expect(tryAcquire("the other build", other.pid)).toEqual({ ok: true });
    const r = tryAcquire("Command Center updater");
    expect(r).toMatchObject({ ok: false, holder: { name: "the other build", pid: other.pid } });
    expect(release()).toBe(false); // ours to give back? no
    expect(lockHolder()!.name).toBe("the other build");
    expect(release(other.pid)).toBe(true);
    expect(tryAcquire("Command Center updater")).toEqual({ ok: true });
    const owner = fs.readFileSync(path.join(process.env.CC_HEAVY_LOCK!, "owner"), "utf8");
    expect(owner).toMatch(new RegExp(`^name=Command Center updater\\npid=${process.pid}\\nstarted=\\d{4}-`));
    release();
    expect(fs.existsSync(process.env.CC_HEAVY_LOCK!)).toBe(false);
  });

  it("a lock whose process is gone is cleared, also when its number is in use again", () => {
    tryAcquire("crashed", dead());
    expect(lockHolder()).toBeNull();
    expect(tryAcquire("next")).toEqual({ ok: true });
    release();
    // This process started long after 2020, so it is not the one that took this lock.
    fs.mkdirSync(process.env.CC_HEAVY_LOCK!);
    fs.writeFileSync(path.join(process.env.CC_HEAVY_LOCK!, "owner"), `name=old\npid=${process.pid}\nstarted=2020-01-01T00:00:00Z\n`);
    expect(tryAcquire("next")).toEqual({ ok: true });
    expect(fs.readdirSync(dir)).toEqual(["heavy-work.lock"]); // nothing left behind
  });

  it("a lock that does not say whose it is stays", () => {
    fs.mkdirSync(process.env.CC_HEAVY_LOCK!);
    expect(tryAcquire("next").ok).toBe(false);
    expect(fs.existsSync(process.env.CC_HEAVY_LOCK!)).toBe(true);
  });
});

describe("the updater and the lock (check 9)", () => {
  // A clock that jumps ahead when the updater sleeps.
  function setup(heldUntil: number, latest = "new222") {
    let t = 0;
    const log: string[] = [];
    const deps: PassDeps = {
      tryLock: () => (t >= heldUntil ? (log.push("lock"), { ok: true }) : { ok: false, holder: { name: "the other build" } }),
      unlock: () => void log.push("unlock"),
      setWaiting: (h) => void log.push(`waiting:${h}`),
      now: () => t,
      sleep: async (ms) => void (t += ms),
    };
    const ops = {
      log: () => {},
      liveMerge: () => "old111",
      latestMergeOnMain: () => latest,
      syncInProgress: () => false,
      backup: () => ({ id: "b" }),
      apply: () => (log.push("apply"), { migrated: false }),
      migrationApplied: () => false,
      readBack: () => ({ ok: true, detail: "" }),
      activate: () => {},
      restart: () => {},
      smoke: () => ({ ok: true, detail: "" }),
      restore: () => ({ databaseCopiedAside: null }),
      raiseAlert: () => {},
      recordLive: () => {},
    } satisfies UpdaterOps;
    return { deps, ops, log, time: () => t };
  }

  it("takes no lock when there is nothing to install", async () => {
    const s = setup(0, "old111");
    expect((await runPass(s.ops, s.deps)).status).toBe("up-to-date");
    expect(s.log).toEqual([]);
  });

  it("free: takes it, installs, gives it back, even when the update throws", async () => {
    const s = setup(0);
    expect((await runPass(s.ops, s.deps)).status).toBe("updated");
    expect(s.log).toEqual(["lock", "waiting:null", "apply", "unlock"]);
    const bad = setup(0);
    await expect(runPass({ ...bad.ops, backup: () => { throw new Error("disk full"); } }, bad.deps)).rejects.toThrow("disk full");
    expect(bad.log.at(-1)).toBe("unlock");
  });

  it("held for 12 minutes: waits, says so, then installs", async () => {
    const s = setup(12 * 60_000);
    expect((await runPass(s.ops, s.deps)).status).toBe("updated");
    expect(s.time()).toBe(15 * 60_000);
    expect(s.log.filter((l) => l === "waiting:the other build").length).toBe(3);
  });

  it("held past 2 hours: left for the next night, nothing installed, nothing broken", async () => {
    const s = setup(Infinity);
    expect(await runPass(s.ops, s.deps)).toEqual({ status: "deferred-heavy", holder: "the other build" });
    expect([s.time(), LOCK_CHECK_MS, LOCK_WAIT_MS]).toEqual([7_200_000, 300_000, 7_200_000]);
    expect(s.log).not.toContain("apply");
    expect(s.log).not.toContain("unlock");
    expect(s.log.at(-1)).toBe("waiting:null");
  });

  it("installs and builds run in the background class with nice", () => {
    expect(lowPriority("npm", ["ci"], true)).toEqual(["/usr/sbin/taskpolicy", ["-b", "/usr/bin/nice", "-n", "10", "npm", "ci"]]);
    const ops = fs.readFileSync(path.join(REPO, "scripts/updater/ops.ts"), "utf8");
    expect(ops).toContain('heavy("npm", ["ci", "--include=dev"])');
    expect(ops).toContain('heavy("npm", ["run", "build"]');
    expect(ops.match(/execFileSync\("npm", \["(ci|run", "build)/g)).toBeNull();
  });

  it("Check for updates now only starts the updater's own service, and never restarts it", () => {
    process.env.CC_INSTALLED = "1";
    const ran: string[][] = [];
    expect(runCheckNow((c, a) => void ran.push([c, ...a]))).toEqual({ started: true });
    expect(ran).toEqual([["/bin/launchctl", "kickstart", `gui/${process.getuid!()}/com.bishop.commandcenter.updater`]]);
  });
});

describe("pause and start", () => {
  function run(what: string) {
    const home = path.join(dir, "home");
    const bin = path.join(dir, "bin");
    fs.mkdirSync(path.join(home, "Library/LaunchAgents"), { recursive: true });
    fs.mkdirSync(bin, { recursive: true });
    for (const s of ["app", "updater"]) fs.writeFileSync(path.join(home, `Library/LaunchAgents/com.bishop.commandcenter.${s}.plist`), "");
    // Stands in for macOS's own command, so the real services are never touched.
    fs.writeFileSync(path.join(bin, "launchctl"), `#!/bin/sh\necho "$@" >> "${dir}/calls"\n[ "$1" != print ]\n`, { mode: 0o755 });
    fs.rmSync(path.join(dir, "calls"), { force: true });
    const r = spawnSync("/bin/sh", [path.join(REPO, "scripts/service.sh"), what], { encoding: "utf8", env: { ...process.env, HOME: home, PATH: `${bin}:${process.env.PATH}` } });
    const calls = fs.existsSync(path.join(dir, "calls")) ? fs.readFileSync(path.join(dir, "calls"), "utf8").trim().split("\n") : [];
    return { ...r, calls: calls.map((c) => c.replace(/gui\/\d+\/?(com\.bishop\.commandcenter\.)?/, "").replace(/ \/.*/, "").trim()) };
  }

  it("pause stops its own services, the app last, and start brings them back", () => {
    const p = run("pause");
    expect(p.status).toBe(0);
    expect(p.calls).toEqual(["disable updater", "bootout updater", "disable app", "bootout app"]);
    expect(p.stdout).toContain("start");
    const s = run("start");
    expect(s.status).toBe(0);
    expect(s.calls).toEqual(["enable app", "print app", "bootstrap", "enable updater", "print updater", "bootstrap"]);
  });

  it("pause waits for an update that is being installed", () => {
    tryAcquire(LOCK_NAME);
    const p = run("pause");
    expect([p.status, p.calls]).toEqual([3, []]);
    expect(p.stdout).toContain("Nothing was changed");
  });
});

describe("installer dry run (check 8)", () => {
  function install(setup: (home: string) => void = () => {}, env: Record<string, string> = {}) {
    const home = path.join(dir, "home with space");
    fs.mkdirSync(path.join(home, "Library/LaunchAgents"), { recursive: true });
    fs.mkdirSync(path.join(home, ".cloudflared"), { recursive: true });
    setup(home);
    const list = () => (fs.readdirSync(home, { recursive: true }) as string[]).filter((f) => fs.statSync(path.join(home, f)).isFile()).map((f) => f + fs.readFileSync(path.join(home, f), "utf8"));
    const before = list();
    const r = spawnSync("sh", [path.join(REPO, "scripts/install-mac.sh"), "--dry-run"], { encoding: "utf8", env: { ...process.env, HOME: home, CC_CONFIG_DIR: path.join(home, "cfg"), CC_PORT: "3194", ...env } });
    expect(list()).toEqual(before); // a dry run changes nothing
    return r;
  }

  it("uses 3100 on 127.0.0.1 with a 60-second pause between starts, and refuses 3000", () => {
    const r = install(undefined, { CC_PORT: "3100" });
    expect(r.status).toBe(0);
    expect(r.stdout).toContain("<key>PORT</key><string>3100</string>");
    expect(r.stdout).toContain("exec node scripts/serve.mjs -p 3100");
    expect(r.stdout).toContain("<key>CC_INSTALLED</key><string>1</string>");
    expect(r.stdout).toContain("<key>ThrottleInterval</key><integer>60</integer>");
    expect(r.stdout).toContain("http://127.0.0.1:3100</string>"); // the updater's check address
    expect(r.stdout).toContain("/.local/bin:"); // where claude is installed
    expect(r.stdout.match(/<key>PATH<\/key>.*/g)!.join()).not.toContain("fnm_multishells"); // a folder that is gone when Terminal closes
    expect(r.stdout).not.toContain("What changed");
    const no = install(undefined, { CC_PORT: "3000" });
    expect(no.status).toBe(2);
    expect(no.stderr).toContain("belongs to the other build");
  });

  it("reports a busy port and names the program", async () => {
    const other = await otherProgram(3194);
    const r = install();
    expect(r.status).toBe(0);
    expect(r.stdout).toContain(`Port 3194 is in use by node (process ${other.pid})`);
    expect(alive(other)).toBe(true);
  });

  it("a move from 3000 changes every address that used it, and nothing else", () => {
    const r = install((home) => {
      fs.writeFileSync(path.join(home, "Library/LaunchAgents/com.bishop.commandcenter.app.plist"), "<key>PORT</key><string>3000</string>\n");
      fs.writeFileSync(path.join(home, ".cloudflared/config.yml"), "tunnel: cc\ningress:\n  - service: http://localhost:3000\n  - service: http://localhost:30001\n  - service: http://10.0.0.5:3000\n");
      fs.writeFileSync(path.join(home, "start-touch.command"), 'chrome --app="http://localhost:3000/touch"\n');
      fs.mkdirSync(path.join(home, "cfg"));
      fs.writeFileSync(path.join(home, "cfg/env"), 'CC_SECRET_KEY="keep-me-hidden"\nCC_PUBLIC_URL="http://127.0.0.1:3000"\n');
    }, { CC_PORT: "3100" });
    expect(r.status).toBe(0);
    expect(r.stdout).toContain("service: http://localhost:3100");
    expect(r.stdout).toContain('chrome --app="http://localhost:3100/touch"');
    expect(r.stdout).toContain('CC_PUBLIC_URL="http://127.0.0.1:3100"');
    expect(r.stdout).not.toContain("31001");
    expect(r.stdout).not.toContain("10.0.0.5:3100");
    expect(r.stdout).not.toContain("keep-me-hidden");
    const summary = r.stdout.slice(r.stdout.indexOf("What changed:"));
    for (const what of ["The app: port 3000 to 3100", "The updater's check address", "The tunnel's local address", "The touch screen's address", "The app's own address"]) {
      expect(summary).toContain(what);
    }
  });
});

describe("no command stops a process by name or port (check 9)", () => {
  const BY_NAME_OR_PORT = /\b(pkill|killall|skill|fuser|kill-port|taskkill)\b|\bkill\b[^\n]*(\$\(|`|\bpgrep\b|\blsof\b)|(\bpgrep\b|\blsof\b|\bps\b)[^\n]*\|[^\n]*\bkill\b/;
  const scan = (text: string) => BY_NAME_OR_PORT.test(text);

  it("the pattern catches the usual ways (control)", () => {
    for (const bad of ["pkill -f next", "killall node", "kill $(lsof -ti :3000)", "kill -9 `pgrep node`", "lsof -ti :3000 | xargs kill", "fuser -k 3000/tcp", 'execSync("pkill node")']) {
      expect(scan(bad), bad).toBe(true);
    }
    expect(scan("process.kill(lock.pid, 0)")).toBe(false);
  });

  it("no file in the app or its scripts has one, and signals go only to its own", () => {
    const files = ["src", "scripts"].flatMap((d) =>
      (fs.readdirSync(path.join(REPO, d), { recursive: true }) as string[]).map((f) => path.join(d, f)).filter((f) => fs.statSync(path.join(REPO, f)).isFile()),
    );
    files.push("package.json");
    const text = (f: string) => fs.readFileSync(path.join(REPO, f), "utf8");
    expect(files.length).toBeGreaterThan(100);
    expect(files.filter((f) => scan(text(f)))).toEqual([]);
    // process.kill only ever asks (signal 0); child.kill is on a process run.ts started itself.
    const signals = files.flatMap((f) => [...text(f).matchAll(/\b(\w+)\.kill\(([^)]*)\)/g)].map((m) => `${f}: ${m[1]}(${m[2]})`));
    expect(signals.sort()).toEqual([
      "scripts/heavy-lock.mjs: process(pid, 0)",
      'src/lib/claude/run.ts: child("SIGKILL")',
      'src/lib/claude/run.ts: child("SIGTERM")',
      "src/lib/sync-lock.ts: process(lock.pid, 0)",
    ]);
    // launchctl is used only on Command Center's own three services.
    for (const f of files.filter((x) => /launchctl/.test(text(x)))) {
      expect(["scripts/install-mac.sh", "scripts/service.sh", "src/lib/builds/updates.ts"], f).toContain(f);
    }
  });
});
