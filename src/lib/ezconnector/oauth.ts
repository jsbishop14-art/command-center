import { createHash, randomBytes } from "node:crypto";
import { deleteSecret, getSecret, setSecret } from "@/lib/secrets";
import { nowEastern } from "@/lib/kanban/time";
import { clearProblem, clearProblemsWithPrefix, raiseProblem } from "@/lib/assistant/problems";
import { addNeedsYou, settleNeedsYou } from "@/lib/needs/store";
import { EZB_MCP_URL, ezFetch } from "./transport";
import { setConnectorStatus, setToolCheck } from "./state";

// Signing Command Center in to EZ Binder's connector (EZ-BINDER-CONNECTOR.md, "Connection"): find
// the sign-in server, register this app once, send Josh to sign in (PKCE), keep the tokens in the
// secret store and renew them before they expire. No Claude and no tokens of that kind.

export class SignInError extends Error {}

const CLIENT = "ezc_client";
const PENDING = "ezc_pending";
const TOKENS = "ezc_tokens";
const PENDING_MS = 15 * 60_000;
const RENEW_EARLY_MS = 5 * 60_000;
export const CONNECT_HREF = "/api/auth/ezbinder/start";
export const PROBLEM_KEY = "ezbinder:sign-in";
const NEEDS_SOURCE = "ez-connector";

type Endpoints = { issuer: string; authorize: string; token: string; register: string; resource: string };
type Client = { clientId: string; clientSecret: string | null; redirectUri: string; issuer: string };
type Pending = { state: string; verifier: string; redirectUri: string; startedAt: number; endpoints: Endpoints };
type Tokens = { access: string; refresh: string | null; expiresAt: number | null; endpoints: Endpoints; client: Client };

function readSecret<T>(name: string): T | null {
  const raw = getSecret(name);
  return raw ? (JSON.parse(raw) as T) : null;
}

async function getJson(url: string, what: string): Promise<Record<string, unknown>> {
  let res: Response;
  try {
    res = await ezFetch(url, { headers: { Accept: "application/json" } });
  } catch {
    throw new SignInError(`EZ Binder did not answer when asked for ${what}. Try again in a few minutes.`);
  }
  if (!res.ok) throw new SignInError(`EZ Binder did not give ${what} (error ${res.status}).`);
  try {
    return (await res.json()) as Record<string, unknown>;
  } catch {
    throw new SignInError(`EZ Binder's answer for ${what} could not be read.`);
  }
}

function httpsUrl(v: unknown, what: string): string {
  if (typeof v !== "string" || !URL.canParse(v) || new URL(v).protocol !== "https:") {
    throw new SignInError(`EZ Binder did not give a usable address for ${what}.`);
  }
  return v;
}

// Read at every connect; the sign-in server's address is never written into the code.
export async function discover(): Promise<Endpoints> {
  const origin = new URL(EZB_MCP_URL).origin;
  const res = await getJson(`${origin}/.well-known/oauth-protected-resource`, "its sign-in details");
  const servers = res.authorization_servers;
  const issuer = httpsUrl(Array.isArray(servers) ? servers[0] : undefined, "the sign-in server");
  const u = new URL(issuer);
  const tail = u.pathname === "/" ? "" : u.pathname.replace(/\/$/, "");
  const meta = await getJson(`${u.origin}/.well-known/oauth-authorization-server${tail}`, "its sign-in server details");
  if (typeof meta.issuer !== "string" || meta.issuer.replace(/\/$/, "") !== issuer.replace(/\/$/, "")) {
    throw new SignInError("EZ Binder's sign-in server gave a different name than expected, so sign-in was stopped.");
  }
  return {
    issuer,
    authorize: httpsUrl(meta.authorization_endpoint, "sign-in"),
    token: httpsUrl(meta.token_endpoint, "sign-in tokens"),
    register: httpsUrl(meta.registration_endpoint, "registering this app"),
    resource: typeof res.resource === "string" ? res.resource : EZB_MCP_URL,
  };
}

