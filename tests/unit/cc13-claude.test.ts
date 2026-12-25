import { afterEach, beforeEach, describe, expect, it } from "vitest";
import fs from "node:fs";
import { tmpdir } from "node:os";
import path from "node:path";
import { useTempDb, useTempKanban, TEST_SECRET_KEY } from "./helpers";
import { getDb } from "../../src/lib/db";
import { runMigrations } from "../../src/lib/migrations";
import { ezbSync } from "../../src/lib/ezbinder/sync";
import { createPendingNote, listPending } from "../../src/lib/kanban/pending";
import { listCards } from "../../src/lib/kanban/store";
import { askClaude, claudeArgs, claudeEnv, ClaudeError } from "../../src/lib/claude/run";
import { schemaError, type JsonSchema } from "../../src/lib/claude/schema";
import { readStream } from "../../src/lib/claude/stream";
import { modelFor, setModel } from "../../src/lib/claude/models";
import { askForCapIfDue, capState, ownUsageThisWeek, planUsage, readMeters, setWeeklyCap } from "../../src/lib/claude/usage";
import { runSync, SyncBusyError } from "../../src/lib/sync/engine";
import { acquireSyncLock, isSyncInProgress, releaseSyncLock } from "../../src/lib/sync-lock";
import { listNeedsYou } from "../../src/lib/needs/store";
import { runNeedsAction } from "../../src/lib/needs/actions";
import { listAssistantProblems } from "../../src/lib/assistant/problems";

// CC13 checks 5 and 7. A stand-in program plays the Claude command line and prints runs in the real
// shape. No real Claude call.

let dir: string;

const RESETS = Math.floor(Date.now() / 1000) + 3 * 86_400;
const USAGE = { input_tokens: 412, cache_creation_input_tokens: 5120, cache_read_input_tokens: 18033, output_tokens: 296 };
const TOTAL = 412 + 5120 + 18033 + 296;
const limits = (info: object) => ({ type: "rate_limit_event", rate_limit_info: { status: "allowed", ...info }, session_id: "s" });
const WEEK = limits({ rateLimitType: "seven_day", utilization: 0.374, resetsAt: RESETS });
const result = (reply: unknown, over: object = {}) => ({
  type: "result", subtype: "success", is_error: false, duration_ms: 2100, num_turns: 1, result: "", structured_output: reply, usage: USAGE, ...over,
});
const recorded = (...lines: object[]) =>
  [{ type: "system", subtype: "init", tools: [], mcp_servers: [], model: "claude-haiku" }, { type: "assistant", message: { content: [], usage: { input_tokens: 1, output_tokens: 1 } } }, ...lines]
    .map((l) => JSON.stringify(l))
    .join("\n") + "\n";

// Each run prints the next reply in turn (the last one repeats) and records its arguments and names.
function fakeClaude(replies: string[], body = ""): void {
  for (const f of fs.readdirSync(dir)) if (f.startsWith("reply-")) fs.rmSync(path.join(dir, f));
  replies.forEach((r, i) => fs.writeFileSync(path.join(dir, `reply-${i + 1}`), r));
  const bin = path.join(dir, "fake-claude");
  fs.writeFileSync(
    bin,
    `#!/bin/sh
echo x >> "${dir}/runs"
n=$(wc -l < "${dir}/runs" | tr -d ' ')
for a in "$@"; do printf '%s\\n' "$a"; done > "${dir}/args"
env | sed 's/=.*//' > "${dir}/env"
pwd > "${dir}/cwd"; ls -A | wc -l | tr -d ' ' > "${dir}/files"
if read -r line; then echo open > "${dir}/stdin"; else echo closed > "${dir}/stdin"; fi
${body}
[ -f "${dir}/reply-$n" ] || n=${replies.length}
cat "${dir}/reply-$n"
`,
    { mode: 0o755 },
  );
  process.env.CC_CLAUDE_BIN = bin;
  process.env.CC_LIVE_AI = "1";
}
const seen = (f: string) => fs.readFileSync(path.join(dir, f), "utf8").trim();
const runs = () => (fs.existsSync(path.join(dir, "runs")) ? seen("runs").split("\n").length : 0);

