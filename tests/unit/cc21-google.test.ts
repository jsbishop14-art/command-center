import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { TEST_SECRET_KEY, useTempDb, useTempKanban } from "./helpers";
import { getDb } from "../../src/lib/db";
import { runMigrations } from "../../src/lib/migrations";
import { setSecret } from "../../src/lib/secrets";
import { ensureLayout } from "../../src/lib/kanban/store";
import { listAssistantProblems } from "../../src/lib/assistant/problems";
import { connectGmail, createDraft } from "../../src/lib/feeds/gmail";
import { finishConnect } from "../../src/lib/feeds/connections";
import { listFeedProblems, savePending, scopesFor, targetKey, writeBundle, type Target } from "../../src/lib/feeds/google";
import { GoogleError, reasonCodes, whyRefused } from "../../src/lib/feeds/google-why";
import { runRefresh } from "../../src/lib/feeds/refresh";
import { googleCall } from "../../src/lib/mail/api";
import { resetStubMail, stubGoogle, stubMail } from "../../src/lib/mail/stub";

// CC21 spec check 4: Google's refusals, on the live path with fetch replaced by the stand-in. The answers
// have Google's shape, with invented project numbers. Nothing leaves this Mac.

const GMAIL = { kind: "gmail" } as Target;
const WORK = { kind: "calendar", slug: "josh_work" } as Target;
const PROFILE = "https://gmail.googleapis.com/gmail/v1/users/me/profile";
const SECRET_WORDS = "project 123456789012 pat@client.example https://evil.example/enable";
const off = (service: string) => ({ error: { code: 403, message: `${service} has not been used in ${SECRET_WORDS}`, errors: [{ message: SECRET_WORDS, domain: "usageLimits", reason: "accessNotConfigured", extendedHelp: "https://console.developers.google.com" }], status: "PERMISSION_DENIED", details: [{ "@type": "type.googleapis.com/google.rpc.ErrorInfo", reason: "SERVICE_DISABLED", domain: "googleapis.com", metadata: { service, consumer: "projects/123456789012" } }] } });
const scope = { error: { code: 403, message: `Request had insufficient authentication scopes. ${SECRET_WORDS}`, errors: [{ message: "Insufficient Permission", domain: "global", reason: "insufficientPermissions" }], status: "PERMISSION_DENIED", details: [{ "@type": "type.googleapis.com/google.rpc.ErrorInfo", reason: "ACCESS_TOKEN_SCOPE_INSUFFICIENT" }] } };
const odd = { error: { code: 403, message: SECRET_WORDS, errors: [{ reason: "somethingNewFromGoogle" }], status: "PERMISSION_DENIED" } };
let token: { status: number; body: unknown } | null;

beforeEach(() => {
  process.env.CC_SECRET_KEY = TEST_SECRET_KEY;
  delete process.env.CC_STUB_GOOGLE;
  useTempDb();
  useTempKanban();
  runMigrations(getDb());
  ensureLayout();
  process.env.CC_LIVE_FEEDS = "1";
  setSecret("google_oauth_client_id", "invented", "test");
  setSecret("google_oauth_client_secret", "invented", "test");
  for (const t of [GMAIL, WORK, { kind: "permits" }] as Target[]) writeBundle(t, { accessToken: targetKey(t), refreshToken: "r", expiry: "2099-01-01T00:00:00Z", scope: scopesFor(t).join(" "), account: "" }, "test");
  resetStubMail();
  token = null;
  vi.stubGlobal("fetch", async (url: string, init: RequestInit) => {
    const u = new URL(url);
    if (u.hostname === "oauth2.googleapis.com" && token) return new Response(JSON.stringify(token.body), { status: token.status });
    if (!["gmail.googleapis.com", "www.googleapis.com", "sheets.googleapis.com"].includes(u.hostname)) throw new Error(`unexpected address ${u.hostname}`);
    return stubGoogle(new Headers(init.headers).get("authorization")!.replace("Bearer ", ""), url, init);
  });
});
afterEach(() => {
  vi.unstubAllGlobals();
  delete process.env.CC_LIVE_FEEDS;
});

const refuse = (path: string, body: unknown, status = 403) => void (stubMail().refuse = { path, status, body });
const ask = (t: Target = GMAIL, url = PROFILE) => googleCall(t, url).then(() => "answered", (e: GoogleError) => e.message);
const problem = (key: string) => listAssistantProblems().find((p) => p.key === key);
const nothingCopied = () => expect(JSON.stringify([listAssistantProblems(), listFeedProblems()])).not.toMatch(/123456789012|client\.example|evil|developers\.google/);

