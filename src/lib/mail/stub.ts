import fs from "node:fs";

// A stand-in for Gmail and Google Calendar, used everywhere except the installed copy with a real Google
// client. It starts empty. Tests put invented mail and events in `stubMail()`; the browser tests share it
// between processes through the file named in CC_STUB_GOOGLE. `sent` and `drafts` record what the app did.

export type StubMessage = {
  id: string;
  threadId: string;
  at: number; // ms
  from: string;
  to: string;
  subject: string;
  body: string;
  headers?: Record<string, string>;
  labels?: string[];
  files?: { name: string; type: string; data: string }[]; // data in base64
  box?: "intake"; // in the intake mailbox instead of his work mail
};
export type StubEvent = {
  id: string;
  summary: string;
  start: { dateTime?: string; date?: string };
  end: { dateTime?: string; date?: string };
  location?: string;
  attendees?: { email: string; self?: boolean }[];
  status?: string;
};
export type StubState = {
  address: string;
  messages: StubMessage[];
  events: Record<string, StubEvent[]>; // by calendar, e.g. cal:josh_work
  sent: string[]; // whole messages, decoded
  drafts: { threadId: string; raw: string }[];
  requests: string[]; // method and path of every call
  fail: string | null; // answer 500 to any path holding this
  refuse: { path: string; status: number; body: unknown } | null; // answer this to any path holding it (CC21)
  page: number; // the most Google gives at once
  sheets: Record<string, Record<string, string[][]>>; // by sheet id, then tab; a cell may hold a =HYPERLINK (CC17)
  reads: string[]; // sheet id and range of every sheet read
};

const empty = (): StubState => ({ address: "josh@work.example", messages: [], events: {}, sent: [], drafts: [], requests: [], fail: null, refuse: null, page: 100, sheets: {}, reads: [] });
const g = globalThis as unknown as { __ccGoogleStub?: StubState };

export function stubMail(): StubState {
  const file = process.env.CC_STUB_GOOGLE;
  if (!file) return (g.__ccGoogleStub ??= empty());
  return fs.existsSync(file) ? { ...empty(), ...(JSON.parse(fs.readFileSync(file, "utf8")) as Partial<StubState>) } : empty();
}
export function saveStubMail(s: StubState): void {
  if (process.env.CC_STUB_GOOGLE) fs.writeFileSync(process.env.CC_STUB_GOOGLE, JSON.stringify(s));
}
export function resetStubMail(): StubState {
  return (g.__ccGoogleStub = empty());
}

const json = (body: unknown, status = 200) => new Response(status === 204 ? null : JSON.stringify(body), { status });
const b64 = (s: string) => Buffer.from(s, "utf8").toString("base64url");
const when = (t: { dateTime?: string; date?: string }) => new Date(t.dateTime ?? `${t.date}T00:00:00-05:00`).getTime();

