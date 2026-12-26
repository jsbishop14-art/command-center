"use client";

import Link from "next/link";
import { usePathname } from "next/navigation";
import { slug, tabAt, type Entry } from "./menu";

// The tabs across a screen that joins several, such as Texts and calls. A screen on its own has none.
export default function ScreenTabs({ entries }: { entries: Entry[] }) {
  const here = tabAt(entries, usePathname());
  if (!here || here.entry.tabs.length < 2) return null;
  return (
    <nav className="screen-tabs" aria-label={here.entry.label} data-testid="screen-tabs">
      {here.entry.tabs.map((t) => (
        <Link key={t.href} href={t.href} className={t === here.tab ? "active" : undefined} aria-current={t === here.tab ? "page" : undefined}>
          {t.label}
          {t.count ? <span className="pill-count" data-testid={`tab-count-${slug(t.label)}`}>{t.count}</span> : null}
        </Link>
      ))}
    </nav>
  );
}
