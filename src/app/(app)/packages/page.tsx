import { redirect } from "next/navigation";
import Press from "@/components/personal/Press";
import { featureOn } from "@/lib/assistant/features";
import { listAssistantProblems } from "@/lib/assistant/problems";
import { currentUser } from "@/lib/auth";
import { dayLabel } from "@/lib/day/settings";
import { todayEastern } from "@/lib/kanban/time";
import { go } from "@/lib/links";
import { canTrack, isLate, lastLook, listPackages, STATUS_LABEL } from "@/lib/personal/packages";
import { whenLabel } from "@/lib/when";

export const dynamic = "force-dynamic";

// Packages on their way (CC18 spec section 1). Every line says how old its news is: the time of its last email.
export default function PackagesPage() {
  const user = currentUser();
  if (!user) redirect("/signin");
  if (!featureOn("packages")) redirect("/home");
  const list = listPackages();
  const today = todayEastern();
  const read = lastLook();
  const problem = listAssistantProblems().find((p) => p.key === "packages:read");
  return (
    <div className="card">
      <h1>Packages</h1>
      <p className="subtle">
        {read ? `Email read ${whenLabel(read)}. ` : "No email has been read yet. "}
        Made from shipping emails in the Gmail accounts connected in Settings. A package leaves this list 3 days after it is delivered.
      </p>
      {problem ? <p className="error" role="alert">{problem.reason}</p> : null}
      {list.length ? null : <p data-testid="packages-none">Nothing on its way.</p>}
      {list.map((p) => (
        <div key={p.id} className="personal-row" data-testid={`package-${p.id}`}>
          <div className="personal-main">
            <span className="title">{p.store}</span>
            <span className={isLate(p, today) ? "error" : undefined}>
              {STATUS_LABEL[p.status]}
              {p.deliveredOn ? ` ${dayLabel(p.deliveredOn)}` : p.expected && p.status !== "cancelled" ? `, expected ${dayLabel(p.expected)}` : ""}
              {isLate(p, today) ? ". Late" : ""}
            </span>
            <span className="subtle">
              {[p.carrier, p.order && `order ${p.order}`, p.tracking && `tracking ${p.tracking}`].filter(Boolean).join(" · ")}
              {p.carrier || p.order || p.tracking ? " · " : ""}as of the email of {whenLabel(p.asOf)}
            </span>
          </div>
          <div className="press">
            {canTrack(p) ? <a className="btn accent" href={go({ to: "package", id: p.id })} target="_blank" rel="noreferrer" data-testid={`package-track-${p.id}`}>Track it</a> : null}
            <Press what="package-hide" fields={{ id: p.id }} testid={`package-hide-${p.id}`}>Take off the list</Press>
          </div>
        </div>
      ))}
    </div>
  );
}
