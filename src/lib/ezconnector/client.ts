import { nowEastern, todayEastern } from "@/lib/kanban/time";
import { clearProblem, raiseProblem } from "@/lib/assistant/problems";
import { featureOn, switchOn } from "@/lib/assistant/features";
import { getNeedsItem } from "@/lib/needs/store";
import { accessToken, hasTokens } from "./oauth";
import { EZB_MCP_URL, ezFetch } from "./transport";
import { blockedTools, setToolCheck, toolCheck, type ToolCheck } from "./state";
import { FORBIDDEN_ARGS, isAllowedTool, TOOLS, type ReadTool, type WriteTool } from "./tools";

// The one wrapper around EZ Binder's connector (EZ-BINDER-CONNECTOR.md, "Rules"). Command Center is
// an ordinary connector client in code: no Claude, no tokens. Reads run on a timer or a button. A
// write needs Josh's approval of that exact item. A tool that is not on the list, or that EZ Binder
// changed, is refused before anything leaves the app.

export class ConnectorError extends Error {
  // refused: EZ Binder answered and said no, so nothing was done there. Anything else after a write was
  // sent leaves it unknown. reason: EZ Binder's own words, to show as text and nothing more.
  constructor(
    message: string,
    readonly refused = false,
    readonly reason = "",
  ) {
    super(message);
  }
}

const PROTOCOL = "2025-06-18";
type Args = Record<string, unknown>;

// What Josh approved. The one exception in the contract is a delivery both sides confirmed, which
// may be added as an appointment without a separate yes.
export type Approval =
  | { kind: "item"; itemId: number; by: "josh" }
  | { kind: "confirmed-delivery"; itemId: number };

export async function readTool<T>(name: ReadTool, args: Args = {}): Promise<T> {
  guard(name, args);
  if (TOOLS[name].write) throw new ConnectorError(`${name} changes EZ Binder and needs an approval.`);
  return call<T>(name, args);
}

export async function writeTool<T>(name: WriteTool, args: Args, approval: Approval): Promise<T> {
  guard(name, args);
  if (!getNeedsItem(approval.itemId)) throw new ConnectorError(`${name} was not sent: it is not tied to an item on the Needs you list.`);
  if (approval.kind === "confirmed-delivery" ? name !== "create_appointment" : approval.by !== "josh") {
    throw new ConnectorError(`${name} was not sent: Josh has not approved it.`);
  }
  if (name === "approve_prepared_payment" && !String(args.person_said ?? "").trim()) {
    throw new ConnectorError("A payment is approved only with Josh's own words.");
  }
  return call<T>(name, args);
}

function guard(name: string, args: Args): void {
  if (!isAllowedTool(name)) throw new ConnectorError(`EZ Binder tool "${name}" is not on Command Center's list, so it was not called.`);
  if (!switchOn("ez_connector")) throw new ConnectorError("The EZ Binder connection is switched off in Settings.");
  if (blockedTools().includes(name)) throw new ConnectorError(`EZ Binder changed ${name}, so it is not used until that is checked.`);
  for (const a of FORBIDDEN_ARGS) if (a in args) throw new ConnectorError(`${a} is never sent from Command Center.`);
  for (const r of TOOLS[name].required ?? []) {
    if (args[r] === undefined || args[r] === null || args[r] === "") throw new ConnectorError(`${name} needs ${r}.`);
  }
}

// ---- Connector messages (MCP over HTTP) ----------------------------------------------------------

type Session = { token: string; id: string | null; next: number };

async function post(s: Session, message: Args): Promise<Response> {
  let res: Response;
  try {
    res = await ezFetch(EZB_MCP_URL, {
      method: "POST",
      headers: {
        Authorization: `Bearer ${s.token}`,
        "Content-Type": "application/json",
        Accept: "application/json, text/event-stream",
        "MCP-Protocol-Version": PROTOCOL,
        ...(s.id ? { "Mcp-Session-Id": s.id } : {}),
      },
      body: JSON.stringify({ jsonrpc: "2.0", ...message }),
    });
  } catch {
    throw new ConnectorError("EZ Binder did not answer.");
  }
  if (res.status === 401) throw new Unauthorized();
  if (!res.ok) throw new ConnectorError(`EZ Binder answered with an error (${res.status}).`);
  return res;
}

class Unauthorized extends Error {}

async function request(s: Session, method: string, params: Args): Promise<Args> {
  const id = s.next++;
  const res = await post(s, { id, method, params });
  s.id = res.headers.get("mcp-session-id") ?? s.id;
  const text = await res.text();
  // The answer is plain JSON, or an event stream whose `data:` lines hold JSON.
  const parts = (res.headers.get("content-type") ?? "").includes("text/event-stream")
    ? text.split(/\r?\n\r?\n/).map((ev) => ev.split(/\r?\n/).filter((l) => l.startsWith("data:")).map((l) => l.slice(5).trim()).join("\n"))
    : [text];
  for (const p of parts.filter(Boolean)) {
    let m: Args;
    try {
      m = JSON.parse(p) as Args;
    } catch {
      continue;
    }
    if (m.id !== id) continue;
    if (m.error) throw new ConnectorError("EZ Binder could not do that request.", true, String((m.error as { message?: unknown }).message ?? "").slice(0, 300));
    return (m.result ?? {}) as Args;
  }
  throw new ConnectorError("EZ Binder's answer could not be read.");
}

