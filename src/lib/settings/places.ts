// Where everything on the Settings screen is (CC20 spec section 1 item 6): eleven categories, and for each
// which feature switches and which keys are in it. The counts beside the categories, the words "under Texts
// and calls" in the hints, and the old links all come from here, and a test holds it against the code's own
// lists of switches and keys. Safe to use in the browser.

export type Category = { key: string; label: string; blurb: string; features: string[]; secrets: string[] };
export const CATEGORIES: Category[] = [
  { key: "accounts", label: "Accounts", blurb: "The sign-ins other features depend on.", features: ["ez_connector"], secrets: ["ez_binder_api_key", "ez_binder_webhook_secret", "google_oauth_client_id", "google_oauth_client_secret"] },
  { key: "sweep", label: "Needs you and sweep", blurb: "What gets found for you, when, and how you hear about it.", features: ["needs_you", "text_email_sweep", "sweep_schedule", "promises", "leads", "prepare_it", "appointments", "text_approvals", "daily_recap", "reply_learning"], secrets: [] },
  { key: "messages", label: "Texts and calls", blurb: "Your messages, missed calls, spam and phone lookup.", features: ["texts", "urgent_texts", "send_replies", "missed_calls", "voicemail", "spam", "report_junk", "report_voicemail"], secrets: ["twilio_sid", "twilio_token", "ftc_api_key", "fcc_app_token"] },
  { key: "jobs", label: "Jobs and permits", blurb: "Checks on your crews, logs, punch lists and permits.", features: ["crew_check", "missing_logs", "punch_items", "permits"], secrets: [] },
  { key: "money", label: "Money and receipts", blurb: "Receipts, statements, payments and what clients owe.", features: ["receipts", "statement_audit", "payments", "overdue_invoices", "estimate_followups"], secrets: [] },
  { key: "day", label: "Calendar and day", blurb: "Calendars, your route, briefs and when alerts may reach you.", features: ["day_plan", "morning_brief", "weekly_preview", "prep_brief"], secrets: [] },
  { key: "home", label: "Home and family", blurb: "What you and Christine share.", features: ["reminders", "shared_lists", "hand_over", "packages", "trips"], secrets: [] },
  { key: "inbox", label: "Inbox and Kanban", blurb: "How notes get in, and who may change cards.", features: [], secrets: ["shortcut_token", "duet_token"] },
  { key: "software", label: "Software builds", blurb: "The projects on the Builds screen and their budget.", features: ["build_status"], secrets: ["github_token"] },
  { key: "claude", label: "Claude use", blurb: "How much Claude this app uses, and its limit.", features: ["token_meters"], secrets: [] },
  { key: "mac", label: "This Mac", blurb: "The Mac mini, its touch screen and updates.", features: ["outage_alert"], secrets: [] },
];

// The links from before CC20, still on items and problems already saved.
const OLD: Record<string, string> = { assistant: "claude", texts: "messages", "jobs-day": "jobs", "audit-accounts": "money" };
export const categoryOf = (hash: string): string | null => {
  const h = hash.replace(/^#/, "");
  return CATEGORIES.some((c) => c.key === h) ? h : (OLD[h] ?? null);
};
// Which category a Google sign-in belongs to, so connecting comes back to where it began.
export const placeOfGoogle = (target: string): string => (target.startsWith("cal:") ? "day" : target === "intake" ? "inbox" : target === "permits" ? "jobs" : "accounts");