const SCHEMA: JsonSchema = { type: "object", properties: { ok: { type: "boolean" } }, required: ["ok"], additionalProperties: false };
const ask = (over = {}) =>
  askClaude<{ ok: boolean }>({ feature: "sync_inbox", startedBy: "sync", job: "sorting", instructions: "Sort.", input: { text: "PRIVATE WORDS" }, schema: SCHEMA, ...over });

beforeEach(() => {
  dir = fs.mkdtempSync(path.join(tmpdir(), "cc-fake-claude-"));
  process.env.CC_SECRET_KEY = TEST_SECRET_KEY;
  useTempDb();
  useTempKanban();
  runMigrations(getDb());
});
afterEach(() => {
  delete process.env.CC_LIVE_AI;
  delete process.env.CC_CLAUDE_BIN;
  delete process.env.ANTHROPIC_API_KEY;
});

describe("meters (check 5)", () => {
  it("match a recorded run to the token, by feature, and the plan is kept apart", async () => {
    fakeClaude([recorded(WEEK, result({ ok: true }))]);
    expect((await ask()).tokens).toBe(TOTAL);
    await ask({ feature: "sync_kanban" });
    await ask({ feature: "sync_kanban" });
    const m = readMeters();
    expect(m.own.tokens).toBe(TOTAL * 3);
    expect(m.own.byFeature.map((f) => [f.feature, f.tokens])).toEqual([["sync_kanban", TOTAL * 2], ["sync_inbox", TOTAL]]);
    expect(m.plan.pct).toBe(37.4);
    expect(Math.floor(new Date(m.plan.resetsAt!).getTime() / 1000)).toBe(RESETS);
    expect(m.plan.readAt).not.toBeNull();
    expect(getDb().prepare("SELECT input_tokens i, output_tokens o, cache_creation_tokens c, cache_read_tokens r FROM claude_calls LIMIT 1").get()).toEqual({ i: 412, o: 296, c: 5120, r: 18033 });
  });

  it("a missing field is not read: never zero, never a guess", async () => {
    const { cache_read_input_tokens: _gone, ...partial } = USAGE;
    fakeClaude([recorded(limits({ rateLimitType: "seven_day", resetsAt: RESETS }), result({ ok: true }, { usage: partial }))]);
    expect((await ask()).tokens).toBeNull();
    const m = readMeters();
    expect(m.own).toMatchObject({ tokens: null, runs: 1, notRead: 1 });
    expect(m.plan.pct).toBeNull();
    expect(m.plan.resetsAt).not.toBeNull();
  });

  it("nothing about the week, the 5-hour window, or a unit that is unclear: not read", () => {
    const plan = (...l: object[]) => readStream(recorded(...l, result({}))).plan;
    expect(plan()).toBeNull();
    expect(plan(limits({ rateLimitType: "five_hour", utilization: 0.9 }))).toBeNull();
    expect(plan(limits({ rateLimitType: "seven_day", utilization: 37 }))!.pct).toBeNull();
    expect(planUsage()).toEqual({ pct: null, resetsAt: null, readAt: null });
  });

  it("the plan reading is not read again once its week is over", async () => {
    fakeClaude([recorded(WEEK, result({ ok: true }))]);
    await ask();
    expect(planUsage(new Date((RESETS + 60) * 1000)).pct).toBeNull();
  });

  it("the stub's made-up tokens never reach the meter", async () => {
    await ezbSync({ at: "2026-11-19T09:00:00-05:00" });
    expect((await runSync({ items: ["kanban"], by: "josh" })).totalTokens).toBeGreaterThan(0);
    expect(ownUsageThisWeek()).toMatchObject({ tokens: 0, runs: 0 });
  });
});

