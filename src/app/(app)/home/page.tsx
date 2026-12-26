import Link from "next/link";
import { redirect } from "next/navigation";
import NeedsItemRow from "@/components/assistant/NeedsItemRow";
import HomeTile from "@/components/home/HomeTile";
import Pills from "@/components/home/Pills";
import { DayEntries, Dots } from "@/components/week/parts";
import PhoneWeek from "@/components/week/PhoneWeek";
import WeekTable from "@/components/week/WeekTable";
import { featureOn } from "@/lib/assistant/features";
import { currentUser } from "@/lib/auth";
import { planUsage } from "@/lib/claude/usage";
import { dayPlan, timeOf } from "@/lib/day/plan";
import { dayLabel } from "@/lib/day/settings";
import { refOf } from "@/lib/day/stops";
import { moneyTiles } from "@/lib/ezbinder/view";
import { getWeather, getZip } from "@/lib/feeds/store";
import { ago, forHome, greeting, homeOrder, needWords, permitLines, tagOf, tileButton } from "@/lib/home/view";
import { punchCounts } from "@/lib/jobs/punch";
import { todayEastern } from "@/lib/kanban/time";
import { cardsDueOn } from "@/lib/kanban/view";
import { listNeedsYou } from "@/lib/needs/store";
import { snoozeDefault } from "@/lib/needs/view";
import { getBoard } from "@/lib/prefs";
import { weekView, type WeekView } from "@/lib/week/view";

export const dynamic = "force-dynamic";

const TILES = 4;
const MONEY: Record<string, string> = { "Open A/R": "Owed to you" };

// When to leave for each stop of today, by the week's own ids. Empty while the day plan is off.
function leaveNotes(view: WeekView, owner: "josh" | "christine", date: string): Record<string, string> {
  if (!featureOn("day_plan")) return {};
  const by = new Map(dayPlan(owner, date).stops.filter((s) => s.leaveBy).map((s) => [s.ref, `Leave by ${timeOf(s.leaveBy!)}`]));
  const out: Record<string, string> = {};
  for (const e of view.days[0].items.flatMap((i) => i.entries)) {
    const said = e.source === "ez" ? undefined : by.get(refOf(e.source, e.id.slice(e.source.length + 1, -11)));
    if (said) out[e.id] = said;
  }
  return out;
}

