import Link from "next/link";
import BoardToggle from "./BoardToggle";
import RefreshButton from "./RefreshButton";
import SyncButton from "./sync/SyncButton";
import QuickAdd from "./kanban/QuickAdd";
import type { Board } from "@/lib/prefs";

// The tools at the top of every screen: search, Refresh, the bell, the board, Add and Sync.
export default function TopBar({ board, refreshAgo, bellCount = 0 }: { board: Board; refreshAgo: string; bellCount?: number }) {
  return (
    <header className="topbar">
      <form action="/kanban" method="get" className="topbar-search">
        <svg width="16" height="16" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round" aria-hidden="true">
          <circle cx="11" cy="11" r="6" />
          <path d="M20 20l-4.5-4.5" />
        </svg>
        <input type="search" name="q" placeholder="Search everything" aria-label="Search" />
      </form>
      <div className="space" />
      <RefreshButton ago={refreshAgo} />
      {/* The bell opens Builds: questions for Josh, the budget warning or hold, a rolled-back update. */}
      <Link href="/builds" className="icon-btn" aria-label={`Builds${bellCount ? `, ${bellCount} alerts` : ""}`} data-testid="bell">
        <svg width="18" height="18" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2" strokeLinejoin="round" aria-hidden="true">
          <path d="M6 16V11a6 6 0 0 1 12 0v5l2 2H4l2-2z" />
          <path d="M10 20a2 2 0 0 0 4 0" />
        </svg>
        {bellCount ? <span className="bell-count" data-testid="bell-count">{bellCount}</span> : null}
      </Link>
      <BoardToggle board={board} />
      <QuickAdd />
      <SyncButton />
    </header>
  );
}
