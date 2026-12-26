import { expect, test, type BrowserContext, type Page } from "@playwright/test";
import fs from "node:fs";
import http from "node:http";
import path from "node:path";
import { getDb } from "../../src/lib/db";
import { writeBundle } from "../../src/lib/feeds/google";
import { deleteSecret, getSecret, setSecret } from "../../src/lib/secrets";
import { PUBLIC_PAGES } from "../../src/lib/public-paths";
import { at, openScreen, openSettings, signIn } from "./util";

// CC21: the two public pages, everything else refused, the installable app behind a stand-in for the
// Cloudflare login, and Google's reason on Problems. All of it on this Mac, with invented answers.

const PORT = Number(process.env.CC_E2E_PORT || 3190);
const FRONT = 3191 === PORT ? 3192 : 3191;
const LOGINS = ["josh", "christine"] as const;
const OPEN: string[] = Object.values(PUBLIC_PAGES);

// ---- Every page and route, from the files ------------------------------------------------------------------

type Entry = { file: string; url: string; method: string };
function entries(): Entry[] {
  const out: Entry[] = [];
  const walk = (dir: string) => {
    for (const e of fs.readdirSync(dir, { withFileTypes: true })) {
      const file = path.join(dir, e.name);
      if (e.isDirectory()) walk(file);
      else if (/^(page|route)\.tsx?$/.test(e.name)) {
        const url = "/" + path.relative("src/app", dir).split(path.sep).filter((s) => s && !/^\(.*\)$/.test(s)).map((s) => s.replace(/^\[.*\]$/, "1")).join("/");
        const methods = e.name.startsWith("page") ? ["GET"] : [...fs.readFileSync(file, "utf8").matchAll(/^export (?:async )?(?:function|const) (GET|POST|PUT|PATCH|DELETE)\b/gm)].map((m) => m[1]);
        expect(methods.length, file).toBeGreaterThan(0);
        for (const method of methods) out.push({ file, url, method });
      }
    }
  };
  walk("src/app");
  return out;
}
// As it arrives through the tunnel: the public name, and Cloudflare's own mark.
const ask = (e: { url: string; method: string }, headers: Record<string, string> = {}) =>
  new Promise<{ status: number; to: string; body: string; headers: http.IncomingHttpHeaders }>((resolve, reject) => {
    const req = http.request({ host: "127.0.0.1", port: PORT, path: e.url, method: e.method, headers: { host: "command.example.test", "x-forwarded-proto": "https", "cf-connecting-ip": "203.0.113.9", "cdn-loop": "cloudflare", ...(e.method === "GET" ? {} : { "content-type": "application/json", "content-length": "2" }), ...headers } }, (res) => {
      let body = "";
      res.on("data", (d) => (body += d));
      res.on("end", () => resolve({ status: res.statusCode!, to: String(res.headers.location ?? ""), body, headers: res.headers }));
    });
    req.on("error", reject);
    req.end(e.method === "GET" ? undefined : "{}");
  });
const refused = (r: { status: number; to: string }) => [401, 403].includes(r.status) || ([302, 303, 307].includes(r.status) && /^(https:\/\/command\.example\.test)?\/signin$/.test(r.to));

test("signed out: the two public pages open, and every other page and route is refused", async () => {
  const all = entries();
  const open: string[] = [];
  let no = 0;
  for (const e of all) {
    const r = await ask(e);
    if (refused(r)) no++;
    else open.push(`${e.method} ${e.url} ${r.status}`);
  }
  // Signing in is the one other thing that answers: its page, and its route, which wants a username and password.
  expect(open.sort()).toEqual(["GET /about 200", "GET /privacy 200", "GET /signin 200", "POST /api/auth/signin 400"]);
  console.log(`cc21: ${all.length} pages and routes, ${no} refused, 2 public, 2 for signing in`);
  expect(no).toBe(all.length - 4);
  expect(no).toBeGreaterThan(45);
  // A guess under or beside the two is nothing, and other methods do nothing.
  for (const url of ["/about/x", "/privacy/x", "/aboutx"]) expect((await ask({ url, method: "GET" })).status, url).toBe(404);
  for (const url of OPEN) expect((await ask({ url, method: "POST" })).status, url).toBe(405);
  expect((await ask({ url: "/api/auth/signin", method: "POST" }, { "content-type": "application/json" })).body).not.toContain("josh");
});

