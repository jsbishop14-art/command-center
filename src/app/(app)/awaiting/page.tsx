import { redirect } from "next/navigation";
import AwaitingReply from "@/components/home/AwaitingReply";
import { currentUser } from "@/lib/auth";
import { gmailConnected } from "@/lib/feeds/gmail";
import { awaitingItems } from "@/lib/feeds/inbox-view";
import { nowEastern } from "@/lib/kanban/time";
import { go } from "@/lib/links";

export const dynamic = "force-dynamic";

// Awaiting reply, beside Inbox (CC20): what was a panel on Home, on a screen of its own.
export default function AwaitingPage() {
  const user = currentUser();
  if (!user) redirect("/signin");
  return (
    <div className="card">
      <h1>Awaiting reply</h1>
      <p className="subtle">Emails you sent that nobody has answered. Nudge writes a Gmail draft. It never sends.</p>
      <AwaitingReply items={awaitingItems(new Date(nowEastern()))} gmailConnected={gmailConnected()} draftsHref={user.role === "josh" ? go({ to: "drafts" }) : null} />
    </div>
  );
}
