// The installed app's helper (CC21). It keeps nothing: no page, picture or answer is ever stored, so a new version
// shows at once and nothing private is left on a device. All it does is say so in plain words when Command Center
// cannot be reached, in place of the browser's own error page.
const PAGE = `<!doctype html><html lang="en"><head><meta charset="utf-8"><meta name="viewport" content="width=device-width, initial-scale=1"><title>Command Center</title>
<style>body{margin:0;min-height:100vh;display:grid;place-items:center;background:#f1f1f8;color:#1f1f2e;font:16px/1.5 system-ui,-apple-system,"Segoe UI",sans-serif}main{max-width:400px;margin:24px;padding:28px 24px;border-radius:20px;background:#fff}h1{margin:0 0 8px;font-size:22px;font-weight:600}p{margin:0 0 16px}button{height:44px;padding:0 20px;border:0;border-radius:22px;background:#3d3a8c;color:#fff;font:inherit;font-weight:600;cursor:pointer}</style></head>
<body><main><h1>No connection to Command Center</h1><p>This device is offline, or the Mac mini is off or restarting. Nothing is kept here to look at without a connection.</p><button type="button" onclick="location.reload()">Try again</button></main><script>addEventListener("online",()=>location.reload())</script></body></html>`;
const unreachable = () => new Response(PAGE, { status: 503, headers: { "Content-Type": "text/html; charset=utf-8", "Cache-Control": "no-store" } });
// What the tunnel answers when the Mac behind it does not.
const gone = (status) => [502, 503, 504].includes(status) || (status >= 520 && status <= 530);

self.addEventListener("install", () => self.skipWaiting());
self.addEventListener("activate", (e) => e.waitUntil(self.clients.claim()));
self.addEventListener("fetch", (e) => {
  // Only whole pages. /go/ and /api/ pass by: they lead on to Messages, Maps, Google and files.
  if (e.request.mode !== "navigate" || /^\/(go|api)\//.test(new URL(e.request.url).pathname)) return;
  e.respondWith(fetch(e.request).then((r) => (gone(r.status) ? unreachable() : r), unreachable));
});
