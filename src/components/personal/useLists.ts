"use client";

import { useCallback, useEffect, useRef, useState } from "react";
import { applyOp, type ListOp, type SharedList } from "@/lib/personal/list-ops";

// The shared lists in a browser (CC18). A press shows at once and goes to the Mac in the background, one
// after the other. With no signal it waits and is tried again, and it survives closing the page. Every few
// seconds the lists are asked for again, so the other person's changes show within 5 seconds.

const POLL_MS = 2500;
const RETRY_MS = 2000;
const KEPT = "cc-lists-waiting";

export const newKey = (): string => (typeof crypto.randomUUID === "function" ? crypto.randomUUID() : `k-${Date.now().toString(36)}-${Math.random().toString(36).slice(2, 12)}`);

function kept(): ListOp[] {
  try {
    const v: unknown = JSON.parse(localStorage.getItem(KEPT) ?? "[]");
    return Array.isArray(v) ? (v as ListOp[]) : [];
  } catch {
    return [];
  }
}
function keep(ops: ListOp[]): void {
  try {
    localStorage.setItem(KEPT, JSON.stringify(ops));
  } catch {
    // private browsing: it still works while the page is open
  }
}

export function useLists(initial: SharedList[]) {
  const [server, setServer] = useState(initial);
  const [waiting, setWaiting] = useState<ListOp[]>([]);
  const [error, setError] = useState("");
  const [stuck, setStuck] = useState(false);
  const queue = useRef<ListOp[]>([]);
  const busy = useRef(false);
  const retry = useRef<ReturnType<typeof setTimeout> | null>(null);

  // An answer that is older than what is on the screen changes nothing.
  const take = useCallback((lists: SharedList[]) => setServer((old) => lists.map((l) => old.find((o) => o.id === l.id && o.rev > l.rev) ?? l)), []);
  const show = useCallback(() => {
    keep(queue.current);
    setWaiting([...queue.current]);
  }, []);

  const send = useCallback(async () => {
    if (busy.current) return;
    busy.current = true;
    if (retry.current) clearTimeout(retry.current);
    while (queue.current.length) {
      let failed = true;
      try {
        const res = await fetch("/lists/data", { method: "POST", headers: { "Content-Type": "application/json" }, body: JSON.stringify(queue.current[0]) });
        const said = (await res.json().catch(() => ({}))) as { lists?: SharedList[]; error?: string };
        if (res.ok || (res.status >= 400 && res.status < 500 && res.status !== 401 && res.status !== 408 && res.status !== 429)) {
          failed = false;
          queue.current = queue.current.slice(1); // saved, or it never will be
          if (said.lists) take(said.lists);
          setError(res.ok ? "" : (said.error ?? "That was not saved."));
          show();
        } else if (res.status === 401) setError("You are signed out. Sign in again and it is saved then.");
      } catch {
        // no signal
      }
      setStuck(failed);
      if (failed) {
        retry.current = setTimeout(() => void send(), RETRY_MS);
        break;
      }
    }
    busy.current = false;
  }, [show, take]);

  const press = useCallback(
    (op: ListOp) => {
      setError("");
      queue.current = [...queue.current, op];
      show();
      void send();
    },
    [send, show],
  );

  const refresh = useCallback(async () => {
    try {
      const res = await fetch("/lists/data", { cache: "no-store" });
      if (res.ok) take(((await res.json()) as { lists: SharedList[] }).lists);
    } catch {
      // the next one will do
    }
  }, [take]);

  useEffect(() => {
    queue.current = kept(); // what was not saved when the page was closed
    if (queue.current.length) {
      show();
      void send();
    }
    void refresh();
    const t = setInterval(() => (document.hidden ? undefined : void refresh()), POLL_MS);
    const seen = () => (document.hidden ? undefined : void refresh());
    document.addEventListener("visibilitychange", seen);
    return () => {
      clearInterval(t);
      document.removeEventListener("visibilitychange", seen);
      if (retry.current) clearTimeout(retry.current);
    };
  }, [refresh, send, show]);

  const lists = server.map((l) => waiting.reduce(applyOp, l));
  return { lists, press, refresh, error, notSaved: stuck && waiting.length > 0 };
}
