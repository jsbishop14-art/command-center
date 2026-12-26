"use client";

import Link from "next/link";
import { useEffect, useRef } from "react";
import { usePathname, useRouter } from "next/navigation";
import { signOutAction } from "@/app/actions";
import type { FeedStatusItem, FeedHealth } from "@/lib/feeds/status";
import { slug, tabAt, type Entry, type Group, type Icon } from "./menu";

// The menu on the left (docs/mockup/HomeNew). On a phone it opens from the menu button. What is in it is
// decided in menu.ts from what this login may see and which features are on.

const PATHS: Record<Icon, string> = {
  home: "M4 11l8-7 8 7v9h-5v-6H9v6H4z",
  check: "M5 12l5 5L20 7",
  clock: "M12 4a8 8 0 1 0 0 16a8 8 0 0 0 0-16M12 8v4l3 2",
  house: "M4 20V10l8-6 8 6v10zM9 20v-6h6v6",
  calendar: "M4 6h16v14H4zM4 10h16M8 3v4M16 3v4",
  people: "M9 5a3.5 3.5 0 1 0 0 7a3.5 3.5 0 0 0 0-7M3 20c0-3.5 2.5-5.5 6-5.5s6 2 6 5.5M16 5.5a3 3 0 0 1 0 6M18 15c2 .7 3 2.5 3 5",
  receipt: "M6 3h12v18l-3-2-3 2-3-2-3 2zM9 8h6M9 12h6",
  mail: "M3 6h18v12H3zM3 7l9 6 9-6",
  chat: "M4 5h16v11H9l-5 4z",
  list: "M9 6h11M9 12h11M9 18h11M4 6h1M4 12h1M4 18h1",
  board: "M4 4h4v14H4zM10 4h4v9h-4zM16 4h4v16h-4z",
  code: "M8 7l-5 5 5 5M16 7l5 5-5 5",
  warning: "M12 4l9 16H3zM12 10v4M12 17v.5",
  screen: "M3 5h18v12H3zM8 21h8",
  settings: "M4 8h9M17 8h3M4 16h3M11 16h9M13 8a2 2 0 1 0 4 0a2 2 0 0 0-4 0M7 16a2 2 0 1 0 4 0a2 2 0 0 0-4 0",
};

const DOT: Record<FeedHealth, string> = { ok: "#7ddc9b", pending: "#8b8ab0", error: "#ff9d86" };

export default function Nav({ groups, foot, feeds, userName, live }: { groups: Group[]; foot: Entry[]; feeds: FeedStatusItem[]; userName: string; live: boolean }) {
  const pathname = usePathname();
  const router = useRouter();
  // The menu is kept as you move between screens, so its counts would go stale. While any count can change
  // by itself, refresh it on every move and once a minute.
  const shownFor = useRef(pathname);
  useEffect(() => {
    if (!live) return;
    if (shownFor.current !== pathname) {
      shownFor.current = pathname;
      router.refresh();
    }
    const t = setInterval(() => router.refresh(), 60_000);
    return () => clearInterval(t);
  }, [live, pathname, router]);

  const here = tabAt([...groups.flatMap((g) => g.entries), ...foot], pathname)?.entry.label;
  const item = (e: Entry) => {
    const count = e.tabs.reduce((n, t) => n + (t.count ?? 0), 0);
    const active = here === e.label;
    return (
      <Link key={e.label} href={e.tabs[0].href} className={active ? "active" : undefined} aria-current={active ? "page" : undefined}>
        <svg width="18" height="18" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="1.8" strokeLinecap="round" strokeLinejoin="round" aria-hidden="true">
          <path d={PATHS[e.icon]} />
        </svg>
        <span className="name">{e.label}</span>
        {count ? <span className={`nav-count${e.tabs.some((t) => t.danger) ? " danger" : ""}`} data-testid={`nav-count-${slug(e.label)}`}>{count}</span> : null}
      </Link>
    );
  };
  return (
    <nav className="nav" aria-label="Main" id="main-menu">
      <strong className="brand">Command Center</strong>
      {groups.map((g) => (
        <div key={g.title} className="nav-group">
          {g.title ? <span>{g.title}</span> : null}
          {g.entries.map(item)}
        </div>
      ))}
      <div className="nav-foot">
        {foot.map(item)}
        <details>
          <summary>
            <span className="feed-dot" style={{ background: DOT[feeds.some((f) => f.health === "error") ? "error" : "ok"] }} aria-hidden="true" />
            Live feeds
          </summary>
          <div aria-label="Live feeds" role="group">
            {feeds.map((f) => (
              <div key={f.name} className="feed-status-row" data-testid={`feed-row-${f.name}`}>
                <span className="feed-dot" style={{ background: DOT[f.health] }} aria-hidden="true" />
                <span className="feed-name">{f.name}</span>
                <span>{f.state}</span>
              </div>
            ))}
          </div>
        </details>
        <div className="user">
          <span>{userName}</span>
          <form action={signOutAction}>
            <button type="submit">Sign out</button>
          </form>
        </div>
      </div>
    </nav>
  );
}
