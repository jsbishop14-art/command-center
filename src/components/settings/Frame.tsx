"use client";

import { useEffect, useRef, useState } from "react";
import { categoryOf, CATEGORIES } from "@/lib/settings/places";

// Settings, one category at a time, with a search across every card (docs/mockup/SettingsNew). Every card is
// on the page all along, so nothing typed is lost by looking at another category, and a link such as
// /settings#money opens the right one.
export default function Frame({ left, cards }: { left: Record<string, number>; cards: Record<string, React.ReactNode> }) {
  const [at, setAt] = useState(CATEGORIES[0].key);
  const [q, setQ] = useState("");
  const [hits, setHits] = useState<string[]>([]);
  const body = useRef<HTMLDivElement>(null);

  useEffect(() => {
    const open = () => {
      const to = categoryOf(window.location.hash);
      if (to) {
        setAt(to);
        setQ("");
        if (window.innerWidth < 768) requestAnimationFrame(() => body.current?.scrollIntoView());
      }
    };
    open();
    window.addEventListener("hashchange", open);
    return () => window.removeEventListener("hashchange", open);
  }, []);

  // The words on a card are the server's, so the search reads them where they are.
  const words = q.trim().toLowerCase().split(/\s+/).filter(Boolean);
  const find = words.join(" ");
  useEffect(() => {
    const found = new Set<string>();
    for (const c of body.current?.querySelectorAll<HTMLElement>(".set-card") ?? []) {
      const said = `${c.textContent} ${c.closest<HTMLElement>("[data-cat]")?.dataset.label}`.toLowerCase();
      const hit = find.split(" ").every((w) => said.includes(w));
      c.hidden = !!find && !hit;
      if (find && hit) found.add(c.closest<HTMLElement>("[data-cat]")!.dataset.cat!);
    }
    setHits([...found]);
  }, [find]);

  const pick = (key: string) => {
    setAt(key);
    setQ("");
    window.history.replaceState(null, "", `#${key}`);
    // On a phone the list is above the cards, so what was picked is brought up.
    if (window.innerWidth < 768) requestAnimationFrame(() => body.current?.scrollIntoView());
  };
  return (
    <div className="settings" data-testid="settings">
      <div className="settings-top">
        <h1>Settings</h1>
        <input type="search" className="settings-search" placeholder="Search settings" aria-label="Search settings" value={q} onChange={(e) => setQ(e.target.value)} data-testid="settings-search" />
      </div>
      <div className="settings-body">
        <nav className="settings-cats" aria-label="Settings categories">
          {CATEGORIES.map((c) => (
            <button key={c.key} type="button" aria-current={!find && at === c.key ? "true" : undefined} onClick={() => pick(c.key)} data-testid={`cat-${c.key}`}>
              <span>{c.label}</span>
              {left[c.key] ? <span className="left-count" aria-label={`${left[c.key]} to finish`} data-testid={`left-${c.key}`}>{left[c.key]}</span> : null}
            </button>
          ))}
        </nav>
        <div ref={body}>
          {CATEGORIES.map((c) => (
            <div key={c.key} className="settings-cat" hidden={find ? !hits.includes(c.key) : at !== c.key} data-cat={c.key} data-label={c.label} data-testid={`settings-${c.key}`}>
              <header>
                <h2>{c.label}</h2>
                <span className="subtle">{c.blurb}</span>
              </header>
              {cards[c.key]}
            </div>
          ))}
          {find && !hits.length ? <p data-testid="settings-none">Nothing in Settings says that.</p> : null}
        </div>
      </div>
    </div>
  );
}
