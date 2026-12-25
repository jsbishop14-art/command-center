import { afterEach, beforeEach, describe, expect, it } from "vitest";
import { getDb } from "../../src/lib/db";
import { budgetState } from "../../src/lib/builds/budget";
import { commitBudget } from "../../src/lib/builds/writer";
import { buildsIn, pullGitHub, pullProject, type GitHubFetch } from "../../src/lib/builds/live";
import { listProjects, setProjects } from "../../src/lib/builds/projects";
import { isQuiet, stalledTick, BUILD_SOURCE } from "../../src/lib/builds/stalled";
import { deriveProject, saysPaused } from "../../src/lib/builds/state";
import { ensureBuildsStub } from "../../src/lib/builds/stub";
import { buildsView } from "../../src/lib/builds/view";
import { setDay } from "../../src/lib/day/settings";
import { setSecret } from "../../src/lib/secrets";
import { touchView } from "../../src/lib/touch/view";
import { nowEastern } from "../../src/lib/kanban/time";
import { from, setUpDay } from "./day-kit";
import { HOUR, later, now, tearDown } from "./sweep-kit";

// CC17 check 6: quiet, paused and active builds, the working branch, and the read-only read of GitHub.

beforeEach(async () => {
  await setUpDay("build_status");
  ensureBuildsStub();
  commitBudget({ weeklyLimitTokens: 1_000_000_000 }, "Josh"); // no hold
  setProjects([{ name: "Command Center", repo: "command-center" }]);
  pushed(1);
});
afterEach(tearDown);
const pushed = (hoursAgo: number) => getDb().prepare("UPDATE builds_commits SET committed_at = ? WHERE repo = 'command-center'").run(nowEastern(new Date(now().getTime() - hoursAgo * HOUR)));
const file = (path: string, content: string, branch = "main") => getDb().prepare("INSERT INTO builds_files (repo, branch, path, content, updated_at) VALUES ('command-center', ?, ?, ?, ?) ON CONFLICT(repo, branch, path) DO UPDATE SET content = excluded.content").run(branch, path, content, nowEastern(now()));
const card = () => buildsView(now()).projects[0];
const tick = async () => {
  later(16 * 60_000);
  await stalledTick(now());
};

describe("quiet, paused and active (check 6)", () => {
  it("active: pushed within the hours, no item", async () => {
    await tick();
    expect([card().paused, card().stage, from(BUILD_SOURCE)]).toEqual([false, "Building", []]);
  });
  it("quiet: one item after 6 hours, gone at the next push, new for the next quiet time", async () => {
    pushed(5.5);
    await tick();
    expect(from(BUILD_SOURCE)).toEqual([]);
    later(HOUR);
    await tick();
    await tick();
    expect(from(BUILD_SOURCE).map((i) => [i.title, i.actions])).toEqual([["Command Center has pushed nothing for 6 hours", [{ kind: "link", label: "Open Builds", href: "/builds" }]]]);
    pushed(0);
    await tick();
    expect(from(BUILD_SOURCE)).toEqual([]);
    later(7 * HOUR);
    await tick();
    expect(from(BUILD_SOURCE).length).toBe(1);
  });
  it("paused: shown on both screens, and no item however long", async () => {
    file("STATE.md", "# State\n\n**Status: Paused** until the parts come");
    pushed(50);
    await tick();
    expect([card().paused, from(BUILD_SOURCE)]).toEqual([true, []]);
    expect(touchView(now(), 3).builds.projects[0].state).toBe("Paused");
    file("STATE.md", "# State\n\nStatus: Building");
    await tick();
    expect([card().paused, from(BUILD_SOURCE).length]).toEqual([false, 1]);
  });
  it("off for one project, other hours, and the switch", async () => {
    pushed(20);
    setProjects([{ name: "Command Center", repo: "command-center", watch: false }]);
    await tick();
    expect(from(BUILD_SOURCE)).toEqual([]);
    setProjects([{ name: "Command Center", repo: "command-center" }]);
    setDay({ stalledHours: 48 });
    await tick();
    expect(from(BUILD_SOURCE)).toEqual([]);
    setDay({ stalledHours: 12 });
    await tick();
    expect(from(BUILD_SOURCE).length).toBe(1);
  });
  it("waiting on Josh, held by the budget, or all landed is not quiet", () => {
    const c = { ...card(), lastPushAt: nowEastern(new Date(now().getTime() - 90 * HOUR)) };
    expect(isQuiet(c, 6, now())).toBe(true); // the control
    expect([isQuiet({ ...c, needsJosh: true }, 6, now()), isQuiet({ ...c, current: null }, 6, now()), isQuiet({ ...c, stage: "Queued · held by budget" }, 6, now()), isQuiet({ ...c, paused: true }, 6, now()), isQuiet({ ...c, lastPushAt: null }, 6, now())]).toEqual([false, false, false, false, false]);
  });
  it.each([["Paused", true], ["Status: PAUSED since Monday", true], ["## State: paused", true], ["paused: no", false], ["We never paused", false], ["The paused job", false], ["", false]])("a state file saying %j", (s, want) => expect(saysPaused(s)).toBe(want));
  it("the working branch is the project's own, and a bad name is dropped", () => {
    setProjects([{ name: "A", repo: "command-center", branch: "develop" }, { name: "B", repo: "b", branch: "../x y" }, { name: "C", repo: "c", branch: "main" }]);
    expect(listProjects()).toEqual([{ name: "A", repo: "command-center", branch: "develop" }, { name: "B", repo: "b" }, { name: "C", repo: "c" }]);
    getDb().prepare("INSERT INTO builds_commits (repo, branch, sha, message, author, committed_at) VALUES ('command-center', 'develop', 'd1', '[Merge] CC1 (x)', 'x', ?)").run(nowEastern(now()));
    expect(deriveProject(listProjects()[0], budgetState()).landedCount).toBe(1); // main says 7
  });
});

