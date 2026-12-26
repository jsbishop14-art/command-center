// Why Google refused, in plain words, and what Josh does about it (CC21). Google's own answer is read only
// for its short reason codes. Its sentences are never shown, kept or logged.

export type GoogleService = "gmail" | "calendar" | "sheets";
export type Refusal = {
  kind: "service_off" | "permission" | "client" | "busy" | "not_shared" | "unknown";
  why: string;
  todo: string;
  service: GoogleService | null;
};

const API: Record<GoogleService, string> = { gmail: "Gmail API", calendar: "Google Calendar API", sheets: "Google Sheets API" };

// Which of Google's services an address belongs to, from the address the app asked, never from the answer.
export function serviceOf(url: string): GoogleService {
  const host = new URL(url).hostname;
  return host.startsWith("gmail.") ? "gmail" : host.startsWith("sheets.") ? "sheets" : "calendar";
}

// The reason codes in an answer, the most exact first. A code is one word; anything else is left out.
export function reasonCodes(body: string): string[] {
  let said: unknown;
  try {
    said = (JSON.parse(body) as { error?: unknown } | null)?.error;
  } catch {
    return [];
  }
  const e = (typeof said === "object" && said ? said : { status: said }) as { details?: unknown; errors?: unknown; status?: unknown };
  const reasons = (list: unknown) => (Array.isArray(list) ? list.map((d) => (d as { reason?: unknown } | null)?.reason) : []);
  return [...reasons(e.details), ...reasons(e.errors), e.status].filter((c): c is string => typeof c === "string" && /^[A-Za-z][A-Za-z_]{2,59}$/.test(c));
}

const SERVICE_OFF = ["SERVICE_DISABLED", "accessNotConfigured"];
const PERMISSION = ["ACCESS_TOKEN_SCOPE_INSUFFICIENT", "insufficientPermissions", "insufficientScope"];
const BUSY = ["RATE_LIMIT_EXCEEDED", "RESOURCE_EXHAUSTED", "rateLimitExceeded", "userRateLimitExceeded", "quotaExceeded", "dailyLimitExceeded"];
const CLIENT = ["invalid_client", "unauthorized_client", "deleted_client", "disabled_client"];

export function whyRefused(status: number, body: string, service: GoogleService): Refusal {
  const codes = reasonCodes(body);
  const has = (list: string[]) => codes.some((c) => list.includes(c));
  if (has(SERVICE_OFF)) {
    return { kind: "service_off", service, why: `The ${API[service]} is turned off in your Google Cloud project.`, todo: `Open Google Cloud, choose the Command Center project, press Enable for the ${API[service]}, and wait 5 minutes.` };
  }
  if (has(PERMISSION)) {
    return { kind: "permission", service, why: "This Google sign-in is missing a permission Command Center needs.", todo: "Connect it again and leave every box ticked on Google's screen." };
  }
  if (status === 429 || has(BUSY)) {
    return { kind: "busy", service, why: "Google asked for fewer requests for now.", todo: "Nothing to do: it is tried again by itself. If this is still here tomorrow, tell Claude." };
  }
  if (service === "sheets" && codes.includes("PERMISSION_DENIED")) {
    return { kind: "not_shared", service, why: "The Google account you connected may not open that sheet.", todo: "Share the sheet with that account, or connect the account that owns it." };
  }
  return { kind: "unknown", service, why: codes.length ? `Google refused (${status}) and gave the reason "${codes[0]}".` : `Google refused (${status}) and gave no reason.`, todo: "Tell Claude what this line says." };
}

// The sign-in itself was refused because of the client ID and secret, which signing in again cannot fix.
// null: it is an ordinary expired or revoked sign-in.
export function clientRefused(body: string): Refusal | null {
  if (!reasonCodes(body).some((c) => CLIENT.includes(c))) return null;
  return { kind: "client", service: null, why: "Google does not accept the client ID and secret saved in Settings.", todo: "Copy both again from Google Cloud, Credentials, into Settings, Accounts." };
}

export class GoogleError extends Error {
  constructor(
    message: string,
    readonly status = 0,
    readonly unsure = false, // it was asked and never answered, so it may have been done
    readonly refusal: Refusal | null = null,
  ) {
    super(message);
  }
}
export const refused = (r: Refusal, status: number) => new GoogleError(`${r.why} ${r.todo}`, status, false, r);