// Register once. Done again only if the sign-in server or this app's own address changed, because a
// registration is tied to both.
async function getClient(e: Endpoints, redirectUri: string): Promise<Client> {
  const saved = readSecret<Client>(CLIENT);
  if (saved && saved.issuer === e.issuer && saved.redirectUri === redirectUri) return saved;
  let res: Response;
  try {
    res = await ezFetch(e.register, {
      method: "POST",
      headers: { "Content-Type": "application/json", Accept: "application/json" },
      body: JSON.stringify({
        client_name: "Command Center",
        redirect_uris: [redirectUri],
        grant_types: ["authorization_code", "refresh_token"],
        response_types: ["code"],
        token_endpoint_auth_method: "none",
      }),
    });
  } catch {
    throw new SignInError("EZ Binder did not answer when Command Center asked to register. Try again in a few minutes.");
  }
  const body = (await res.json().catch(() => ({}))) as Record<string, unknown>;
  if (!res.ok || typeof body.client_id !== "string") {
    throw new SignInError(`EZ Binder refused to register Command Center (error ${res.status}).`);
  }
  const client: Client = {
    clientId: body.client_id,
    clientSecret: typeof body.client_secret === "string" ? body.client_secret : null,
    redirectUri,
    issuer: e.issuer,
  };
  setSecret(CLIENT, JSON.stringify(client), "app");
  return client;
}

// Connect: returns EZ Binder's sign-in page to send the browser to.
export async function startSignIn(redirectUri: string, by: string): Promise<string> {
  try {
    const endpoints = await discover();
    const client = await getClient(endpoints, redirectUri);
    const verifier = randomBytes(32).toString("base64url");
    const state = randomBytes(24).toString("base64url");
    const pending: Pending = { state, verifier, redirectUri, startedAt: Date.now(), endpoints };
    setSecret(PENDING, JSON.stringify(pending), by);
    const url = new URL(endpoints.authorize);
    for (const [k, v] of Object.entries({
      response_type: "code",
      client_id: client.clientId,
      redirect_uri: redirectUri,
      state,
      code_challenge: createHash("sha256").update(verifier).digest("base64url"),
      code_challenge_method: "S256",
      resource: endpoints.resource,
    })) {
      url.searchParams.set(k, v);
    }
    return url.toString();
  } catch (e) {
    if (e instanceof SignInError) refuse(e.message);
    throw e;
  }
}

function refuse(detail: string): void {
  if (getSecret(TOKENS)) return; // an earlier sign-in still works; leave it alone
  setConnectorStatus("refused", `${detail} Everything that uses EZ Binder stays off.`, nowEastern());
}

// The browser came back from EZ Binder. Finishes sign-in and stores the tokens.
export async function finishSignIn(params: URLSearchParams): Promise<void> {
  const pending = readSecret<Pending>(PENDING);
  try {
    if (!pending || params.get("state") !== pending.state || Date.now() - pending.startedAt > PENDING_MS) {
      throw new SignInError("That sign-in was not started here or took too long. Press Connect again.");
    }
    deleteSecret(PENDING); // good for one use
    if (params.get("error") || !params.get("code")) throw new SignInError("EZ Binder refused the sign-in.");
    const client = readSecret<Client>(CLIENT);
    if (!client) throw new SignInError("The sign-in could not be finished. Press Connect again.");
    const r = await tokenRequest(pending.endpoints, client, {
      grant_type: "authorization_code",
      code: params.get("code")!,
      redirect_uri: pending.redirectUri,
      code_verifier: pending.verifier,
      resource: pending.endpoints.resource,
    });
    if (!r.ok) {
      throw new SignInError(r.status ? `EZ Binder refused the sign-in (error ${r.status}).` : "EZ Binder did not answer. Press Connect again.");
    }
    saveTokens(r.body, pending.endpoints, client, null);
    markConnected();
  } catch (e) {
    if (e instanceof SignInError) refuse(e.message);
    throw e;
  }
}

type TokenAnswer = { ok: true; body: Record<string, unknown> } | { ok: false; status: number };

