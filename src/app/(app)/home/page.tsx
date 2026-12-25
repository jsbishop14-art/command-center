import Link from "next/link";
import { redirect } from "next/navigation";
import { currentUser } from "@/lib/auth";
import { getBoard, getHomeLayout, type Board } from "@/lib/prefs";
import { todayEastern, nowEastern } from "@/lib/kanban/time";
import { eventsOnDate, connectedFeeds, type DayEvent } from "@/lib/feeds/store";
import { gmailConnected } from "@/lib/feeds/gmail";
import { go } from "@/lib/links";
import { inboxNotes, awaitingItems } from "@/lib/feeds/inbox-view";
import { inProgressCards, cardsDueOn } from "@/lib/kanban/view";
import type { Card } from "@/lib/kanban/types";
import HomePanels, { type PanelSpec } from "@/components/home/HomePanels";
import InboxNotes from "@/components/home/InboxNotes";
import AwaitingReply from "@/components/home/AwaitingReply";
import ProjectsGrid from "@/components/home/ProjectsGrid";
import { buildProjects } from "@/lib/deals/projects";
import MoneyTiles from "@/components/ezbinder/MoneyTiles";
import ScheduleGridView from "@/components/ezbinder/ScheduleGrid";
import { moneyTiles, scheduleGrid } from "@/lib/ezbinder/view";

import NeedsItemRow from "@/components/assistant/NeedsItemRow";
import { featureOn } from "@/lib/assistant/features";
import { listNeedsYou } from "@/lib/needs/store";
import { snoozeDefault } from "@/lib/needs/view";
import BriefSections from "@/components/day/BriefSections";
import HomePersonal from "@/components/personal/HomePersonal";
import { briefReady, morningBrief } from "@/lib/day/briefs";
import { punchCounts } from "@/lib/jobs/punch";
import { homeSummary } from "@/lib/sweep/view";
import { mayUseTexts } from "@/lib/texts/view";

export const dynamic = "force-dynamic";

// Time of day from an ISO string, shown as-is (the stub stores Eastern-offset times).
function fmtTime(iso: string): string {
  const m = /T(\d{2}):(\d{2})/.exec(iso);
  if (!m) return "";
  let h = Number(m[1]);
  const mm = m[2];
  const ap = h < 12 ? "AM" : "PM";
  h = h % 12 || 12;
  return `${h}:${mm} ${ap}`;
}

function TodayPanel({
  events,
  due,
  anyConnected,
}: {
  events: DayEvent[];
  due: Card[];
  anyConnected: boolean;
}) {
  const empty = events.length === 0 && due.length === 0;
  return (
    <>
      <div className="today-legend">
        <span>
          <span className="sw" style={{ background: "#16181D" }} />
          Josh work
        </span>
        <span>
          <span className="sw" style={{ background: "#8A8F99" }} />
          Josh personal
        </span>
        <span>
          <span className="sw" style={{ background: "#2F5BD3" }} />
          Christine
        </span>
      </div>
      {events.map((e) => (
        <div key={e.id} className="today-row" data-testid="today-event">
          <div className="t">{e.allDay ? "All day" : fmtTime(e.startsAt)}</div>
          <div className="bar" style={{ background: e.color }} data-color={e.color} />
          <div className="main">
            <div className="title">{e.title}</div>
            <div className="sub">
              {e.label}
              {e.location ? ` · ${e.location}` : ""}
            </div>
          </div>
        </div>
      ))}
      {due.map((c) => (
        <div key={c.id} className="today-row" data-testid="today-due">
          <div className="t">Due</div>
          <div className="bar" style={{ background: "#C2410C" }} data-color="#C2410C" />
          <div className="main">
            <div className="title">{c.title}</div>
            <div className="sub">Kanban{c.project ? ` · ${c.project}` : ""}</div>
          </div>
        </div>
      ))}
      {empty ? (
        <p className="subtle" data-testid="today-empty">
          {anyConnected
            ? "Nothing on the calendars or due today."
            : "No calendars connected yet. Connect them in Settings."}
        </p>
      ) : null}
    </>
  );
}

function KanbanPanel({ cards }: { cards: Card[] }) {
  if (cards.length === 0) return <p className="subtle">No cards in progress on this board.</p>;
  return (
    <>
      {cards.map((c) => (
        <Link key={c.id} href={`/kanban?card=${c.id}`} className="home-kb-card" data-testid="home-kb-card">
          <div className="row">
            <span className={`kb-chip ${c.area === "personal" ? "personal" : c.area === "family" ? "family" : ""}`}>
              {c.area[0].toUpperCase() + c.area.slice(1)}
            </span>
            <span style={{ flex: 1 }} />
            <span className="mono subtle">{c.due ?? ""}</span>
          </div>
          <div className="title">{c.title}</div>
        </Link>
      ))}
    </>
  );
}