test("control: the same check finds a signed-in answer open, and the health check answers only on this Mac or signed in", async ({ page }) => {
  await signIn(page, "christine");
  const cookie = (await page.context().cookies()).map((c) => `${c.name}=${c.value}`).join("; ");
  expect(refused(await ask({ url: "/home", method: "GET" }, { cookie }))).toBe(false);
  const health = { url: "/api/health", method: "GET" };
  expect(await ask(health)).toMatchObject({ status: 401, body: '{"ok":false,"error":"Sign in first."}' });
  const signedIn = JSON.parse((await ask(health, { cookie })).body) as object;
  expect(Object.keys(signedIn).sort()).toEqual(["ok", "version"]);
  // The updater's own check, on this Mac.
  const res = await page.request.get(`http://127.0.0.1:${PORT}/api/health`, { headers: { cookie: "" } });
  const here = (await res.json()) as { ok: boolean; users: string[] };
  expect([here.ok, here.users.sort()]).toEqual([true, ["christine", "josh"]]);
});

// ---- What the two pages say ----------------------------------------------------------------------------------

function privateWords(html: string): string[] {
  const db = getDb();
  const of = (sql: string) => (db.prepare(sql).all() as { v: string | null }[]).map((r) => r.v ?? "");
  const words = [...of("SELECT display_name AS v FROM users"), ...of("SELECT name AS v FROM deals"), ...of("SELECT name AS v FROM contacts"), ...of("SELECT label AS v FROM calendar_feeds"), ...of("SELECT name AS v FROM ezb_jobs"), "Bishop", "worthprop", "worthpropops", "EZ Binder", "evanmbishop", "jsbishop"];
  expect(words.length).toBeGreaterThan(15);
  const text = html.toLowerCase();
  return [...words.filter((w) => w.trim().length > 2 && text.includes(w.trim().toLowerCase())), ...(html.match(/[\w.+-]+@[\w-]+\.[\w.]+/g) ?? []), ...(html.match(/\(?\b\d{3}\)?[-. ]\d{3}[-. ]\d{4}\b/g) ?? [])];
}

