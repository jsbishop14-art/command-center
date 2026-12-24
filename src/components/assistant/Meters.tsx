import type { Meters as MetersData } from "@/lib/claude/usage";
import { whenLabel } from "@/lib/when";

// The two token meters (CC13 spec section 2), always apart: this app's own tokens, and the whole
// plan's percentage. Anything a run did not report says "not read".

const n = (v: number | null) => (v === null ? "not read" : v.toLocaleString("en-US"));

export default function Meters({ meters }: { meters: MetersData }) {
  const { own, cap, plan } = meters;
  return (
    <div className="meters" data-testid="meters">
      <div className="sync-tile" data-testid="meter-own">
        <span className="subtle">Command Center this week</span>
        <span className="mono" data-testid="meter-own-tokens">
          {own.tokens === null ? "not read" : `${n(own.tokens)} tokens`}
        </span>
        <span className="subtle" data-testid="meter-own-cap">
          {cap.cap === null
            ? "No weekly cap"
            : `of ${n(cap.cap)} a week${cap.reached ? ". Claude is stopped until Monday 2:00 AM" : ""}${
                cap.overrideUntil ? `. Cap lifted until ${whenLabel(cap.overrideUntil)}` : ""
              }`}
        </span>
        {own.notRead > 0 ? (
          <span className="subtle" data-testid="meter-own-notread">
            {own.notRead} of {own.runs} runs did not report tokens
          </span>
        ) : null}
        {own.byFeature.length > 0 ? (
          <ul className="meter-list">
            {own.byFeature.map((f) => (
              <li key={f.feature} data-testid={`meter-feature-${f.feature}`}>
                <span>{f.label}</span> <span className="mono">{n(f.tokens)}</span>
              </li>
            ))}
          </ul>
        ) : null}
      </div>
      <div className="sync-tile" data-testid="meter-plan">
        <span className="subtle">All Claude use, whole plan</span>
        <span className="mono" data-testid="meter-plan-pct">
          {plan.pct === null ? "not read" : `${plan.pct}% of the week`}
        </span>
        <span className="subtle" data-testid="meter-plan-reset">
          {plan.resetsAt ? `Resets ${whenLabel(plan.resetsAt)}` : "Reset time not read"}
        </span>
        <span className="subtle" data-testid="meter-plan-read">
          {plan.readAt ? `Last read ${whenLabel(plan.readAt)}` : "Never read yet"}
        </span>
      </div>
    </div>
  );
}