async function tokenRequest(e: Endpoints, client: Client, fields: Record<string, string>): Promise<TokenAnswer> {
  const body = new URLSearchParams({ ...fields, client_id: client.clientId });
  if (client.clientSecret) body.set("client_secret", client.clientSecret);
  try {
    const res = await ezFetch(e.token, {
      method: "POST",
      headers: { "Content-Type": "application/x-www-form-urlencoded", Accept: "application/json" },
      body: body.toString(),
    });
    if (!res.ok) return { ok: false, status: res.status };
    const json = (await res.json()) as Record<string, unknown>;
    return typeof json.access_token === "string" ? { ok: true, body: json } : { ok: false, status: res.status };
  } catch {
    return { ok: false, status: 0 };
  }
}

function saveTokens(body: Record<string, unknown>, endpoints: Endpoints, client: Client, oldRefresh: string | null): Tokens {
  const t: Tokens = {
    access: body.access_token as string,
    refresh: typeof body.refresh_token === "string" ? body.refresh_token : oldRefresh,
    expiresAt: typeof body.expires_in === "number" ? Date.now() + body.expires_in * 1000 : null,
    endpoints,
    client,
  };
  setSecret(TOKENS, JSON.stringify(t), "app");
  return t;
}

function markConnected(): void {
  const at = nowEastern();
  setConnectorStatus("connected", "", at);
  clearProblem(PROBLEM_KEY);
  settleNeedsYou(NEEDS_SOURCE, "reconnect", at);
}

export function hasTokens(): boolean {
  return getSecret(TOKENS) !== null;
}

// EZ Binder rotates refresh tokens, so two renewals at once would cancel each other out. All callers
// share the one in progress.
const g = globalThis as unknown as { __ccEzcRenew?: Promise<string> };

// A working access token, renewed first when it is about to expire. `rejected` is a token EZ Binder
// just turned down, whatever its expiry said.
export async function accessToken(rejected?: string): Promise<string> {
  const t = readSecret<Tokens>(TOKENS);
  if (!t) throw new SignInError("EZ Binder is not connected.");
  const fresh = t.expiresAt === null || t.expiresAt - Date.now() > RENEW_EARLY_MS;
  if (fresh && t.access !== rejected) return t.access;
  g.__ccEzcRenew ??= renew(t).finally(() => {
    g.__ccEzcRenew = undefined;
  });
  return g.__ccEzcRenew;
}

async function renew(t: Tokens): Promise<string> {
  const r: TokenAnswer = t.refresh
    ? await tokenRequest(t.endpoints, t.client, { grant_type: "refresh_token", refresh_token: t.refresh, resource: t.endpoints.resource })
    : { ok: false, status: 401 };
  if (r.ok) {
    const next = saveTokens(r.body, t.endpoints, t.client, t.refresh);
    markConnected();
    return next.access;
  }
  const reason = r.status === 0 || r.status >= 500 ? "EZ Binder did not answer when its sign-in was due for renewal." : "EZ Binder's sign-in ended.";
  const at = nowEastern();
  setConnectorStatus("reconnect", reason, at);
  raiseProblem({ key: PROBLEM_KEY, label: "EZ Binder", reason: `${reason} Nothing is read from EZ Binder until you reconnect.`, linkHref: CONNECT_HREF, linkLabel: "Reconnect", at });
  addNeedsYou({
    source: NEEDS_SOURCE,
    sourceLabel: "EZ Binder",
    ref: "reconnect",
    title: "Reconnect EZ Binder",
    detail: `${reason} Press Reconnect and sign in again.`,
    actions: [{ kind: "link", label: "Reconnect", href: CONNECT_HREF }],
    at,
  });
  throw new SignInError(reason);
}

// Disconnect: forget the tokens and everything raised about them. The registration is kept, since
// this app registers only once.
export function disconnect(): void {
  deleteSecret(TOKENS);
  deleteSecret(PENDING);
  const at = nowEastern();
  setConnectorStatus("not_connected", "", at);
  setToolCheck({ checkedAt: null, blocked: [], lineItem: false });
  clearProblemsWithPrefix("ezbinder:");
  settleNeedsYou(NEEDS_SOURCE, "reconnect", at);
}
