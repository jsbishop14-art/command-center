import { redirect } from "next/navigation";
import { currentUser } from "@/lib/auth";
import { getBoard } from "@/lib/prefs";
import { getWeather, getZip, getLastRefreshAt } from "@/lib/feeds/store";
import { getFeedStatuses } from "@/lib/feeds/status";
import { listPending } from "@/lib/kanban/pending";
import { buildsAlerts } from "@/lib/builds/view";
import TopBar from "@/components/TopBar";
import Nav from "@/components/Nav";
import { featureOn } from "@/lib/assistant/features";
import { mayUseTexts, missedCallsCount, waitingCount } from "@/lib/texts/view";
import { reviewList } from "@/lib/sweep/run";
import { countNeedsYou } from "@/lib/needs/store";
import { USES_DAY_SCREEN } from "@/lib/day/settings";
import { openReceiptCount } from "@/lib/receipts/view";

export const dynamic = "force-dynamic";

const PERSONAL = [
  { key: "reminders", label: "Reminders", href: "/reminders" },
  { key: "shared_lists", label: "Lists", href: "/lists" },
  { key: "packages", label: "Packages", href: "/packages" },
  { key: "trips", label: "Trips", href: "/trips" },
];

// A short "x ago" label for the last refresh (handoff §2 top bar). Rendered on the server; it
// updates whenever the layout re-renders (navigation or after a refresh).
function agoLabel(iso: string | null): string {
  if (!iso) return "not yet";
  const mins = Math.max(0, Math.round((Date.now() - new Date(iso).getTime()) / 60000));
  if (mins < 1) return "just now";
  if (mins < 60) return `${mins}m ago`;
  const h = Math.round(mins / 60);
  return h < 24 ? `${h}h ago` : `${Math.round(h / 24)}d ago`;
}

export default function AppLayout({ children }: { children: React.ReactNode }) {
  const user = currentUser();
  // Signed-out users reach nothing but the sign-in page (spec check 2).
  if (!user) redirect("/signin");

  const board = getBoard(user.id, user.role);
  const zip = getZip();
  const weather = getWeather(zip);
  const feeds = getFeedStatuses();
  const inboxCount = listPending().length;
  const alerts = buildsAlerts();
  // null while the Needs you switch is off: the menu then has no such entry.
  const needsYou = featureOn("needs_you") ? countNeedsYou(board, new Date(), user.role) : null;
  // Josh's texts and calls are his: Christine's menu has no such entries (CC14 spec section 1).
  const mine = mayUseTexts(user.role);
  const texts = mine && featureOn("texts") ? waitingCount() : null;
  const calls = mine && (featureOn("missed_calls") || featureOn("voicemail")) ? missedCallsCount() : null;

  const summary = mine && featureOn("text_email_sweep") ? reviewList().length : null;

  // Money: both logins see these two (CC16).
  const receipts = featureOn("receipts") ? openReceiptCount() : null;
  const audit = featureOn("statement_audit");

  return (
    <div className="app-shell">
      <TopBar
        userName={user.display_name}
        board={board}
        weather={weather}
        zip={zip}
        refreshAgo={agoLabel(getLastRefreshAt())}
        bellCount={alerts.bell}
      />
      <div className="body">
        <Nav feeds={feeds} inboxCount={inboxCount} buildsBadge={alerts.needsJosh} needsYou={needsYou} texts={texts} calls={calls} summary={summary} receipts={receipts} audit={audit} day={USES_DAY_SCREEN.some(featureOn)} permits={featureOn("permits")} personal={PERSONAL.filter((p) => featureOn(p.key))} />
        <main className="main">{children}</main>
      </div>
    </div>
  );
}
