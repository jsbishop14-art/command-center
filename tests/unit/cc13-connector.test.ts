import { beforeEach, describe, expect, it } from "vitest";
import fs from "node:fs";
import path from "node:path";
import { useTempDb, TEST_SECRET_KEY } from "./helpers";
import { getDb } from "../../src/lib/db";
import { runMigrations } from "../../src/lib/migrations";
import { FEATURES, featureOn, listFeatures, setSwitch, switchOn } from "../../src/lib/assistant/features";
import { listAssistantProblems } from "../../src/lib/assistant/problems";
import { addNeedsYou, listNeedsYou } from "../../src/lib/needs/store";
import { getSecret, listSecretStatus, setSecret } from "../../src/lib/secrets";
import { checkTools, dailyToolCheck, readTool, resetDailyCheckForTest, testConnection, writeTool, type Approval } from "../../src/lib/ezconnector/client";
import { accessToken, disconnect, finishSignIn, hasTokens, startSignIn } from "../../src/lib/ezconnector/oauth";
import { connectorStatus, toolCheck } from "../../src/lib/ezconnector/state";
import { resetStub, stub, stubApprove } from "../../src/lib/ezconnector/stub";
import { TOOLS, type ReadTool, type WriteTool } from "../../src/lib/ezconnector/tools";
import { EZB_MCP_URL, ezFetch } from "../../src/lib/ezconnector/transport";

// CC13 check 6, against the stand-in for EZ Binder's connector. No outside call.

const BACK = "http://127.0.0.1:3190/api/auth/ezbinder/callback";

async function connect() {
  const url = stubApprove(await startSignIn(BACK, "josh"));
  await finishSignIn(new URL(url).searchParams);
}
const editTokens = (change: (t: Record<string, unknown>) => void) => {
  const t = JSON.parse(getSecret("ezc_tokens")!) as Record<string, unknown>;
  change(t);
  setSecret("ezc_tokens", JSON.stringify(t), "test");
};

beforeEach(() => {
  process.env.CC_SECRET_KEY = TEST_SECRET_KEY;
  delete process.env.CC_INSTALLED;
  useTempDb();
  runMigrations(getDb());
  resetStub();
  resetDailyCheckForTest();
  setSwitch("ez_connector", true);
});

describe("connect", () => {
  it("finds the sign-in server, registers once, signs in with PKCE and reads the job list", async () => {
    const url = new URL(await startSignIn(BACK, "josh"));
    expect(url.origin).toBe("https://auth.stub.example"); // found, not written in the code
    expect(url.searchParams.get("code_challenge_method")).toBe("S256");
    expect(url.searchParams.get("resource")).toBe(EZB_MCP_URL);
    await finishSignIn(new URL(stubApprove(url.toString())).searchParams);
    expect(connectorStatus().state).toBe("connected");
    expect(await testConnection()).toBe("Connected. EZ Binder lists 2 jobs.");
    await connect();
    expect(stub().requests.filter((r) => r.endsWith("/register")).length).toBe(1);
  });

  it("reads an answer sent as an event stream too", async () => {
    stub().sse = true;
    await connect();
    expect(await testConnection()).toContain("2 jobs");
  });

  it("keeps the client and tokens only in the secret store, out of the Keys list", async () => {
    await connect();
    const token = JSON.parse(getSecret("ezc_tokens")!).access as string;
    const everything = ["app_settings", "needs_you", "assistant_problems"].map((t) => JSON.stringify(getDb().prepare(`SELECT * FROM ${t}`).all())).join();
    expect(everything).not.toContain(token);
    expect(JSON.stringify(getDb().prepare("SELECT * FROM secrets").all())).not.toContain(token); // sealed
    expect(JSON.stringify(listSecretStatus())).not.toContain("ezc_");
  });

  it("a refused sign-in says so and leaves everything off", async () => {
    stub().refuseToken = true;
    await expect(connect()).rejects.toThrow("refused the sign-in");
    expect(connectorStatus()).toMatchObject({ state: "refused" });
    expect(connectorStatus().detail).toContain("Everything that uses EZ Binder stays off");
    expect(hasTokens()).toBe(false);
    await expect(testConnection()).rejects.toThrow("not connected");

    resetStub().refuseRegister = true;
    getDb().prepare("DELETE FROM secrets").run();
    await expect(startSignIn(BACK, "josh")).rejects.toThrow("refused to register");
  });

  it("a reply that was not started here, or is used twice, is refused", async () => {
    await expect(finishSignIn(new URLSearchParams({ code: "x", state: "y" }))).rejects.toThrow("not started here");
    const url = new URL(stubApprove(await startSignIn(BACK, "josh"))).searchParams;
    await finishSignIn(url);
    await expect(finishSignIn(url)).rejects.toThrow("not started here");
    expect(connectorStatus().state).toBe("connected"); // the good sign-in is untouched
  });

  it("disconnect forgets the sign-in and clears what it raised", async () => {
    await connect();
    disconnect();
    expect(hasTokens()).toBe(false);
    expect(connectorStatus().state).toBe("not_connected");
  });
});

