"use client";

import { useEffect, useRef, useState } from "react";

// An installed app can stay open for weeks (CC21). This says when there is no connection, when the sign-in
// has ended, and when a newer version is running. It never reloads by itself, so nothing typed is lost.
const SAYS = {
  offline: ["No connection to Command Center. What is on the screen may be old.", "Try again"],
  signin: ["Your sign-in has ended.", "Sign in again"],
  updated: ["Command Center was updated.", "Show the new version"],
} as const;
const EVERY = 10 * 60_000;

export default function AppStatus({ version }: { version: string }) {
  const [say, setSay] = useState<keyof typeof SAYS | null>(null);
  const opened = useRef(version); // the version this window was opened with
  useEffect(() => {
    navigator.serviceWorker?.register("/sw.js", { updateViaCache: "none" }).catch(() => {}); // the app works without it
    let last = 0;
    const look = async () => {
      if (document.visibilityState !== "visible") return;
      last = Date.now();
      try {
        const r = await fetch("/api/health", { cache: "no-store", redirect: "manual" });
        if (r.type === "opaqueredirect" || r.status === 401) return setSay("signin");
        if (r.status >= 502) return setSay("offline");
        const now = r.ok ? ((await r.json()) as { version?: string }).version : undefined;
        setSay(now && now !== opened.current ? "updated" : null);
      } catch {
        setSay("offline");
      }
    };
    const back = () => void (Date.now() - last > 60_000 && look());
    const on = () => void look();
    const off = () => setSay("offline");
    const timer = setInterval(on, EVERY);
    if (!navigator.onLine) off();
    window.addEventListener("online", on);
    window.addEventListener("offline", off);
    document.addEventListener("visibilitychange", back);
    window.addEventListener("focus", back);
    return () => {
      clearInterval(timer);
      window.removeEventListener("online", on);
      window.removeEventListener("offline", off);
      document.removeEventListener("visibilitychange", back);
      window.removeEventListener("focus", back);
    };
  }, []);
  return (
    <div role="status" className="app-status" data-testid="app-status">
      {say ? (
        <>
          <span>{SAYS[say][0]}</span>
          <button type="button" className="btn ghost" onClick={() => location.reload()}>{SAYS[say][1]}</button>
        </>
      ) : null}
    </div>
  );
}
