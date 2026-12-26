"use client";

import { useTransition } from "react";
import { refreshAction } from "@/app/actions";

// Refresh: reads the calendars, the weather, Gmail and EZ Binder now. Ordinary code, no AI. The words
// beside the arrow say when it last ran.
export default function RefreshButton({ ago }: { ago: string }) {
  const [pending, start] = useTransition();
  return (
    <button className="icon-btn" type="button" data-testid="refresh" aria-label={`Refresh, last ${ago}`} title="Reads the calendars, weather, Gmail and EZ Binder now. No AI." disabled={pending} onClick={() => start(() => refreshAction())}>
      <svg width="16" height="16" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round" aria-hidden="true">
        <path d="M20 11a8 8 0 0 0-14.3-4.9L4 8" />
        <path d="M4 3v5h5" />
        <path d="M4 13a8 8 0 0 0 14.3 4.9L20 16" />
        <path d="M20 21v-5h-5" />
      </svg>
      <span className="subtle">{pending ? "Refreshing…" : ago}</span>
    </button>
  );
}