describe("weekly cap (check 5)", () => {
  it("stops Claude calls and nothing else, says so once, and an override lasts until the reset", async () => {
    await ezbSync({ at: "2026-11-19T09:00:00-05:00" });
    fakeClaude([recorded(result({ decisions: [] }))]);
    setWeeklyCap("20,000");
    await ask({ schema: { type: "object" } });
    expect(capState().reached).toBe(true);

    const before = runs();
    createPendingNote({ via: "email", text: "A note", at: "2026-11-19T10:00:00-05:00" });
    const run = await runSync({ by: "josh" });
    expect(runs()).toBe(before); // Claude was not started
    expect(run.failed.map((f) => f.item)).toEqual(["inbox", "kanban", "schedule"]);
    expect(run.failed[0].reason).toContain("weekly Claude cap");
    expect(listPending().length).toBe(1); // the note is still there, and notes still arrive
    await expect(ask()).rejects.toMatchObject({ kind: "cap" });

    const items = listNeedsYou("josh");
    expect(items.map((i) => i.source)).toEqual(["claude-cap"]); // four refusals, one item
    runNeedsAction(items[0].id, "claude-cap-override", "josh");
    expect(listNeedsYou("josh")).toEqual([]);
    const s = capState();
    expect(s.reached).toBe(false);
    await ask({ schema: { type: "object" } });
    expect(capState(new Date(new Date(s.overrideUntil!).getTime() - 60_000)).overrideUntil).not.toBeNull();
    expect(capState(new Date(new Date(s.overrideUntil!).getTime() + 60_000)).overrideUntil).toBeNull();
  });

  it("empty means no cap, and only whole numbers are taken", async () => {
    fakeClaude([recorded(result({ ok: true }))]);
    await ask();
    expect(capState()).toMatchObject({ cap: null, reached: false });
    for (const bad of ["0", "-5", "1.5", "lots"]) expect(() => setWeeklyCap(bad)).toThrow("whole number");
  });

  it("asks for a cap once, one month after the first real run, with the real use", async () => {
    expect(askForCapIfDue()).toBe(false); // no run yet
    fakeClaude([recorded(result({ ok: true }))]);
    await ask();
    const days = (n: number) => new Date(Date.now() + n * 86_400_000);
    expect(askForCapIfDue(days(27))).toBe(false);
    expect(askForCapIfDue(days(32))).toBe(true);
    expect(askForCapIfDue(days(33))).toBe(false);
    expect(listNeedsYou("josh", days(33)).map((i) => i.source)).toEqual(["claude-cap-ask"]);
  });
});