describe("reading GitHub", () => {
  const CHAIN = 'import os\nBUILDS = [\n    ("CC1", "cc1-foundation", "spec"),\n    # ("OLD", "old-branch"),\n    ("CC2", "cc2-next", "spec"),\n]\nos.system("rm")\n';
  const web = (over: Record<string, { status: number; body: string }> = {}) => {
    const asked: string[] = [];
    const get: GitHubFetch = async (p) => {
      asked.push(p);
      if (over[p.split("?")[0]]) return over[p.split("?")[0]];
      if (p === "/repos/jsbishop14-art/command-center") return { status: 200, body: "{}" };
      if (p.includes("/contents/scripts/run_chain.py")) return { status: 200, body: CHAIN };
      if (p.includes("/commits?sha=main")) return { status: 200, body: JSON.stringify([{ sha: "a", commit: { message: "[Merge] CC1 (done)\n\nmore", author: { name: "x" }, committer: { date: "2026-12-01T10:00:00Z" } } }]) };
      if (p.includes("/commits?sha=cc2-next")) return { status: 200, body: JSON.stringify([{ sha: "b", commit: { message: "CC2 start", committer: { date: "2026-12-02T10:00:00Z" } } }]) };
      return { status: 404, body: "" };
    };
    return { get, asked };
  };
  it("the build list is read as text and never run", () => {
    expect(buildsIn(CHAIN)).toEqual([{ name: "CC1", branch: "cc1-foundation" }, { name: "CC2", branch: "cc2-next" }]);
    expect(buildsIn("nothing")).toEqual([]);
  });
  it("what is read lands in its own tables, apart from the stand-in's", async () => {
    const { get, asked } = web();
    await pullProject({ name: "Command Center", repo: "command-center" }, get, now());
    expect(getDb().prepare("SELECT branch, message FROM github_commits ORDER BY sha").all()).toEqual([{ branch: "main", message: "[Merge] CC1 (done)" }, { branch: "cc2-next", message: "CC2 start" }]);
    expect(asked.every((p) => p.startsWith("/repos/jsbishop14-art/command-center"))).toBe(true);
  });
  it("a refused token or a hidden repo says so in words", async () => {
    const P = { name: "Command Center", repo: "command-center" };
    const at = "/repos/jsbishop14-art/command-center";
    await expect(pullProject(P, web({ [at]: { status: 401, body: "" } }).get, now())).rejects.toThrow("turned down the token");
    await expect(pullProject(P, web({ [at]: { status: 404, body: "" } }).get, now())).rejects.toThrow("cannot see Command Center's repo");
  });
  it("anywhere but the installed copy with live GitHub, nothing is asked", async () => {
    setSecret("github_token", "invented", "test");
    const { get, asked } = web();
    expect((await pullGitHub(now(), get)).size).toBe(0);
    expect(asked).toEqual([]);
  });
});