// Home (CC20, docs/mockup/HomeNew and HomePhone). One page for both: the phone leaves out what .desk-only
// marks and shows what .phone-only marks. The week on both comes from the one weekView, so they never differ.
export default function HomePage() {
  const user = currentUser();
  if (!user) redirect("/signin");
  const now = new Date();
  const date = todayEastern(now);
  const board = getBoard(user.id, user.role);
  const until = snoozeDefault(now);

  const needs = featureOn("needs_you") ? homeOrder(forHome(listNeedsYou(board, now, user.role), board), now) : null;
  const [first, ...rest] = needs ?? [];
  const view = weekView(now);
  const notes = leaveNotes(view, board === "christine" ? "christine" : "josh", date);
  const due = cardsDueOn(board, date);
  const weather = getWeather(getZip());
  const money = moneyTiles();
  const plan = featureOn("token_meters") ? planUsage(now) : null;
  const permits = featureOn("permits") ? permitLines(now, view.days[0]) : null;
  const punch = Object.fromEntries(punchCounts().filter((j) => j.open).map((j) => [j.name.toLowerCase(), `${j.open} punch item${j.open === 1 ? "" : "s"}`]));
  const nothing = !view.days[0].items.length && !view.days[0].asks.length && !view.days[0].noCrew.length && !due.length;
  const longDate = new Date(`${date}T12:00:00Z`).toLocaleDateString("en-US", { weekday: "long", month: "long", day: "numeric", timeZone: "UTC" });
  const temp = weather ? `, ${weather.tempF}°` : "";

  return (
    <div className="home" data-testid="home">
      <header>
        <h1>
          {greeting(user.display_name, now)}
          {needs ? <span className="desk-only">. {needWords(needs.length)}</span> : null}
        </h1>
        <div className="subtle phone-only">{longDate}{temp}</div>
      </header>

      <Pills viewer={user.role} board={board} now={now} />

      <div className={`home-top${needs ? "" : " no-left"}`}>
        {needs ? (
          <div className="home-left" data-testid="home-needs">
            {first ? (
              <section className="hero" aria-label="First up" data-testid="home-first">
                <div className="hero-head"><span>First up, {first.sourceLabel}</span><span>{ago(first.arrivedAt, now)}</span></div>
                <NeedsItemRow key={first.id} item={first} snoozeDefault={until} first />
              </section>
            ) : (
              <section className="card"><h2>Nothing needs you</h2><p className="subtle">What comes up shows here first.</p></section>
            )}
            {rest.length ? (
              <div className="tiles" data-testid="home-tiles">
                {rest.slice(0, TILES).map((i) => (
                  <HomeTile key={i.id} until={until} tile={{ id: i.id, key: `${i.source}-${i.sourceRef}`, tag: tagOf(i), title: i.title, under: i.job || i.detail.slice(0, 110), button: tileButton(i), later: !i.pinned }} />
                ))}
              </div>
            ) : null}
            {rest.length > TILES ? <Link href="/needs-you" data-testid="home-needs-more">{rest.length - TILES} more in Needs you</Link> : null}
          </div>
        ) : null}

        <div className="home-side">
          <section className="card" aria-label="Today" data-testid="today-card">
            <div className="side-head">
              <h2>Today</h2>
              <span className="subtle desk-only" data-testid="weather">{dayLabel(date).replace(/^(\w+) /, "$1, ")}, <span data-testid="weather-temp">{weather ? `${weather.tempF}°` : "—°"}</span></span>
            </div>
            {weather ? <div className="subtle small desk-only">{weather.conditions}, high {weather.hiF}°, low {weather.loF}°, rain {weather.rainPct}%</div> : null}
            <DayEntries day={view.days[0]} apart={view.apart} notes={notes} />
            {due.map((c) => (
              <Link key={c.id} href={`/kanban?card=${c.id}`} className="entry-line due-card" data-testid="today-due">
                <span className="t all">Due</span>
                <span className="what"><b>{c.title}</b><Dots from={[["due", "Kanban"]]} /></span>
              </Link>
            ))}
            {nothing ? <p className="subtle" data-testid="today-empty">Nothing on the calendars or due today.</p> : null}
          </section>

          {permits ? (
            <section className="card phone-only" aria-label="Permits" data-testid="home-permits">
              <h2>Permits</h2>
              {permits.length === 0 ? <p className="subtle">No permit dates coming up.</p> : null}
              {permits.map((p) => (
                <Link key={p.key} href="/permits" className="permit-line">
                  <span><b>{p.name}</b><span className="subtle">{p.text}</span></span>
                  <span className={`due-tag${p.soon ? " soon" : ""}`}>{p.tag}</span>
                </Link>
              ))}
            </section>
          ) : null}

          <section className="card money-card" aria-label="Money">
            <h2>Money</h2>
            {money ? (
              money.map((t) => (
                <div key={t.label} className={`money-line${t.label === "Over 30 days" && !/^\$0\.00$/.test(t.value) ? " late" : ""}`}>
                  <span>{MONEY[t.label] ?? t.label}</span>
                  <strong data-testid={`money-${t.label.toLowerCase().replace(/[^a-z0-9]+/g, "-")}`}>{t.value}</strong>
                </div>
              ))
            ) : (
              <p className="subtle" data-testid="money-waiting">Waiting on EZ Binder.</p>
            )}
          </section>

          {plan ? (
            <section className="card claude-card" aria-label="Claude this week" data-testid="home-claude">
              <div className="side-head"><span>Claude this week</span><b>{plan.pct === null ? "not read" : `${plan.pct}%`}</b></div>
              {plan.pct === null ? null : <div className="meter"><span style={{ width: `${Math.min(100, plan.pct)}%` }} /></div>}
            </section>
          ) : null}
        </div>
      </div>

      <WeekTable view={view} notes={punch} />
      <PhoneWeek view={view} notes={{}} />
    </div>
  );
}