describe("how Claude is started (spec section 3)", () => {
  it("signed in to the plan, no key, closed input, no tools, connections, settings or saved session", async () => {
    process.env.ANTHROPIC_API_KEY = "sk-should-not-pass";
    fakeClaude([recorded(result({ ok: true }))]);
    await ask();
    const args = seen("args").split("\n");
    for (const a of ["--no-session-persistence", "--strict-mcp-config", "--safe-mode", "--json-schema", "stream-json"]) expect(args).toContain(a);
    const full = claudeArgs("haiku", "p", SCHEMA);
    expect(full[full.indexOf("--tools") + 1]).toBe("");
    expect(full[full.indexOf("--setting-sources") + 1]).toBe("");
    expect(full).not.toContain("--bare"); // it would drop the plan sign-in
    expect(args[args.indexOf("--model") + 1]).toBe("haiku");
    const env = seen("env").split("\n");
    expect(env).not.toContain("ANTHROPIC_API_KEY");
    expect(env).not.toContain("CC_SECRET_KEY");
    expect(seen("stdin")).toBe("closed");
    expect(seen("files")).toBe("0");
    expect(fs.existsSync(seen("cwd"))).toBe(false); // its folder is removed
    expect(Object.keys(claudeEnv({ HOME: "/h", ANTHROPIC_AUTH_TOKEN: "x", ANTHROPIC_BASE_URL: "y" } as unknown as NodeJS.ProcessEnv))).not.toContain("ANTHROPIC_AUTH_TOKEN");
  });

  it("an invalid reply is asked for once more, then becomes a Problem that quotes nothing", async () => {
    fakeClaude([recorded(result({ ok: "PRIVATE WORDS" })), recorded(result({ ok: true }))]);
    const a = await ask();
    expect(a.value).toEqual({ ok: true });
    expect(a.tokens).toBe(TOTAL * 2); // both runs count
    expect(listAssistantProblems()).toEqual([]);

    fs.rmSync(path.join(dir, "runs"));
    fakeClaude([recorded(result({ ok: "PRIVATE WORDS" }))]);
    const e = await ask().catch((x) => x as ClaudeError);
    expect(e).toMatchObject({ kind: "invalid" });
    expect(runs()).toBe(2);
    const p = listAssistantProblems();
    expect(p.map((x) => x.key)).toEqual(["claude:sync_inbox"]);
    expect(JSON.stringify(p) + (e as Error).message).not.toContain("PRIVATE");
  });

  it("an invalid reply applies nothing: no card, and the item is listed as failed", async () => {
    await ezbSync({ at: "2026-11-19T09:00:00-05:00" });
    fakeClaude([recorded(result({ decisions: [{ sourceRef: "not-sent", title: "x", stage: "next", notes: "" }] }))]);
    const run = await runSync({ items: ["kanban"], by: "josh" });
    expect(run.changes).toEqual([]);
    expect(run.failed.map((f) => f.item)).toEqual(["kanban"]);
    expect(listCards()).toEqual([]);
  });

  it("a run that fails, or takes too long, is stopped, recorded and reported", async () => {
    fakeClaude([recorded(result(null, { subtype: "error_during_execution", is_error: true }))]);
    await expect(ask()).rejects.toMatchObject({ kind: "failed" });
    fakeClaude([""], `echo $$ > "${dir}/pid"; exec sleep 30`);
    const t = Date.now();
    await expect(ask({ timeoutMs: 300 })).rejects.toMatchObject({ kind: "timeout" });
    expect(Date.now() - t).toBeLessThan(5000);
    expect(() => process.kill(Number(seen("pid")), 0)).toThrow(); // it is gone
    expect(ownUsageThisWeek().runs).toBe(2);
  });

  it("the schema check refuses what the app did not ask for, and an unknown rule", () => {
    expect(schemaError(SCHEMA, { ok: true })).toBeNull();
    expect(schemaError(SCHEMA, { ok: true, extra: 1 })).toContain("not asked for");
    expect(schemaError(SCHEMA, {})).toContain("missing");
    expect(() => schemaError({ type: "string", minLength: 2 } as unknown as JsonSchema, "x")).toThrow("Unsupported");
  });

  it("models are settings, with small ones as the default", () => {
    expect([modelFor("sorting"), modelFor("drafting")]).toEqual(["haiku", "sonnet"]);
    setModel("sorting", "sonnet");
    expect(modelFor("sorting")).toBe("sonnet");
    expect(() => setModel("sorting", "--bare")).toThrow();
    setModel("sorting", "");
    expect(modelFor("sorting")).toBe("haiku");
  });

  it("two Syncs in the same second are two runs", async () => {
    const at = "2026-11-19T10:00:00-05:00";
    const ids = [(await runSync({ by: "josh", at })).id, (await runSync({ by: "christine", at })).id];
    expect(ids).toEqual(["sync-20261119-100000", "sync-20261119-100000-2"]);
  });

  it("one Sync at a time, and a lock left by a dead process does not block", async () => {
    acquireSyncLock("x");
    await expect(runSync({ by: "josh" })).rejects.toBeInstanceOf(SyncBusyError);
    releaseSyncLock();
    expect(isSyncInProgress()).toBe(false);
    acquireSyncLock("x");
    const f = path.join(process.env.CC_KANBAN_DIR!, ".sync.lock");
    fs.writeFileSync(f, JSON.stringify({ pid: 99999999, at: new Date().toISOString() }));
    expect(isSyncInProgress()).toBe(false);
  });
});

