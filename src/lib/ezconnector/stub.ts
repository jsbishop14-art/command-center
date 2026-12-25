import { createHash, randomBytes } from "node:crypto";
import { TOOLS } from "./tools";

// A stand-in for EZ Binder's connector, used everywhere except the installed copy. It answers the
// same requests the real one is documented to answer: discovery, registration, sign-in with PKCE,
// token renewal with rotation, and the connector messages. All data is invented. Tests change
// `stub` to act out a refusal, an expired token or a changed tool.

const SITE = "https://ezcontractorbinder.com";
const AUTH = "https://auth.stub.example"; // deliberately elsewhere: the app must discover it
const g = globalThis as unknown as { __ccEzStub?: StubState };

type StubTool = { name: string; inputSchema: { type: "object"; required: string[]; properties: Record<string, unknown> } };
type StubState = {
  refuseRegister: boolean;
  refuseToken: boolean; // turns down sign-in and renewal
  down: boolean; // no answer at all
  sse: boolean; // answer as an event stream
  expiresIn: number;
  tools: StubTool[];
  clients: Map<string, string>; // client id -> redirect address
  codes: Map<string, { challenge: string; client: string }>;
  access: Set<string>;
  refresh: Set<string>;
  calls: { name: string; args: Record<string, unknown> }[];
  requests: string[];
  people: StubPerson[]; // what search_contacts and search_subcontractors know
  team: { id: string; name: string }[]; // what get_project_team knows, for every job
};
type StubPerson = { id: string; tool: "search_contacts" | "search_subcontractors"; [field: string]: string };

function fresh(): StubState {
  return {
    refuseRegister: false,
    refuseToken: false,
    down: false,
    sse: false,
    expiresIn: 3600,
    tools: Object.entries(TOOLS).map(([name, d]) => ({
      name,
      inputSchema: { type: "object", required: [...(d.required ?? ["file_name"])], properties: {} },
    })),
    clients: new Map(),
    codes: new Map(),
    access: new Set(),
    refresh: new Set(),
    calls: [],
    requests: [],
    team: [{ id: "00000000-0000-4000-8000-0000000000d1", name: "Sample Helper" }],
    people: [
      { id: "00000000-0000-4000-8000-0000000000c1", tool: "search_contacts", contact_type: "client", first_name: "Sample", last_name: "Client", mobile: "(561) 555-0111" },
      { id: "00000000-0000-4000-8000-0000000000c2", tool: "search_contacts", contact_type: "lead", first_name: "Sample", last_name: "Lead", mobile: "561-555-0112" },
      { id: "00000000-0000-4000-8000-0000000000c3", tool: "search_subcontractors", company_name: "Sample Tile Co", phone: "5615550113" },
    ],
  };
}

export function stub(): StubState {
  return (g.__ccEzStub ??= fresh());
}
export function resetStub(): StubState {
  return (g.__ccEzStub = fresh());
}

const json = (body: unknown, status = 200, headers: Record<string, string> = {}) =>
  new Response(JSON.stringify(body), { status, headers: { "content-type": "application/json", ...headers } });

const id = () => randomBytes(8).toString("hex");

// What EZ Binder's sign-in page does once the person says yes: back to the app with a code.
export function stubApprove(authorizeUrl: string): string {
  const u = new URL(authorizeUrl);
  const q = u.searchParams;
  const back = new URL(q.get("redirect_uri")!);
  back.searchParams.set("state", q.get("state")!);
  if (stub().clients.get(q.get("client_id") ?? "") !== q.get("redirect_uri") || q.get("code_challenge_method") !== "S256") {
    back.searchParams.set("error", "access_denied");
    return back.toString();
  }
  const code = `code-${id()}`;
  stub().codes.set(code, { challenge: q.get("code_challenge")!, client: q.get("client_id")! });
  back.searchParams.set("code", code);
  return back.toString();
}

function issue(s: StubState) {
  const access = `access-${id()}`;
  const refresh = `refresh-${id()}`;
  s.access.add(access);
  s.refresh.add(refresh);
  return json({ access_token: access, refresh_token: refresh, token_type: "Bearer", expires_in: s.expiresIn });
}

