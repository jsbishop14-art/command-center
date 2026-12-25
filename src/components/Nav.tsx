"use client";

import Link from "next/link";
import { useEffect, useRef } from "react";
import { usePathname, useRouter } from "next/navigation";
import type { FeedStatusItem, FeedHealth } from "@/lib/feeds/status";

// Left menu from the mockup (docs/mockup/Main.dc.html). Home, Kanban and Settings are built; the
// other screens arrive in later builds and show "Coming in a later build" via /soon. Christine
// sees the same menu — she sees everything (handoff 1.1). The live feed list shows each feed's
// state (handoff §2); CC3 drives Calendars and Weather, the rest name their build.
type Item = { label: string; href?: string; soon?: string; count?: number };

const ITEMS: Item[] = [
  { label: "Home", href: "/home" },
  { label: "Projects", href: "/home#projects" },
  { label: "Kanban", href: "/kanban" },
  { label: "Inbox", href: "/inbox" },
  { label: "Calendar", soon: "CC3" },
  { label: "Schedule", href: "/schedule" },
  { label: "Deals", href: "/deals" },
  { label: "Contacts", href: "/contacts" },
  { label: "Builds", href: "/builds" },
  { label: "Money", href: "/money" },
  { label: "Phone lookup", href: "/phone" },
  { label: "Touch screen", href: "/touch" },
  { label: "Problems", href: "/kanban/problems" },
];

// Client-safe copy of the dot colours (the server status module imports the database).
const DOT: Record<FeedHealth, string> = {
  ok: "#15803D",
  pending: "#9A9EA7",
  error: "#DC2626",
};

export default function Nav({
  feeds,
  inboxCount,
  buildsBadge = 0,
  needsYou = null,
  texts = null,
  calls = null,
  summary = null,
  receipts = null,
  audit = false,
  day = false,
  permits = false,
  personal = [],
}: {
  feeds: FeedStatusItem[];
  inboxCount: number;
  buildsBadge?: number;
  needsYou?: number | null;
  texts?: number | null; // null = no such entry: switched off, or not Josh
  calls?: number | null;
  summary?: number | null; // what waits on the first run's review list
  receipts?: number | null; // null = switched off
  audit?: boolean;
  day?: boolean; // CC17: the day plan and the permits, each while its switch is on
  permits?: boolean;
  personal?: { label: string; href: string }[]; // CC18: reminders, lists, packages and trips
}) {
  const pathname = usePathname();
  const router = useRouter();
  // The menu is kept as you move between screens, so its count would go stale. While Needs you is on,
  // refresh it on every move and once a minute: items can arrive with nobody pressing anything.
  const live = needsYou !== null || texts !== null || calls !== null || summary !== null || receipts !== null;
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
  const all: Item[] = [
    ITEMS[0],
    ...(needsYou === null ? [] : [{ label: "Needs you", href: "/needs-you", count: needsYou }]),
    ...(day ? [{ label: "Day", href: "/day" }] : []),
    ...(texts === null ? [] : [{ label: "Texts", href: "/texts", count: texts }]),
    ...(calls === null ? [] : [{ label: "Missed calls", href: "/missed-calls", count: calls }]),
    ...(summary === null ? [] : [{ label: "Summary", href: "/summary", count: summary }]),
    ...ITEMS.slice(1).flatMap((it) =>
      it.label === "Kanban"
        ? [it, ...personal]
        : it.label === "Schedule" && permits
        ? [it, { label: "Permits", href: "/permits" }]
        : it.label !== "Money"
        ? [it]
        : [
            it,
            ...(receipts === null ? [] : [{ label: "Receipts", href: "/receipts", count: receipts }]),
            ...(audit ? [{ label: "Statement audit", href: "/audit" }] : []),
          ],
    ),
  ];
  const items = all.map((it) =>
    it.label === "Inbox"
      ? { ...it, count: inboxCount }
      : it.label === "Builds"
        ? { ...it, count: buildsBadge }
        : it,
  );
  return (
    <nav className="nav" aria-label="Main">
      {items.map((it) =>
        it.href ? (
          <Link
            key={it.label}
            href={it.href}
            className={pathname === it.href ? "active" : undefined}
          >
            <span>{it.label}</span>
            {it.count ? (
              <span
                className={`nav-count${it.label === "Builds" ? " danger" : ""}`}
                data-testid={`nav-count-${it.label.toLowerCase().replace(" ", "-")}`}
              >
                {it.count}
              </span>
            ) : null}
          </Link>
        ) : (
          <Link
            key={it.label}
            href={`/soon?s=${encodeURIComponent(it.label)}`}
            className="soon"
          >
            <span>{it.label}</span>
            <span className="tag">later</span>
          </Link>
        ),
      )}

      <div className="sep" />
      <div className="section-label">Live feeds</div>
      <div className="feed-status" aria-label="Live feeds">
        {feeds.map((f) => (
          <div key={f.name} className="feed-status-row" data-testid={`feed-row-${f.name}`}>
            <span className="feed-dot" style={{ background: DOT[f.health] }} aria-hidden="true" />
            <span className="feed-name">{f.name}</span>
            <span className="feed-state mono">{f.state}</span>
          </div>
        ))}
      </div>

      <Link
        href="/settings"
        className={`settings${pathname === "/settings" ? " active" : ""}`}
      >
        <span>Settings</span>
      </Link>
    </nav>
  );
}