describe("refresh and expired tokens", () => {
  it("renews before expiry, once, however many ask at the same time", async () => {
    await connect();
    editTokens((t) => (t.expiresAt = Date.now() + 4 * 60_000));
    const old = JSON.parse(getSecret("ezc_tokens")!).access;
    const got = await Promise.all([accessToken(), accessToken(), accessToken()]);
    expect(new Set(got).size).toBe(1);
    expect(got[0]).not.toBe(old);
    expect(stub().requests.filter((r) => r.endsWith("/token")).length).toBe(2); // sign-in and one renewal
  });

  it("a token EZ Binder turns down is renewed and the read is tried once more", async () => {
    await connect();
    stub().access.clear();
    expect(await testConnection()).toContain("2 jobs");
    expect(stub().calls.length).toBe(1);
  });

  it("a failed renewal raises a Problem and one Needs you item with Reconnect; both clear on reconnect", async () => {
    await connect();
    stub().access.clear();
    stub().refuseToken = true;
    await expect(testConnection()).rejects.toThrow("sign-in ended");
    await expect(testConnection()).rejects.toThrow("sign-in ended"); // twice: still one of each
    expect(connectorStatus().state).toBe("reconnect");
    expect(listAssistantProblems().map((p) => [p.key, p.linkLabel])).toEqual([["ezbinder:sign-in", "Reconnect"]]);
    const items = listNeedsYou("josh");
    expect(items.map((i) => i.actions[0].label)).toEqual(["Reconnect"]);
    stub().refuseToken = false;
    await connect();
    expect(listAssistantProblems()).toEqual([]);
    expect(listNeedsYou("josh")).toEqual([]);
  });
});