// The rest are one press away, so a long list never pushes the day off the screen.
const HOME_NEEDS = 8;

export default function HomePage() {
  const user = currentUser();
  if (!user) redirect("/signin");

  const board = getBoard(user.id, user.role) as Board;
  const layout = getHomeLayout(user.id);
  const date = todayEastern();
  const events = eventsOnDate(date);
  const due = cardsDueOn(board, date);
  const doing = inProgressCards(board);
  const anyConnected = connectedFeeds().length > 0;
  const notes = inboxNotes();
  const awaiting = awaitingItems(new Date(nowEastern()));
  const gmailOn = gmailConnected();
  const projects = buildProjects(board);
  const tiles = moneyTiles();
  const grid = scheduleGrid({ today: date });

  const needs = featureOn("needs_you") ? listNeedsYou(board, new Date(), user.role) : null;
  const until = snoozeDefault();
  // Made from Josh's messages, so it is on his Home only.
  const summary = mayUseTexts(user.role) && board === "josh" ? homeSummary() : null;

  const brief = briefReady() ? morningBrief(board === "bishops" ? user.role : board, user.role) : null;

  const panels: PanelSpec[] = [
    { key: "today", title: "Today", body: <TodayPanel events={events} due={due} anyConnected={anyConnected} /> },
    {
      key: "inbox",
      title: "Inbox",
      count: notes.length,
      openHref: "/inbox",
      body: <InboxNotes notes={notes} />,
    },
    {
      key: "awaiting",
      title: "Awaiting reply",
      count: gmailOn ? awaiting.length : null,
      body: <AwaitingReply items={awaiting} gmailConnected={gmailOn} draftsHref={user.role === "josh" ? go({ to: "drafts" }) : null} />,
    },
    {
      key: "kanban",
      title: "Kanban · in progress",
      count: doing.length,
      openHref: "/kanban",
      body: <KanbanPanel cards={doing} />,
    },
  ];

  return (
    <>
      <h1 className="sr-only">Home</h1>

      {brief && brief.length ? (
        <section className="card" data-testid="home-brief">
          <h2>Morning brief</h2>
          <BriefSections sections={brief} />
        </section>
      ) : null}

      {summary ? (
        <section className="card" data-testid="home-summary">
          <div className="gc-head">
            <h2>Last summary</h2>
            <Link href="/summary" className="subtle" data-testid="home-summary-open">Open</Link>
          </div>
          <pre className="summary-words">{summary}</pre>
        </section>
      ) : null}

      {needs ? (
        <section className="card" data-testid="home-needs">
          <div className="gc-head">
            <h2>Needs you{needs.length ? ` · ${needs.length}` : ""}</h2>
            <Link href="/needs-you" className="subtle" data-testid="home-needs-open">
              Open
            </Link>
          </div>
          {needs.length === 0 ? <p className="subtle">Nothing needs you on this board.</p> : null}
          {needs.slice(0, HOME_NEEDS).map((i) => (
            <NeedsItemRow key={i.id} item={i} snoozeDefault={until} />
          ))}
          {needs.length > HOME_NEEDS ? <Link href="/needs-you">{needs.length - HOME_NEEDS} more</Link> : null}
        </section>
      ) : null}

      <HomePersonal viewer={user.role} />

      <MoneyTiles tiles={tiles} />

      <HomePanels panels={panels} initialOrder={layout.order} initialCollapsed={layout.collapsed} />

      <ProjectsGrid cards={projects} punch={Object.fromEntries(punchCounts().map((j) => [j.name.toLowerCase(), j.open]))} />

      <section className="card gc-schedule">
        <div className="gc-head">
          <h2>GC schedule · next 2 weeks</h2>
          <Link href="/schedule" className="subtle">
            Open schedule
          </Link>
        </div>
        <div className="gc-legend">
          <span>
            <span className="sw" style={{ background: "#15803D" }} /> Active
          </span>
          <span>
            <span className="sw" style={{ background: "#B45309" }} /> Sold, not started
          </span>
          <span>
            <span className="sw dashed" /> Proposal (you, rule or Claude)
          </span>
        </div>
        <ScheduleGridView grid={grid} />
      </section>
    </>
  );
}
