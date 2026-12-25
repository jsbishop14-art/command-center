"use client";

import { useRouter } from "next/navigation";
import { useEffect, useRef, useState, useTransition } from "react";
import { sendAction, sendStateAction, type SendView } from "@/app/(app)/texts/actions";
import { phoneLink } from "@/lib/texts/keys";

type Last = { id: number; state: NonNullable<SendView["state"]>; reason: string; words: string | null };

// The reply box. It says Sending, then Sent, or Not sent with the reason. If it did not go out, Open on
// iPhone opens Messages on the phone with the same words, ready for him to press send.
export default function SendBox({ k, formId, addresses, last }: { k: string; formId: string; addresses: string[]; last: Last | null }) {
  const router = useRouter();
  const stuck = last && last.state !== "sent" ? last : null;
  const [text, setText] = useState(stuck && stuck.state !== "sending" ? (stuck.words ?? "") : "");
  const [tried, setTried] = useState(stuck?.words ?? "");
  const [view, setView] = useState<SendView>(stuck ? { id: stuck.id, state: stuck.state, reason: stuck.reason } : {});
  const form = useRef(formId); // one id per press, so a double click is one text
  const [pending, begin] = useTransition();
  const sending = pending || view.state === "sending";

  useEffect(() => {
    if (view.state !== "sending" || !view.id) return;
    const id = view.id;
    let live = true;
    const t = setInterval(async () => {
      const now = await sendStateAction(id).catch(() => null);
      if (!live || !now || now.state === "sending") return;
      setView(now);
      if (now.state === "sent") router.refresh();
      else setText((typed) => typed || tried); // give him the words back
    }, 1000);
    return () => {
      live = false;
      clearInterval(t);
    };
  }, [view, router, tried]);

  function send() {
    if (sending) return;
    const data = new FormData();
    data.set("key", k);
    data.set("text", text);
    data.set("formId", form.current);
    begin(async () => {
      const r = await sendAction({}, data);
      setView(r);
      if (r.error) return;
      setTried(text);
      setText("");
      if (r.nextFormId) form.current = r.nextFormId;
    });
  }

  const failed = view.state === "failed" || view.state === "unsure";
  return (
    <div className="send-box">
      <textarea value={text} onChange={(e) => setText(e.target.value)} rows={3} maxLength={4000} aria-label="Reply" placeholder="Type a reply. It goes from your own number." data-testid="reply" />
      <div className="needs-actions">
        <button className="btn accent" type="button" onClick={send} disabled={sending || !text.trim()} data-testid="reply-send">
          Send
        </button>
        <span role="status" data-testid="send-state" className={failed ? "error" : "subtle"}>
          {sending ? "Sending" : view.state === "sent" ? "Sent" : failed ? `Not sent. ${view.reason}` : ""}
        </span>
        {failed && tried ? (
          <a className="btn ghost" href={phoneLink(addresses, tried)} data-testid="open-iphone">
            Open on iPhone
          </a>
        ) : null}
      </div>
      {failed && tried ? <p className="subtle">Open this page on your iPhone and press Open on iPhone. The reply is filled in, and you press send there.</p> : null}
      {view.error ? <span className="error" role="alert">{view.error}</span> : null}
    </div>
  );
}