describe("tools", () => {
  it("the same tools raise nothing", async () => {
    await connect();
    expect(await checkTools()).toMatchObject({ blocked: [], lineItem: false });
    expect(listAssistantProblems()).toEqual([]);
  });

  it("a changed or missing tool raises a Problem naming it and holds only the features that use it", async () => {
    await connect();
    stub().tools.find((t) => t.name === "list_projects")!.inputSchema.required = ["company_id"];
    stub().tools = stub().tools.filter((t) => t.name !== "list_estimates");
    expect((await checkTools()).blocked.sort()).toEqual(["list_estimates", "list_projects"]);
    expect(listAssistantProblems().map((p) => p.key).sort()).toEqual(["ezbinder:tool:list_estimates", "ezbinder:tool:list_projects"]);
    expect(listAssistantProblems().find((p) => p.key.endsWith("list_projects"))!.reason).toContain("company_id");

    const held = listFeatures().filter((f) => f.held).map((f) => f.key).sort();
    const users = FEATURES.filter((f) => f.tools?.some((t) => t === "list_projects" || t === "list_estimates")).map((f) => f.key).sort();
    expect(held).toEqual(users);
    expect([switchOn("ez_connector"), featureOn("ez_connector")]).toEqual([true, false]);
    await expect(readTool("list_projects")).rejects.toThrow("changed list_projects");
    expect(await readTool("list_open_receivables")).toEqual({ ok: true }); // the rest still work

    const fixed = stub();
    fixed.tools.find((t) => t.name === "list_projects")!.inputSchema.required = [];
    fixed.tools.push({ name: "list_estimates", inputSchema: { type: "object", required: [], properties: {} } });
    await checkTools();
    expect(listAssistantProblems()).toEqual([]);
    expect(featureOn("ez_connector")).toBe(true);
  });

  it("line_item_id is detected", async () => {
    await connect();
    stub().tools.find((t) => t.name === "create_expense")!.inputSchema.properties.line_item_id = { type: "string" };
    await checkTools();
    expect(toolCheck().lineItem).toBe(true);
  });

  it("the check runs once a day, and not at all with the switch off", async () => {
    await connect();
    const day = new Date();
    expect(await dailyToolCheck(day)).toBe(true);
    expect(await dailyToolCheck(day)).toBe(false);
    const tomorrow = new Date(day.getTime() + 25 * 3_600_000);
    setSwitch("ez_connector", false);
    expect(await dailyToolCheck(tomorrow)).toBe(false);
    setSwitch("ez_connector", true);
    expect(await dailyToolCheck(tomorrow)).toBe(true);
  });

  it("a tool outside the list never leaves the app", async () => {
    await connect();
    const before = stub().requests.length;
    for (const name of ["refund_payment", "send_estimate", "delete_project", "award_bid", "constructor", ""]) {
      await expect(readTool(name as ReadTool)).rejects.toThrow("not on Command Center's list");
    }
    expect(stub().requests.length).toBe(before);
    expect(Object.keys(TOOLS).filter((t) => /refund|award|send|delete/.test(t))).toEqual([]);
  });

  it("a write needs an approval tied to an item; repeats and invites are never sent", async () => {
    await connect();
    const itemId = addNeedsYou({ source: "t", sourceLabel: "T", ref: "1", title: "Add punch item" }).item.id;
    const yes: Approval = { kind: "item", itemId, by: "josh" };
    const args = { project_id: "p", title: "Fix gate" };
    const before = stub().requests.length;
    await expect(readTool("add_punch_item" as ReadTool, args)).rejects.toThrow("needs an approval");
    await expect(writeTool("add_punch_item", args, { ...yes, itemId: 999 })).rejects.toThrow("not tied to an item");
    await expect(writeTool("add_punch_item", args, { kind: "confirmed-delivery", itemId })).rejects.toThrow("not approved");
    await expect(writeTool("add_punch_item", { ...args, confirm_repeat: true }, yes)).rejects.toThrow("never sent");
    await expect(writeTool("add_punch_item", { project_id: "p" }, yes)).rejects.toThrow("needs title");
    await expect(writeTool("approve_prepared_payment", { prepared_payment_id: "x", person_said: "  " }, yes)).rejects.toThrow("own words");
    const visit = { title: "Delivery", day: "2027-01-05", start_time: "09:00", end_time: "10:00" };
    await expect(writeTool("create_appointment", { ...visit, send_invite: true }, yes)).rejects.toThrow("never sent");
    expect(stub().requests.length).toBe(before);
    await writeTool("add_punch_item", args, yes);
    await writeTool("create_appointment", visit, { kind: "confirmed-delivery", itemId });
    expect(stub().calls.map((c) => c.name)).toEqual(["add_punch_item", "create_appointment"]);
  });

  it("nothing is read with the switch off", async () => {
    await connect();
    setSwitch("ez_connector", false);
    await expect(readTool("list_projects")).rejects.toThrow("switched off");
  });

  it("the list matches the contract's table", () => {
    const doc = fs.readFileSync(path.resolve(__dirname, "../../docs/specs/EZ-BINDER-CONNECTOR.md"), "utf8");
    const rows = doc.split("\n").filter((l) => /^\| [a-z_]+/.test(l));
    const names = rows.flatMap((l) => l.split("|")[1].split(",").map((n) => n.trim()));
    expect(names.sort()).toEqual(Object.keys(TOOLS).sort());
    for (const l of rows) {
      const [, name, input] = l.split("|").map((c) => c.trim());
      const def = TOOLS[name as WriteTool];
      if (!def?.required) continue;
      expect([...input.matchAll(/\*\*(\w+)\*\*/g)].map((m) => m[1]).sort(), name).toEqual([...def.required].sort());
    }
  });

  it("only one file talks to it, always encrypted", async () => {
    await expect(ezFetch("http://ezcontractorbinder.com/api/mcp")).rejects.toThrow("https");
    const root = path.resolve(__dirname, "../../src");
    const users = (fs.readdirSync(root, { recursive: true }) as string[])
      .filter((f) => /\.tsx?$/.test(f))
      .filter((f) => /\bezFetch\b|api\/mcp/.test(fs.readFileSync(path.join(root, f), "utf8")));
    expect(users.sort()).toEqual(["client", "oauth", "stub", "transport"].map((f) => `lib/ezconnector/${f}.ts`));
  });
});