async function inSession<T>(work: (s: Session) => Promise<T>): Promise<T> {
  const attempt = async (token: string) => {
    const s: Session = { token, id: null, next: 1 };
    await request(s, "initialize", {
      protocolVersion: PROTOCOL,
      capabilities: {},
      clientInfo: { name: "Command Center", version: "1" },
    });
    await post(s, { method: "notifications/initialized" });
    return work(s);
  };
  const token = await accessToken();
  try {
    return await attempt(token);
  } catch (e) {
    if (!(e instanceof Unauthorized)) throw e;
  }
  // Turned down although it had not expired: renew once and try once more. Nothing was done under a
  // turned-down token, so this cannot repeat a write.
  try {
    return await attempt(await accessToken(token));
  } catch (e) {
    if (e instanceof Unauthorized) throw new ConnectorError("EZ Binder turned down the sign-in. Reconnect it in Settings.");
    throw e;
  }
}

async function call<T>(name: string, args: Args): Promise<T> {
  return inSession(async (s) => {
    const r = await request(s, "tools/call", { name, arguments: args });
    const first = (r.content as { type: string; text?: string }[] | undefined)?.find((c) => c.type === "text");
    if (r.isError) throw new ConnectorError(`EZ Binder could not do ${name}.`, true, (first?.text ?? "").slice(0, 300));
    if (r.structuredContent !== undefined) return r.structuredContent as T;
    try {
      return JSON.parse(first?.text ?? "") as T;
    } catch {
      throw new ConnectorError(`EZ Binder's answer to ${name} could not be read.`);
    }
  });
}

// ---- Checking EZ Binder's tools (on connect and once a day) -----------------------------------------

type PublishedTool = { name: string; inputSchema?: { required?: string[]; properties?: Record<string, unknown> } };

export async function checkTools(): Promise<ToolCheck> {
  const published = await inSession(async (s) => {
    const all: PublishedTool[] = [];
    let cursor: string | undefined;
    for (let page = 0; page < 20; page++) {
      const r = await request(s, "tools/list", cursor ? { cursor } : {});
      all.push(...((r.tools as PublishedTool[] | undefined) ?? []));
      cursor = typeof r.nextCursor === "string" && r.nextCursor ? r.nextCursor : undefined;
      if (!cursor) break;
    }
    return all;
  });
  const byName = new Map(published.map((t) => [t.name, t]));
  const blocked: string[] = [];
  for (const [name, def] of Object.entries(TOOLS)) {
    const t = byName.get(name);
    const now = [...(t?.inputSchema?.required ?? [])].sort().join(", ");
    const want = def.required === null ? now : [...def.required].sort().join(", ");
    const key = `ezbinder:tool:${name}`;
    if (t && now === want) {
      clearProblem(key);
      continue;
    }
    blocked.push(name);
    raiseProblem({
      key,
      label: "EZ Binder",
      reason: t
        ? `EZ Binder changed ${name}: it now needs ${now || "nothing"}, and Command Center was built for ${want || "nothing"}. Only the features that use it are off.`
        : `EZ Binder no longer offers ${name}. Only the features that use it are off.`,
    });
  }
  const check: ToolCheck = {
    checkedAt: nowEastern(),
    blocked,
    lineItem: !!byName.get("create_expense")?.inputSchema?.properties?.line_item_id,
  };
  setToolCheck(check);
  return check;
}

// Once a day while the connection is on. A failure is left for the next pass, unless the sign-in
// ended, which raises its own Problem.
let lastTryMs = 0;
export async function dailyToolCheck(now: Date = new Date()): Promise<boolean> {
  if (!switchOn("ez_connector") || !hasTokens()) return false;
  if (toolCheck().checkedAt?.slice(0, 10) === todayEastern(now)) return false;
  if (now.getTime() - lastTryMs < 30 * 60_000) return false;
  lastTryMs = now.getTime();
  try {
    await checkTools();
    return true;
  } catch {
    return false;
  }
}
export function resetDailyCheckForTest(): void {
  lastTryMs = 0;
}

// The Test button: a real read of the job list.
export async function testConnection(): Promise<string> {
  if (!featureOn("ez_connector")) throw new ConnectorError("Turn on the EZ Binder connection switch first.");
  const r = await readTool<unknown>("list_projects");
  const list = Array.isArray(r) ? r : (r as { projects?: unknown[] } | null)?.projects;
  if (!Array.isArray(list)) throw new ConnectorError("EZ Binder answered, but its job list could not be read.");
  return `Connected. EZ Binder lists ${list.length} job${list.length === 1 ? "" : "s"}.`;
}
