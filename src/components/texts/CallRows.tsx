import Link from "next/link";
import { lookupAction } from "@/app/(app)/phone/actions";
import { address } from "@/lib/texts/keys";
import type { CallRow } from "@/lib/texts/view";
import { whenLabel } from "@/lib/when";
import TextsButton from "./TextsButton";

// Who to call back, on the Missed calls screen and in Home's panel. Josh only: both callers check that.
export default function CallRows({ calls }: { calls: CallRow[] }) {
  return (
    <>
      {calls.map((c) => (
        <div key={c.key} className="needs-row" data-testid={`call-${c.key}`}>
          <div className="needs-main">
            <div className="title">{c.name}{c.count > 1 ? <span className="needs-pin">{c.count} calls</span> : null}</div>
            <div className="subtle">{[c.number !== c.name ? c.number : "", c.job, whenLabel(c.at)].filter(Boolean).join(" · ")}</div>
            {c.voicemails.map((v) => (
              <div key={v.id} className="text-preview" data-testid={`voicemail-${v.id}`}>
                Voicemail, {whenLabel(v.at)}, {v.length}: {v.words ? <q>{v.words}</q> : <span className="subtle">no transcript yet</span>}{" "}
                <a href={`/api/voicemail/${v.id}`} target="_blank" rel="noreferrer">Play</a>
              </div>
            ))}
            {c.lastText ? <div className="text-preview">Last text: {c.lastText}</div> : null}
            {c.lastEmail ? <div className="text-preview">Last email you sent: {c.lastEmail.subject}, {whenLabel(c.lastEmail.at)}</div> : null}
            {c.lookup ? <div data-testid="call-lookup">Phone lookup: {c.lookup}</div> : null}
          </div>
          <div className="needs-actions">
            {c.key.startsWith("v:") ? null : <a className="btn accent" href={`tel:${address(c.key)}`}>Call</a>}
            {c.hasThread ? <Link className="btn ghost" href={`/texts?t=${encodeURIComponent(c.key)}`}>Text</Link> : null}
            {c.kind === "unknown" && c.phone && !c.lookup ? (
              <form action={lookupAction}>
                <input type="hidden" name="phone" value={c.phone} />
                <button className="btn ghost" type="submit">Look up</button>
              </form>
            ) : null}
            <TextsButton k={c.key} what="no-call">No call back needed</TextsButton>
          </div>
        </div>
      ))}
    </>
  );
}
