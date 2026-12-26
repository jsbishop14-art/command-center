// The menu as Josh drew it (CC20, docs/mockup/HomeNew): screens in groups, and screens that belong together
// under one entry with tabs. Which of them somebody has is decided here once, for the menu and the tabs. A tab
// that is not theirs, or whose feature is off, is not made at all. Every screen still checks for itself.

export type Icon = "home" | "check" | "clock" | "house" | "calendar" | "people" | "receipt" | "mail" | "chat" | "list" | "board" | "code" | "warning" | "screen" | "settings";
export type Tab = { label: string; href: string; count?: number; danger?: boolean };
export type Entry = { label: string; icon: Icon; tabs: Tab[] };
export type Group = { title: string; entries: Entry[] };

export type MenuFacts = {
  inboxCount: number;
  buildsBadge: number;
  needsYou: number | null; // null = no such screen: its switch is off, or it is not theirs
  texts: number | null;
  calls: number | null;
  summary: number | null;
  receipts: number | null;
  audit: boolean;
  day: boolean;
  permits: boolean;
  reminders: boolean;
  lists: boolean;
  packages: boolean;
  trips: boolean;
  handOver: boolean;
};

// One entry with tabs. With a single tab left it carries that screen's own name.
const joined = (label: string, icon: Icon, tabs: (Tab | false)[]): Entry[] => {
  const has = tabs.filter((t): t is Tab => !!t);
  return has.length ? [{ label: has.length === 1 ? has[0].label : label, icon, tabs: has }] : [];
};
const one = (label: string, icon: Icon, href: string, more: Partial<Tab> = {}): Entry => ({ label, icon, tabs: [{ label, href, ...more }] });

export function buildMenu(f: MenuFacts): Group[] {
  return [
    {
      title: "",
      entries: [one("Home", "home", "/home"), ...(f.needsYou === null ? [] : [one("Needs you", "check", "/needs-you", { count: f.needsYou })]), ...(f.day ? [one("Day", "clock", "/day")] : [])],
    },
    {
      title: "Work",
      entries: [
        one("Jobs and projects", "house", "/projects"),
        ...joined("Schedule and permits", "calendar", [{ label: "Schedule", href: "/schedule" }, f.permits && { label: "Permits", href: "/permits" }]),
        ...joined("Deals and contacts", "people", [{ label: "Deals", href: "/deals" }, { label: "Contacts", href: "/contacts" }]),
        ...joined("Money and receipts", "receipt", [{ label: "Money", href: "/money" }, f.receipts !== null && { label: "Receipts", href: "/receipts", count: f.receipts }, f.audit && { label: "Statement audit", href: "/audit" }]),
      ],
    },
    {
      title: "Messages",
      entries: [
        ...joined("Inbox", "mail", [{ label: "Inbox", href: "/inbox", count: f.inboxCount }, { label: "Awaiting reply", href: "/awaiting" }]),
        ...joined("Texts and calls", "chat", [
          f.texts !== null && { label: "Texts", href: "/texts", count: f.texts },
          f.calls !== null && { label: "Missed calls", href: "/missed-calls", count: f.calls },
          f.summary !== null && { label: "Summary", href: "/summary", count: f.summary },
          { label: "Phone lookup", href: "/phone" },
        ]),
      ],
    },
    {
      title: "Home",
      entries: [
        ...joined("Lists and reminders", "list", [
          f.lists && { label: "Lists", href: "/lists" },
          f.reminders && { label: "Reminders", href: "/reminders" },
          f.packages && { label: "Packages", href: "/packages" },
          f.trips && { label: "Trips", href: "/trips" },
          f.handOver && { label: "Handed over", href: "/given" },
        ]),
        one("Kanban", "board", "/kanban"),
      ],
    },
  ];
}

// At the foot of the menu.
export const footMenu = (f: MenuFacts): Entry[] => [one("Builds", "code", "/builds", { count: f.buildsBadge, danger: true }), one("Problems", "warning", "/kanban/problems"), one("Touch screen", "screen", "/touch"), one("Settings", "settings", "/settings")];

// The tab a page belongs to: the longest address it starts with, so /kanban/problems is not Kanban.
export function tabAt(entries: Entry[], pathname: string): { entry: Entry; tab: Tab } | null {
  const hits = entries.flatMap((entry) => entry.tabs.map((tab) => ({ entry, tab }))).filter(({ tab }) => pathname === tab.href || pathname.startsWith(`${tab.href}/`));
  return hits.sort((a, b) => b.tab.href.length - a.tab.href.length)[0] ?? null;
}
export const slug = (label: string): string => label.toLowerCase().replace(/ /g, "-");