describe("what Problems says when Google refuses", () => {
  it.each([
    ["Gmail API", GMAIL, PROFILE, "users/me/profile", "gmail.googleapis.com"],
    ["Google Calendar API", WORK, "https://www.googleapis.com/calendar/v3/calendars/primary/events?timeMin=2026-12-25T00:00:00Z&timeMax=2026-12-26T00:00:00Z", "calendars", "calendar-json.googleapis.com"],
    ["Google Sheets API", { kind: "permits" } as Target, "https://sheets.googleapis.com/v4/spreadsheets/abc/values:batchGet", "spreadsheets", "sheets.googleapis.com"],
  ])("service turned off: %s", async (name, t, url, path, page) => {
    refuse(path, off(page));
    const said = await ask(t, url);
    expect(said).toContain(`The ${name} is turned off in your Google Cloud project.`);
    expect(said).toContain(`press Enable for the ${name}`);
    expect(problem(`google:${targetKey(t)}:read`)).toMatchObject({ reason: said, linkHref: `https://console.cloud.google.com/apis/library/${page}`, linkLabel: "Open Google Cloud" });
    nothingCopied();
  });

  it("permission missing: says to connect again with every box ticked", async () => {
    refuse("profile", scope);
    expect(await ask()).toBe("This Google sign-in is missing a permission Command Center needs. Connect it again and leave every box ticked on Google's screen.");
    expect(problem("google:gmail:read")).toMatchObject({ label: "Gmail", linkHref: "/api/auth/google/start?target=gmail", linkLabel: "Connect again" });
    nothingCopied();
  });

  it("expired sign-in: at the call and at the renewal, with Reconnect and no second line", async () => {
    refuse("profile", { error: { code: 401, status: "UNAUTHENTICATED", errors: [{ reason: "authError" }] } }, 401);
    expect(await ask()).toBe("Gmail needs you to sign in again.");
    writeBundle(WORK, { accessToken: "old", refreshToken: "r", expiry: "2020-01-01T00:00:00Z", scope: "", account: "" }, "test");
    token = { status: 400, body: { error: "invalid_grant", error_description: SECRET_WORDS } };
    expect(await ask(WORK, "https://www.googleapis.com/calendar/v3/calendars/primary/events")).toContain("needs you to sign in again");
    expect(listFeedProblems().map((p) => [p.target, p.reason])).toEqual(expect.arrayContaining([["gmail", "sign-in expired or was revoked"], ["cal:josh_work", "sign-in expired or was revoked"]]));
    expect(listAssistantProblems()).toEqual([]);
    nothingCopied();
  });

  it("an unknown reason: gives Google's one-word reason, and never its sentences", async () => {
    refuse("profile", odd);
    expect(await ask()).toBe('Google refused (403) and gave the reason "somethingNewFromGoogle". Tell Claude what this line says.');
    nothingCopied();
    for (const body of ["<html>pat@client.example</html>", "null", "[]", '{"error":{"errors":[{"reason":"two words https://evil.example"}]}}', '{"error":{"details":[null,5]}}']) {
      expect(whyRefused(403, body, "gmail").why, body).toBe("Google refused (403) and gave no reason.");
    }
    expect(reasonCodes(JSON.stringify(odd))).toEqual(["somethingNewFromGoogle", "PERMISSION_DENIED"]);
  });

  it("too many requests, and a sheet that is not shared", () => {
    expect(whyRefused(429, "", "gmail").kind).toBe("busy");
    expect(whyRefused(403, '{"error":{"errors":[{"reason":"userRateLimitExceeded"}]}}', "calendar").kind).toBe("busy");
    expect(whyRefused(403, '{"error":{"status":"PERMISSION_DENIED"}}', "sheets").kind).toBe("not_shared");
  });

  it("a wrong client ID or secret is not called an expired sign-in, at a renewal and at Connect", async () => {
    writeBundle(GMAIL, { accessToken: "old", refreshToken: "r", expiry: "2020-01-01T00:00:00Z", scope: "", account: "" }, "test");
    token = { status: 401, body: { error: "invalid_client", error_description: SECRET_WORDS } };
    expect(await ask()).toContain("does not accept the client ID and secret");
    expect(problem("google:gmail:read")).toMatchObject({ linkHref: "/settings#accounts" });
    expect(listFeedProblems()).toEqual([]);
    savePending("s1", WORK, "josh", "2026-12-25T12:00:00-05:00");
    expect(await finishConnect("s1", "code", "2026-12-25T12:00:00-05:00")).toMatchObject({ ok: false, target: WORK });
    expect(problem("google:cal:josh_work:connect")?.reason).toContain("does not accept the client ID and secret");
    nothingCopied();
  });

  it("the line leaves when it works again, or when he connects again; a read that works does not hide a refused draft", async () => {
    refuse("drafts", scope);
    createDraft({ threadId: "t", to: "pat@client.example", body: "invented", at: "2026-12-25T12:00:00-05:00" });
    await vi.waitFor(() => expect(problem("google:gmail:change")).toBeTruthy());
    expect(await ask()).toBe("answered");
    expect(problem("google:gmail:change")).toBeTruthy();
    refuse("profile", off("gmail.googleapis.com"));
    await ask();
    expect(problem("google:gmail:read")).toBeTruthy();
    stubMail().refuse = null;
    expect(await ask()).toBe("answered");
    expect(problem("google:gmail:read")).toBeUndefined();
    savePending("s2", GMAIL, "josh", "2026-12-25T12:00:00-05:00");
    token = { status: 200, body: { access_token: "gmail", refresh_token: "r", expires_in: 3600 } };
    expect((await finishConnect("s2", "code", "2026-12-25T12:00:00-05:00")).ok).toBe(true);
    expect(listAssistantProblems()).toEqual([]);
  });

  it("Refresh with a service turned off puts it on Problems too", async () => {
    connectGmail("2026-12-25T12:00:00-05:00");
    refuse("/threads", off("gmail.googleapis.com"));
    const r = await runRefresh().catch((e: Error) => e);
    expect(r).not.toBeInstanceOf(Error);
    expect(problem("google:gmail:read")?.reason).toContain("The Gmail API is turned off");
  });

  it("control: a server error is not a refusal", async () => {
    stubMail().fail = "profile";
    expect(await ask()).toBe("Google answered with an error (500).");
    expect(listAssistantProblems()).toEqual([]);
  });
});