test("no family name, email address, phone number or job name is on either page, nor in the app's install details", async () => {
  for (const url of OPEN) {
    const r = await ask({ url, method: "GET" });
    expect(privateWords(r.body), url).toEqual([]);
    // One whole answer: nothing else has to be let past the Cloudflare login for it to look right.
    expect(r.body).not.toMatch(/<(script|link|img|iframe|form)\b|@import|url\(/i);
    expect(r.headers["set-cookie"]).toBeUndefined();
    expect(String(r.headers["content-security-policy"])).toContain("default-src 'none'");
  }
  for (const url of ["/app.webmanifest", "/sw.js", "/icons/icon.svg", "/signin"]) expect(privateWords((await ask({ url, method: "GET" })).body), url).toEqual([]);
  // Control: the same search finds each kind when it is there.
  expect(privateWords("<p>The bishop home, pat@client.example, 561-555-0100</p>")).toEqual(["Bishop", "pat@client.example", "561-555-0100"]);
});

for (const who of LOGINS) {
  test(`${who}: opens both public pages from Settings, and they fit a phone`, async ({ page }) => {
    await signIn(page, who);
    await openSettings(page);
    for (const [key, title] of [["about", "One place for work and home"], ["privacy", "Privacy policy"]] as const) {
      const link = await at(page, `open-${key}`);
      await expect(page.getByTestId(`public-${key}`)).toHaveText(new RegExp(`^https?://[^/]+/${key}$`));
      const [shown] = await Promise.all([page.waitForEvent("popup"), link.click()]);
      await expect(shown.getByRole("heading", { level: 1 })).toHaveText(title);
      await shown.setViewportSize({ width: 390, height: 844 });
      expect(await shown.evaluate(() => document.documentElement.scrollWidth - document.documentElement.clientWidth)).toBe(0);
      await shown.getByRole("link", { name: key === "about" ? "Privacy policy" : "About Command Center" }).click();
      await expect(shown).toHaveURL(new RegExp(`/${key === "about" ? "privacy" : "about"}$`));
      await shown.close();
    }
  });
}

// ---- The installed app, behind a stand-in for the Cloudflare login ------------------------------------------------

type Mode = "up" | "down" | "tunnel-error";
let mode: Mode = "up";
let build = 1; // 2: a newer version is running behind the same address
let seen: { path: string; pass: boolean; from: string }[] = [];
let front: http.Server;
const PASS = "CF_Authorization";

test.beforeAll(async () => {
  front = http.createServer((req, res) => {
    if (mode === "down") return void req.socket.destroy();
    if (mode === "tunnel-error") return void res.writeHead(530, { "content-type": "text/html" }).end("error code: 1033");
    const pass = new RegExp(`${PASS}=ok`).test(req.headers.cookie ?? "");
    const url = req.url!.split("?")[0];
    seen.push({ path: url, pass, from: String(req.headers["sec-fetch-dest"] ?? "") });
    if (url === "/pin") return void res.writeHead(200, { "content-type": "text/html" }).end("<h1>Enter the PIN</h1>");
    if (!pass && !OPEN.includes(url)) return void res.writeHead(302, { location: "/pin" }).end();
    const on = http.request({ host: "127.0.0.1", port: PORT, path: req.url, method: req.method, headers: { ...req.headers, "accept-encoding": "identity", "cdn-loop": "cloudflare" } }, (r) => {
      const chunks: Buffer[] = [];
      r.on("data", (c: Buffer) => chunks.push(c));
      r.on("end", () => {
        let body = Buffer.concat(chunks);
        if (build === 2 && url === "/home") body = Buffer.from(body.toString("utf8").replace("<html ", '<html data-newer="yes" '));
        if (build === 2 && url === "/api/health") body = Buffer.from(body.toString("utf8").replace(/"version":"[^"]*"/, '"version":"newer"'));
        if (build === 2 && url === "/sw.js") body = Buffer.from(body.toString("utf8") + "\n// newer\n");
        const headers = { ...r.headers };
        delete headers["transfer-encoding"];
        res.writeHead(r.statusCode!, { ...headers, "content-length": String(body.length) }).end(body);
      });
    });
    on.on("error", () => res.destroy());
    req.pipe(on);
  });
  await new Promise<void>((r) => front.listen(FRONT, "127.0.0.1", r));
});
test.afterAll(async () => {
  front.closeAllConnections();
  await new Promise((r) => front.close(r));
});
test.beforeEach(() => {
  mode = "up";
  build = 1;
  seen = [];
});

const letIn = (context: BrowserContext) => context.addCookies([{ name: PASS, value: "ok", url: `http://127.0.0.1:${FRONT}` }]);
const helperReady = (page: Page) => page.evaluate(async () => {
  await navigator.serviceWorker.ready;
  for (let i = 0; i < 50 && !navigator.serviceWorker.controller; i++) await new Promise((r) => setTimeout(r, 100));
  return !!navigator.serviceWorker.controller;
});
const NO_ANSWER = "No connection to Command Center";

test.describe("the installed app", () => {
  test.use({ baseURL: `http://127.0.0.1:${FRONT}` });

  test("before the Cloudflare login only the two public pages come through", async ({ page }) => {
    for (const url of OPEN) {
      await page.goto(url);
      await expect(page.getByRole("heading", { level: 1 })).not.toHaveText("Enter the PIN");
    }
    expect(seen.filter((s) => !OPEN.includes(s.path) && s.path !== "/favicon.ico" && s.path !== "/pin")).toEqual([]);
    for (const url of ["/home", "/app.webmanifest", "/sw.js", "/icons/icon-192.png"]) {
      await page.goto(url);
      await expect(page.getByRole("heading", { level: 1 })).toHaveText("Enter the PIN");
    }
  });

  test("the install details are valid, and are asked for with the login cookie", async ({ page, context }) => {
    await letIn(context);
    await signIn(page, "josh");
    const link = page.locator('link[rel="manifest"]');
    await expect(link).toHaveAttribute("crossorigin", "use-credentials");
    const cdp = await context.newCDPSession(page);
    const m = (await cdp.send("Page.getAppManifest")) as { url: string; errors: unknown[]; data?: string };
    expect(m.errors).toEqual([]);
    expect(m.url).toBe(`http://127.0.0.1:${FRONT}/app.webmanifest`);
    const said = JSON.parse(m.data!) as { name: string; short_name: string; start_url: string; scope: string; display: string; icons: { src: string; sizes: string; purpose: string }[] };
    expect(said).toMatchObject({ name: "Command Center", short_name: "Command Center", start_url: "/home", scope: "/", display: "standalone" });
    const { installabilityErrors } = (await cdp.send("Page.getInstallabilityErrors")) as { installabilityErrors: { errorId: string }[] };
    // The browser's own list of what stops an install. A test window is a private one, which is the one thing it may name.
    expect(installabilityErrors.map((e) => e.errorId).filter((e) => e !== "in-incognito")).toEqual([]);
    const asked = seen.filter((s) => s.path === "/app.webmanifest");
    expect(asked.length).toBeGreaterThan(0);
    expect(asked.every((s) => s.pass)).toBe(true);
    // Control: the same address without the cookie gets the login page, so the cookie is what brings it.
    expect((await fetch(`http://127.0.0.1:${FRONT}/app.webmanifest`, { redirect: "manual" })).status).toBe(302);
    // Every icon is there, is a PNG and has the size it says.
    for (const i of said.icons) {
      const png = await (await page.request.get(i.src)).body();
      expect([png.subarray(1, 4).toString(), `${png.readUInt32BE(16)}x${png.readUInt32BE(20)}`], i.src).toEqual(["PNG", i.sizes]);
    }
    expect(said.icons.map((i) => `${i.sizes} ${i.purpose}`)).toEqual(["192x192 any", "512x512 any", "512x512 maskable"]);
    // The iPhone's icon is in the page, because an iPhone asks for icons without the cookie.
    const apple = Buffer.from((await page.locator('link[rel="apple-touch-icon"]').getAttribute("href"))!.replace("data:image/png;base64,", ""), "base64");
    expect(apple.equals(fs.readFileSync("public/icons/apple-180.png"))).toBe(true);
    await expect(page.locator('meta[name="apple-mobile-web-app-capable"]')).toHaveAttribute("content", "yes");
    await expect(page.locator('meta[name="apple-mobile-web-app-title"]')).toHaveAttribute("content", "Command Center");
  });

  for (const who of LOGINS) {
    test(`${who}: after a walk through the app nothing is kept on the device, and with no connection the app says so`, async ({ page, context }) => {
      await letIn(context);
      const kept: string[] = [];
      page.on("response", (r) => {
        const type = r.headers()["content-type"] ?? "";
        if (r.request().method() === "GET" && /text\/html|text\/x-component|json/.test(type) && new URL(r.url()).pathname !== "/pin" && !/no-store/.test(r.headers()["cache-control"] ?? "") && r.status() === 200 && !r.url().endsWith(".webmanifest")) kept.push(r.url());
      });
      await signIn(page, who);
      expect(await helperReady(page)).toBe(true);
      for (const name of ["Schedule", "Kanban", "Deals", "Money", "Inbox", "Problems", "Settings", "Home"]) {
        const from = page.url();
        await openScreen(page, name);
        await page.waitForURL((u) => u.href !== from);
        await page.waitForLoadState("networkidle");
        await page.reload();
      }
      expect(kept).toEqual([]);
      const store = () => page.evaluate(async () => ({ caches: await caches.keys(), databases: (await indexedDB.databases()).map((d) => d.name), local: Object.keys(localStorage), session: Object.keys(sessionStorage) }));
      expect(await store()).toEqual({ caches: [], databases: [], local: [], session: [] });
      // Control: the same look finds a page someone did keep.
      await page.evaluate(async () => void (await (await caches.open("planted")).put("/home", new Response("x"))));
      expect((await store()).caches).toEqual(["planted"]);
      await page.evaluate(() => caches.delete("planted"));

      for (const way of ["down", "tunnel-error"] as const) {
        mode = way;
        await page.goto("/kanban").catch(() => {});
        await expect(page.getByRole("heading", { level: 1 })).toHaveText(NO_ANSWER);
        await expect(page.locator("body")).not.toContainText(/Ohio|Josh|Christine/);
        mode = "up";
        await page.getByRole("button", { name: "Try again" }).click();
        await expect(page.getByRole("heading", { level: 1 })).toHaveText("Kanban");
      }
    });
  }

  test("an open window says when the connection goes, when the sign-in ends, and when a newer version is running", async ({ page, context }) => {
    await letIn(context);
    await signIn(page, "josh");
    const note = page.getByTestId("app-status");
    await expect(note).toBeEmpty();
    await context.setOffline(true);
    await expect(note).toContainText("No connection to Command Center");
    await context.setOffline(false);
    await expect(note).toBeEmpty();
    // Each look is what happens when he comes back to the window.
    const look = () => page.evaluate(() => void window.dispatchEvent(new Event("online")));
    await context.clearCookies({ name: PASS });
    await look();
    await expect(note).toContainText("Your sign-in has ended.");
    await letIn(context);
    await look();
    await expect(note).toBeEmpty();
    build = 2;
    await look();
    await expect(note).toContainText("Command Center was updated.");
    await page.setViewportSize({ width: 390, height: 844 });
    expect(await page.evaluate(() => document.documentElement.scrollWidth - document.documentElement.clientWidth)).toBe(0);
    await note.getByRole("button", { name: "Show the new version" }).click();
    await expect(page.locator("html")).toHaveAttribute("data-newer", "yes");
  });

  test("after an update the same installed app opens the new version, and its helper is replaced", async ({ page, context }) => {
    await letIn(context);
    await signIn(page, "christine");
    expect(await helperReady(page)).toBe(true);
    await expect(page.locator("html")).not.toHaveAttribute("data-newer", "yes");
    build = 2;
    const again = await context.newPage(); // the app opened again from its icon
    await again.goto("/home");
    await expect(again.locator("html")).toHaveAttribute("data-newer", "yes");
    seen = [];
    expect(await again.evaluate(async () => {
      const r = await navigator.serviceWorker.ready;
      const next = new Promise((done) => navigator.serviceWorker.addEventListener("controllerchange", () => done(true), { once: true }));
      await r.update();
      return r.installing || r.waiting ? next : true;
    })).toBe(true);
    expect(seen.some((s) => s.path === "/sw.js" && s.pass)).toBe(true);
    expect(await again.evaluate(async () => (await navigator.serviceWorker.getRegistrations()).length)).toBe(1);
    await again.close();
  });
});

// ---- Google's reason --------------------------------------------------------------------------------------------

test("Google's refusal is on Problems in plain words with what to do, for each login, and leaves when it works", async ({ page }) => {
  const file = path.resolve(".e2e/google.json");
  const before = fs.existsSync(file) ? fs.readFileSync(file, "utf8") : null;
  const set = (o: object) => fs.writeFileSync(file, JSON.stringify({ ...(before ? (JSON.parse(before) as object) : {}), ...o }));
  const refresh = async () => {
    const done = page.waitForResponse((r) => r.request().method() === "POST" && r.ok());
    await page.getByTestId("refresh").click();
    await done;
    await expect(page.getByTestId("refresh")).toBeEnabled();
  };
  const problems = async () => {
    await openScreen(page, "Problems");
    await page.waitForURL("**/kanban/problems");
  };
  const old = getSecret("gcal_josh_work");
  try {
    writeBundle({ kind: "calendar", slug: "josh_work" }, { accessToken: "invented", refreshToken: "r", expiry: "2099-01-01T00:00:00Z", scope: "", account: "" }, "test");
    await signIn(page, "josh");
    set({ refuse: { path: "calendars", status: 403, body: { error: { code: 403, message: "Google Calendar API has not been used in project 123456789012", errors: [{ reason: "accessNotConfigured" }], status: "PERMISSION_DENIED" } } } });
    await refresh();
    await problems();
    const row = page.getByTestId("assistant-problems").locator(".row").filter({ hasText: "Calendar API" }).first();
    await expect(async () => {
      await page.reload();
      await expect(row).toContainText("The Google Calendar API is turned off in your Google Cloud project.", { timeout: 1000 });
    }).toPass({ timeout: 30_000 });
    await expect(row).toContainText("press Enable for the Google Calendar API");
    await expect(row).not.toContainText("123456789012");
    await expect(row.getByRole("link", { name: "Open Google Cloud" })).toHaveAttribute("href", "https://console.cloud.google.com/apis/library/calendar-json.googleapis.com");
    await page.context().clearCookies();
    await signIn(page, "christine");
    await problems();
    await expect(row).toBeVisible();
    set({ refuse: null });
    await refresh();
    await expect(async () => {
      await page.reload();
      await expect(row).toHaveCount(0, { timeout: 1000 });
    }).toPass({ timeout: 30_000 });
  } finally {
    if (old) setSecret("gcal_josh_work", old, "test");
    else deleteSecret("gcal_josh_work");
    if (before === null) fs.rmSync(file, { force: true });
    else fs.writeFileSync(file, before);
    getDb().prepare("DELETE FROM assistant_problems WHERE key LIKE 'google:%'").run();
  }
});
