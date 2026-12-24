import { describe, it, expect } from "vitest";
import { spawnSync } from "node:child_process";
import { chmodSync, existsSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import path from "node:path";

// CC13 check 1: scripts/check-all.sh passes when every step passes, and fails, stopping there, when
// any one step is made to fail. A stand-in `npm` answers for each step so this runs in seconds; the
// real run is the landing check itself.

const SCRIPT = path.join(process.cwd(), "scripts", "check-all.sh");

// The npm calls check-all makes, in order. A unit run at another date carries the date.
const STEPS = [
  "lint",
  "typecheck",
  "gen:types",
  "build",
  "test:unit",
  "test:unit@2027-01-01",
  "test:unit@2027-03-15",
  "test:e2e",
];

function runCheckAll(failAt: string | null, env: Record<string, string> = {}) {
  const dir = mkdtempSync(path.join(tmpdir(), "cc-fake-npm-"));
  const calls = path.join(dir, "calls.txt");
  writeFileSync(
    path.join(dir, "npm"),
    [
      "#!/bin/sh",
      `step="$2"; [ -n "\${CC_TEST_NOW:-}" ] && step="$step@$CC_TEST_NOW"`,
      `echo "$step port=$CC_E2E_PORT db=$CC_DB_PATH live=\${CC_LIVE_AI:-off}\${CC_INSTALLED:-}" >> "${calls}"`,
      `case "$2" in test:unit) echo "      Tests  5 passed (5)";; test:e2e) echo "  7 passed (2.0s)";; esac`,
      `[ "$step" = "${failAt ?? "none"}" ] && exit 3`,
      "exit 0",
    ].join("\n"),
  );
  chmodSync(path.join(dir, "npm"), 0o755);
  const { CC_TEST_NOW: _drop, ...parent } = process.env;
  const res = spawnSync("sh", [SCRIPT], {
    encoding: "utf8",
    env: { ...parent, CC_E2E_PORT: "3190", ...env, TMPDIR: dir, PATH: `${dir}:${process.env.PATH}` } as unknown as NodeJS.ProcessEnv,
  });
  const lines = existsSync(calls) ? readFileSync(calls, "utf8").trim().split("\n") : [];
  rmSync(dir, { recursive: true, force: true });
  return { code: res.status, out: res.stdout + res.stderr, ran: lines.map((l) => l.split(" ")[0]), lines };
}

describe("CC13 check-all.sh (check 1)", () => {
  it("runs every step in order, passes, and prints the commit, counts and times", () => {
    const r = runCheckAll(null);
    expect(r.code).toBe(0);
    expect(r.ran).toEqual(STEPS);
    expect(r.out).toContain("ALL PASSED");
    expect(r.out).toMatch(/commit [0-9a-f]{40}/);
    expect(r.out).toContain("Tests 5 passed (5)");
    expect(r.out).toContain("7 passed (2.0s)");
    expect(r.out).toMatch(/total \d+s/);
  });

  it.each(STEPS)("fails and stops when %s fails", (step) => {
    const r = runCheckAll(step);
    expect(r.code).toBe(1);
    expect(r.ran).toEqual(STEPS.slice(0, STEPS.indexOf(step) + 1)); // nothing after it ran
    expect(r.out).toContain("FAILED at");
    expect(r.out).not.toContain("ALL PASSED");
  });

  it("uses port 3190 and its own database, drops inherited live switches, and refuses other ports", () => {
    const r = runCheckAll(null, { CC_LIVE_AI: "1", CC_INSTALLED: "1", CC_DB_PATH: "/should/not/be/used.db" });
    expect(r.lines.every((l) => l.includes("port=3190"))).toBe(true);
    expect(r.lines.every((l) => l.includes("cc-check-all.") && !l.includes("/should/not"))).toBe(true);
    expect(r.lines.every((l) => l.includes("live=off") && !l.includes("off1"))).toBe(true);
    for (const port of ["3000", "3100"]) {
      const bad = runCheckAll(null, { CC_E2E_PORT: port });
      expect(bad.code).toBe(2);
      expect(bad.ran).toEqual([]);
    }
  });
});
