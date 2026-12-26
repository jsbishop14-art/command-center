import { getDb } from "@/lib/db";
import { publicAddress } from "@/lib/feeds/google";
import { addressOfStop } from "@/lib/day/stops";
import { allowedAddress } from "@/lib/mail/send";
import type { NeedsAction } from "@/lib/needs/store";
import { cityLink } from "@/lib/permits/sheet";
import { trackingPage } from "@/lib/personal/tracking";
import { getItem } from "@/lib/sweep/items";
import { address } from "@/lib/texts/keys";
import type { Role } from "@/lib/users";

// The link on every step left to Josh (CC19 spec section 3). A link is made only from the app's own ids: a
// thread key, a voicemail's row, a sweep item, an EZ Binder job, a Gmail id, a date. Never from the words of
// a message, so a message cannot plant one. Inside the app it is a page, /go/<kind>/<id>, which checks who is
// asking and then opens the real place. In a text or an email it is a full address on its own line.

export type Place =
  | { to: "text"; id: string } // a texts thread key
  | { to: "voicemail"; id: number }
  | { to: "appointment"; id: number } // the sweep item that holds the EZ Binder appointment
  | { to: "job"; id: string }
  | { to: "ezbinder" }
  | { to: "mail"; id: string } // a Gmail message or thread
  | { to: "drafts" }
  | { to: "sent" }
  | { to: "calendar"; id: string } // a day
  | { to: "permit"; id: string } // the city's public page of a permit in the tracker (CC17)
  | { to: "map"; id: string } // an appointment, opened in Maps with its address
  | { to: "reminder"; id: number } // the web page he typed on a reminder (CC18)
  | { to: "package"; id: number } // the carrier's own tracking page
  | { to: "place"; id: number }; // a booking of a trip, its address opened in Maps

// Made from Josh's messages or in his mailbox, so nobody else may open them.
const ONLY_JOSH: Place["to"][] = ["text", "voicemail", "appointment", "mail", "drafts", "sent"];
const LABEL: Record<Place["to"], string> = {
  text: "Open in Messages", voicemail: "Open the voicemail", appointment: "Open in EZ Binder", job: "Open in EZ Binder", ezbinder: "Open EZ Binder",
  mail: "Open the email", drafts: "Open Gmail drafts", sent: "Open Gmail's Sent folder", calendar: "Open the calendar",
  permit: "Open the city's page", map: "Open in Maps", reminder: "Open the link", package: "Track it", place: "Open in Maps",
};

export const EZB_SITE = "https://ezcontractorbinder.com";

// Google Cloud's own page for turning a service on. The Problems screen links to it when Google says it is off.
export const GOOGLE_API_PAGE = {
  gmail: "https://console.cloud.google.com/apis/library/gmail.googleapis.com",
  calendar: "https://console.cloud.google.com/apis/library/calendar-json.googleapis.com",
  sheets: "https://console.cloud.google.com/apis/library/sheets.googleapis.com",
} as const;

// EZ Binder's own link to a job or an appointment, kept only when it is a plain address on its own site.
export function ezLink(raw: string): string {
  return /^https:\/\/ezcontractorbinder\.com\/[\w\-/]*(\?[\w\-=&]*)?$/.test(raw) ? raw : "";
}

export const go = (p: Place): string => `/go/${p.to}/${"id" in p ? encodeURIComponent(String(p.id)) : "open"}`;
// The button on a Needs you item.
export const linkTo = (p: Place, label = LABEL[p.to]): NeedsAction => ({ kind: "link", label, href: go(p), ...(ONLY_JOSH.includes(p.to) ? { josh: true as const } : {}) });
// The job in EZ Binder, or EZ Binder itself when there is no job.
export const jobPlace = (projectId: string | null | undefined): Place => (projectId ? { to: "job", id: projectId } : { to: "ezbinder" });