function asGmail(m: StubMessage, only: string[] = []) {
  const headers = { From: m.from, To: m.to, Subject: m.subject, "Message-ID": `<${m.id}@mail.example>`, ...m.headers };
  return {
    id: m.id,
    threadId: m.threadId,
    internalDate: String(m.at),
    labelIds: m.labels ?? ["INBOX"],
    snippet: m.body.replace(/\s+/g, " ").replace(/&/g, "&amp;").replace(/'/g, "&#39;").slice(0, 200),
    payload: {
      mimeType: "multipart/alternative",
      headers: Object.entries(headers).filter(([name]) => !only.length || only.some((o) => o.toLowerCase() === name.toLowerCase())).map(([name, value]) => ({ name, value })),
      ...(only.length ? {} : { parts: [
        { partId: "0", mimeType: "text/plain", body: { data: b64(m.body) } },
        { partId: "1", mimeType: "text/html", body: { data: b64(`<p>${m.body}</p>`) } },
        ...(m.files ?? []).map((f, i) => ({ partId: String(i + 2), filename: f.name, mimeType: f.type, body: { attachmentId: `${m.id}-${i}`, size: Buffer.from(f.data, "base64").length } })),
      ] }),
    },
  };
}

export async function stubGoogle(target: string, url: string, init: RequestInit): Promise<Response> {
  const s = stubMail();
  const u = new URL(url);
  const method = init.method ?? "GET";
  s.requests.push(`${method} ${u.pathname}`);
  const body = init.body ? (JSON.parse(String(init.body)) as Record<string, unknown>) : {};
  const res = answer(s, target, u, method, body);
  saveStubMail(s);
  return res;
}

const column = (letters: string) => [...letters].reduce((n, c) => n * 26 + c.charCodeAt(0) - 64, 0) - 1;
function sheet(s: StubState, target: string, u: URL): Response {
  const id = /^\/v4\/spreadsheets\/([^/]+)\/values:batchGet$/.exec(u.pathname)?.[1] ?? "";
  if (target !== "permits" || !s.sheets[id]) return json({}, 404);
  const formulas = u.searchParams.get("valueRenderOption") === "FORMULA";
  const valueRanges: { values?: string[][] }[] = [];
  for (const range of u.searchParams.getAll("ranges")) {
    s.reads.push(`${id} ${range}`);
    const m = /^'(.+)'!([A-Z]+)(\d+):([A-Z]+)(\d+)$/.exec(range);
    const tab = m && s.sheets[id][m[1].replace(/''/g, "'")];
    if (!m || !tab) return json({}, 400);
    const values = tab.slice(Number(m[3]) - 1, Number(m[5])).map((row) => row.slice(column(m[2]), column(m[4]) + 1).map((c) => (formulas ? c : (/^=HYPERLINK\("[^"]*","([^"]*)"\)$/.exec(c)?.[1] ?? c))));
    while (values.length && values[values.length - 1].every((c) => !c)) values.pop(); // Google leaves empty rows at the end out
    valueRanges.push(values.length ? { values } : {});
  }
  return json({ valueRanges });
}

function answer(s: StubState, target: string, u: URL, method: string, body: Record<string, unknown>): Response {
  if (s.fail && u.pathname.includes(s.fail)) return json({}, 500);
  if (s.refuse && u.pathname.includes(s.refuse.path)) return json(s.refuse.body, s.refuse.status);
  if (u.hostname === "sheets.googleapis.com") return sheet(s, target, u);
  const at = `${method} ${u.pathname.replace(/^\/(gmail|calendar)\/v\d\//, "")}`;
  const box = s.messages.filter((m) => (m.box ?? "gmail") === target);
  // One page of a list, the way Google cuts it: the list itself is left out when there is nothing in it.
  const page = <T,>(name: string, all: T[]) => {
    const from = Number(u.searchParams.get("pageToken") ?? 0);
    const to = from + Math.min(s.page, Number(u.searchParams.get("maxResults") ?? 100));
    return json({ ...(all.length || name === "items" ? { [name]: all.slice(from, to) } : {}), ...(to < all.length ? { nextPageToken: String(to) } : {}), ...(name === "items" ? {} : { resultSizeEstimate: all.length }) });
  };
  const q = u.searchParams.get("q") ?? "";
  const after = Number(/after:(\d+)/.exec(q)?.[1] ?? 0) * 1000;
  if (at === "GET users/me/profile") return json({ emailAddress: target === "intake" ? "notes@intake.example" : s.address });
  if (at === "GET users/me/messages") return page("messages", box.filter((m) => m.at >= after).sort((a, b) => b.at - a.at).map((m) => ({ id: m.id, threadId: m.threadId })));
  if (at === "GET users/me/threads") {
    const hits = box.filter((m) => m.at >= after && (!/\bin:sent\b/.test(q) || (m.labels ?? []).includes("SENT"))).sort((a, b) => b.at - a.at);
    return page("threads", [...new Set(hits.map((m) => m.threadId))].map((id) => ({ id, snippet: "", historyId: "1" })));
  }
  const thread = /^GET users\/me\/threads\/(.+)$/.exec(at);
  if (thread) {
    const list = box.filter((m) => m.threadId === decodeURIComponent(thread[1])).sort((a, b) => a.at - b.at);
    return list.length ? json({ id: thread[1], messages: list.map((m) => asGmail(m, u.searchParams.getAll("metadataHeaders"))) }) : json({}, 404);
  }
  const file = /^GET users\/me\/messages\/([^/]+)\/attachments\/.+-(\d+)$/.exec(at);
  if (file) {
    const f = s.messages.find((m) => m.id === file[1])?.files?.[Number(file[2])];
    return f ? json({ data: Buffer.from(f.data, "base64").toString("base64url") }) : json({}, 404);
  }
  const message = /^GET users\/me\/messages\/([^/]+)$/.exec(at);
  if (message) {
    const m = box.find((x) => x.id === message[1]);
    return m ? json(asGmail(m)) : json({}, 404);
  }
  if (at === "POST users/me/drafts") {
    const m = body.message as { raw: string; threadId?: string };
    s.drafts.push({ threadId: m.threadId ?? "", raw: Buffer.from(m.raw, "base64url").toString("utf8") });
    return json({ id: `draft-${s.drafts.length}` });
  }
  if (at === "POST users/me/messages/send") {
    s.sent.push(Buffer.from(String(body.raw), "base64url").toString("utf8"));
    return json({ id: `sent-${s.sent.length}` });
  }
  const events = (s.events[target] ??= []);
  if (at === "GET calendars/primary/events") {
    const min = Date.parse(u.searchParams.get("timeMin")!);
    const max = Date.parse(u.searchParams.get("timeMax")!);
    return page("items", events.filter((e) => when(e.end) > min && when(e.start) < max).sort((a, b) => when(a.start) - when(b.start)));
  }
  if (at === "POST calendars/primary/events") {
    if (events.some((e) => e.id === body.id)) return json({}, 409);
    events.push(body as unknown as StubEvent);
    return json(body);
  }
  const one = /^(GET|DELETE) calendars\/primary\/events\/(.+)$/.exec(at);
  if (one) {
    const i = events.findIndex((e) => e.id === one[2]);
    if (i < 0) return json({}, one[1] === "DELETE" ? 410 : 404);
    if (one[1] === "GET") return json(events[i]);
    events.splice(i, 1);
    return json({}, 204);
  }
  return json({}, 404);
}