describe("only one module starts Claude (check 7)", () => {
  const SRC = path.resolve(__dirname, "../../src");
  const SCRIPTS = path.resolve(__dirname, "../../scripts");
  const files = [SRC, SCRIPTS].flatMap((root) =>
    (fs.readdirSync(root, { recursive: true }) as string[]).filter((f) => /\.(ts|tsx|mjs|sh)$/.test(f)).map((f) => path.join(root, f)),
  );
  const rel = (f: string) => path.relative(path.dirname(SRC), f);
  const code = (f: string) => fs.readFileSync(f, "utf8").replace(/\/\*[\s\S]*?\*\//g, "").replace(/(^|\s)\/\/[^\n]*/g, "$1").replace(/^\s*#[^\n]*/gm, "");

  // Starting the command line, or reaching Claude any other way.
  const STARTS = /env\.CC_CLAUDE_BIN|(spawn|spawnSync|exec|execSync|execFile|execFileSync|fork|run)\(\s*[^)\n]*["'`/]claude["'`\s]|@anthropic-ai|api\.anthropic\.com|claude -p/;

  it("the pattern catches every way of starting it (control)", () => {
    for (const bad of ['spawn("claude", a)', "execFileSync('claude')", 'exec("/x/bin/claude -p hi")', 'import A from "@anthropic-ai/sdk"', 'fetch("https://api.anthropic.com/v1")']) {
      expect(STARTS.test(bad), bad).toBe(true);
    }
    expect(STARTS.test('import { askClaude } from "@/lib/claude/run"')).toBe(false);
  });

  it("only src/lib/claude/run.ts starts it", () => {
    expect(files.length).toBeGreaterThan(100);
    expect(files.filter((f) => STARTS.test(code(f))).map(rel)).toEqual(["src/lib/claude/run.ts"]);
  });

  it("only Sync and the sweep ask it, and only the Sync button starts Sync", () => {
    const uses = (re: RegExp) => files.filter((f) => re.test(code(f))).map(rel).sort();
    // A later build's sweep step or button adds its own file here, on purpose.
    expect(uses(/\baskClaude\b/)).toEqual(["src/lib/claude/run.ts", "src/lib/receipts/claude.ts", "src/lib/sweep/claude.ts", "src/lib/sync/claude.ts"]);
    expect(uses(/sync\/claude["']|from "\.\/claude"/).filter((f) => !/^src\/lib\/(sweep|receipts)\//.test(f))).toEqual(["src/lib/sync/engine.ts"]);
    // CC16: looking for receipts asks (in the sweep, with Sync, or from Look now), and so does Josh picking a job
    // whose line item code cannot tell.
    expect(uses(/\b(readByClaude|lineByClaude)\b/)).toEqual(["src/lib/receipts/claude.ts", "src/lib/receipts/enter.ts", "src/lib/receipts/find.ts"]);
    // CC15: the sweep asks once per run, and two buttons Josh presses ask for words.
    expect(uses(/\bsortBatch\b/)).toEqual(["src/lib/sweep/claude.ts", "src/lib/sweep/run.ts"]);
    expect(uses(/\b(writeEmailReply|writeExtraWork)\b/)).toEqual(["src/lib/sweep/claude.ts", "src/lib/sweep/replies.ts"]);
    expect(uses(/\bsweepStep\b/)).toEqual(["src/lib/assistant/sweep.ts", "src/lib/sweep/run.ts"]);
    expect(uses(/\bsweepWithSync\b/)).toEqual(["src/app/(app)/sync/actions.ts", "src/lib/assistant/sweep.ts"]);
    expect(uses(/\brunSync\b/)).toEqual(["src/app/(app)/sync/actions.ts", "src/lib/sync/engine.ts"]);
    expect(uses(/\brunSyncAction\b/)).toEqual(["src/app/(app)/sync/actions.ts", "src/components/sync/SyncButton.tsx"]);
  });
});