export async function stubFetch(url: string, init: RequestInit = {}): Promise<Response> {
  const s = stub();
  s.requests.push(url);
  if (s.down) throw new TypeError("fetch failed");
  if (url === `${SITE}/.well-known/oauth-protected-resource`) {
    return json({ resource: `${SITE}/api/mcp`, authorization_servers: [AUTH] });
  }
  if (url === `${AUTH}/.well-known/oauth-authorization-server`) {
    return json({
      issuer: AUTH,
      authorization_endpoint: `${AUTH}/authorize`,
      token_endpoint: `${AUTH}/token`,
      registration_endpoint: `${AUTH}/register`,
      code_challenge_methods_supported: ["S256"],
    });
  }
  if (url === `${AUTH}/register`) {
    if (s.refuseRegister) return json({ error: "access_denied" }, 403);
    const clientId = `client-${id()}`;
    s.clients.set(clientId, (JSON.parse(String(init.body)) as { redirect_uris: string[] }).redirect_uris[0]);
    return json({ client_id: clientId }, 201);
  }
  if (url === `${AUTH}/token`) {
    const f = new URLSearchParams(String(init.body));
    if (s.refuseToken) return json({ error: "invalid_grant" }, 400);
    if (f.get("grant_type") === "authorization_code") {
      const c = s.codes.get(f.get("code") ?? "");
      s.codes.delete(f.get("code") ?? "");
      const hash = createHash("sha256").update(f.get("code_verifier") ?? "").digest("base64url");
      if (!c || c.client !== f.get("client_id") || c.challenge !== hash) return json({ error: "invalid_grant" }, 400);
      return issue(s);
    }
    // Each refresh token works once.
    return s.refresh.delete(f.get("refresh_token") ?? "") ? issue(s) : json({ error: "invalid_grant" }, 400);
  }
  if (url === `${SITE}/api/mcp`) return mcp(s, init);
  return json({ error: "not_found" }, 404);
}

function mcp(s: StubState, init: RequestInit): Response {
  const token = (new Headers(init.headers).get("authorization") ?? "").replace("Bearer ", "");
  if (!s.access.has(token)) return json({ error: "invalid_token" }, 401);
  const m = JSON.parse(String(init.body)) as { id?: number; method: string; params?: { name?: string; arguments?: Record<string, unknown>; cursor?: string } };
  if (m.id === undefined) return new Response(null, { status: 202 });
  const reply = (result: unknown) => {
    const body = { jsonrpc: "2.0", id: m.id, result };
    return s.sse
      ? new Response(`event: message\ndata: ${JSON.stringify(body)}\n\n`, { headers: { "content-type": "text/event-stream" } })
      : json(body, 200, { "mcp-session-id": "stub-session" });
  };
  if (m.method === "initialize") return reply({ protocolVersion: "2025-06-18", capabilities: { tools: {} }, serverInfo: { name: "stub", version: "1" } });
  if (m.method === "tools/list") {
    // Two pages, so paging is always exercised.
    const half = Math.ceil(s.tools.length / 2);
    return m.params?.cursor ? reply({ tools: s.tools.slice(half) }) : reply({ tools: s.tools.slice(0, half), nextCursor: "page-2" });
  }
  s.calls.push({ name: m.params?.name ?? "", args: m.params?.arguments ?? {} });
  const name = m.params?.name;
  const args = m.params?.arguments ?? {};
  if (name === "add_contact") {
    s.people.push({ id: `00000000-0000-4000-8000-${id().slice(0, 12)}`, tool: "search_contacts", ...(args as Record<string, string>) });
  }
  const data =
    name === "search_contacts" || name === "search_subcontractors"
      ? { results: s.people.filter((p) => p.tool === name && JSON.stringify(p).replace(/\D/g, "").includes(String(args.query).replace(/\D/g, "") || "none")) }
      : name === "get_project"
        ? { project: { id: args.project_id, client: String(args.project_id).endsWith("1") ? { id: "00000000-0000-4000-8000-0000000000c1", name: "Sample Client" } : null, line_items: [] } }
        : name === "get_project_team"
          ? { team: s.team }
        : name === "list_projects"
      ? { projects: [{ id: "00000000-0000-4000-8000-000000000001", name: "Sample Kitchen" }, { id: "00000000-0000-4000-8000-000000000002", name: "Sample Pool House" }] }
      : { ok: true };
  return reply({ content: [{ type: "text", text: JSON.stringify(data) }] });
}