const PERSON = /^(p:\d{10}|p:\+\d{8,15}|e:[^\s/@?&#%"'<>]+@[a-z0-9.-]+)$/;
const isGroup = (key: string) => !!getDb().prepare("SELECT 1 FROM texts_threads WHERE key = ? AND kind = 'group'").get(key);

// What /go/<kind>/<id> means, or null when it is not something the app could have made.
export function toPlace(kind: string, id: string): Place | null {
  if (kind === "text") return PERSON.test(id) || isGroup(id) ? { to: "text", id } : null;
  if (kind === "voicemail" || kind === "appointment" || kind === "reminder" || kind === "package" || kind === "place") return /^\d{1,12}$/.test(id) ? { to: kind, id: Number(id) } : null;
  if (kind === "job" || kind === "mail") return /^[\w-]{1,80}$/.test(id) ? { to: kind, id } : null;
  if (kind === "calendar") return /^\d{4}-\d{2}-\d{2}$/.test(id) ? { to: "calendar", id } : null;
  if (kind === "permit" || kind === "map") return /^[a-f0-9]{16}$/.test(id) ? { to: kind, id } : null;
  if (kind === "ezbinder" || kind === "drafts" || kind === "sent") return id === "open" ? { to: kind } : null;
  return null;
}

export const mayOpen = (p: Place, viewer: Role | null): boolean => viewer === "josh" || (!!viewer && !ONLY_JOSH.includes(p.to));

const jobLink = (id: string): string => ezLink((getDb().prepare("SELECT link FROM texts_jobs WHERE project_id = ?").get(id) as { link: string } | undefined)?.link ?? "");
// His work account, in case the browser is signed in to more than one.
const google = (site: string) => `https://${site}/u/${encodeURIComponent(allowedAddress("summary") || "0")}`;

// The real place. sms: opens that very thread in Messages; vmshow: is the Phone app's own name for voicemail.
export function realAddress(p: Place): string {
  switch (p.to) {
    case "text":
      return PERSON.test(p.id) ? `sms:${address(p.id)}` : `/texts?t=${encodeURIComponent(p.id)}`;
    case "voicemail":
      return "vmshow:";
    case "appointment": {
      const d = getItem(p.id)?.data;
      return ezLink(d?.appointment?.link ?? "") || (d?.projectId ? jobLink(d.projectId) : "") || EZB_SITE;
    }
    case "job":
      return jobLink(p.id) || EZB_SITE;
    case "ezbinder":
      return EZB_SITE;
    case "mail":
      return `${google("mail.google.com/mail")}/#all/${p.id}`;
    case "drafts":
      return `${google("mail.google.com/mail")}/#drafts`;
    case "sent":
      return `${google("mail.google.com/mail")}/#sent`;
    case "calendar":
      return `${google("calendar.google.com/calendar")}/r/day/${p.id.split("-").map(Number).join("/")}`;
    case "permit":
      return cityLink((getDb().prepare("SELECT link FROM permits WHERE key = ?").get(p.id) as { link: string } | undefined)?.link ?? "") || "/permits";
    case "map": {
      const to = addressOfStop(p.id);
      return to ? `https://maps.apple.com/?daddr=${encodeURIComponent(to)}&dirflg=d` : "/day";
    }
    case "reminder": {
      const r = getDb().prepare("SELECT link FROM reminders WHERE id = ? AND removed_at IS NULL").get(p.id) as { link: string } | undefined;
      return r?.link.startsWith("https://") ? r.link : "/reminders";
    }
    case "package": {
      const r = getDb().prepare("SELECT carrier, tracking FROM packages WHERE id = ?").get(p.id) as { carrier: string; tracking: string } | undefined;
      return (r && trackingPage(r.carrier, r.tracking)) || "/packages";
    }
    case "place": {
      const r = getDb().prepare("SELECT address FROM trip_parts WHERE id = ?").get(p.id) as { address: string } | undefined;
      return r?.address ? `https://maps.apple.com/?daddr=${encodeURIComponent(r.address)}` : "/trips";
    }
  }
}

// The same link for a text or an email. A web address goes in as it is. Messages, voicemail and the app's
// own pages go through the app's public address, because phones make only web addresses tappable. Without a
// public address a thread is still given as an sms: link, and a page of the app cannot be reached at all.
export function outside(href: string): string | null {
  const base = publicAddress();
  const m = /^\/go\/([a-z]+)\/([^/?#]+)$/.exec(href);
  const p = m ? toPlace(m[1], decodeURIComponent(m[2])) : null;
  if (m && !p) return null;
  const real = p ? realAddress(p) : "";
  if (real.startsWith("https://")) return real;
  if (base) return `${base}${href}`;
  if (real.startsWith("sms:")) return real;
  const t = /^\/texts\?t=([^&#]+)$/.exec(href);
  const key = t ? decodeURIComponent(t[1]) : "";
  return PERSON.test(key) ? `sms:${address(key)}` : null;
}

// Web addresses in words that came from a message or from Claude are never repeated in a summary, so the
// only addresses in it are the app's own. The words stay as they are on the item itself.
const ANY_LINK =
  /\b(?:[a-z][a-z0-9+.-]{1,20}:\/\/|www\.)\S+|\b(?:sms|tel|mailto|facetime|vmshow):\S+|(?<![@\w])[a-z0-9-]+(?:\.[a-z0-9-]+)*\.(?:com|net|org|info|biz|co|io|ly|me|app|link|xyz|top|site|online|shop|gl|us|cc|ru|cn)\b(?:\/\S*)?/gi;
export const withoutLinks = (s: string): string => s.replace(ANY_LINK, "[link]");
