"use client";

import { useState } from "react";
import { newKey, useLists } from "@/components/personal/useLists";
import { cleanText, ITEM_MAX } from "@/lib/personal/list-ops";

// Add to a shared list from touch screen 1 (CC18). The touch screen has no keyboard, so there is one here, and
// what gets added again and again is one press. It closes by itself when nobody has touched it for a while.

const KEYS = ["1234567890", "qwertyuiop", "asdfghjkl'", "zxcvbnm,.-"];

export default function TouchLists({ onClose }: { onClose: () => void }) {
  const { lists, press, error, notSaved } = useLists([]);
  const [chosen, setChosen] = useState<number | null>(null);
  const [text, setText] = useState("");
  const list = lists.find((l) => l.id === chosen) ?? lists[0];
  const type = (c: string) => setText((t) => (t + (t === "" ? c.toUpperCase() : c)).slice(0, ITEM_MAX));
  const add = (words: string) => {
    const t = cleanText(words);
    if (list && t) press({ op: "add", list: list.id, key: newKey(), text: t });
  };
  return (
    <div className="touch-lists" role="dialog" aria-label="Lists" data-testid="touch-lists">
      <header>
        <div className="touch-tabs">
          {lists.map((l) => (
            <button key={l.id} type="button" className={l === list ? "active" : ""} aria-pressed={l === list} data-testid={`touch-list-${l.id}`} onClick={() => setChosen(l.id)}>
              {l.name}
            </button>
          ))}
        </div>
        <button type="button" className="touch-close" data-testid="touch-lists-close" onClick={onClose}>Close</button>
      </header>
      <ul data-testid="touch-list-rows">
        {(list?.items ?? []).map((i) => (
          <li key={i.key}>
            <button type="button" className={i.done ? "done" : ""} aria-pressed={i.done} onClick={() => press({ op: "check", list: list!.id, key: i.key, done: !i.done })}>
              <span className="box" aria-hidden="true">{i.done ? "✓" : ""}</span>
              {i.text}
            </button>
          </li>
        ))}
        {list && !list.items.length ? <li className="touch-empty">Nothing on this list.</li> : null}
      </ul>
      <div className="touch-type">
        {error || notSaved ? <p role="alert">{error || "No connection. Your changes are kept and saved when it is back."}</p> : null}
        {list?.usual.length ? (
          <div className="touch-usual" aria-label="Often added">
            {list.usual.slice(0, 8).map((u) => <button key={u} type="button" onClick={() => add(u)}>+ {u}</button>)}
          </div>
        ) : null}
        <div className="touch-line">
          <output data-testid="touch-list-text">{text || <span>Type what to add</span>}</output>
          <button
            type="button"
            className="add"
            data-testid="touch-list-add"
            disabled={!text.trim() || !list}
            onClick={() => {
              add(text);
              setText("");
            }}
          >
            Add
          </button>
        </div>
        {KEYS.map((row) => (
          <div key={row} className="touch-keys">
            {[...row].map((c) => <button key={c} type="button" aria-label={c} onClick={() => type(c)}>{text === "" ? c.toUpperCase() : c}</button>)}
          </div>
        ))}
        <div className="touch-keys">
          <button type="button" className="space" onClick={() => type(" ")}>Space</button>
          <button type="button" className="back" onClick={() => setText((t) => t.slice(0, -1))}>Delete</button>
        </div>
      </div>
    </div>
  );
}
