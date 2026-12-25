"use client";

import { useEffect, useRef, useState } from "react";
import { personalAction } from "@/app/(app)/personal-actions";
import { cleanText, ITEM_MAX, type SharedList } from "@/lib/personal/list-ops";
import Press from "./Press";
import { newKey, useLists } from "./useLists";

// Shared lists (CC18 spec section 1). Made for a phone in one hand: large rows, and the box to add an item stays
// at the bottom of the screen, under the thumb. `give` holds each list's Give button, made on the server.
export default function ListsScreen({ initial, first, give }: { initial: SharedList[]; first: number | null; give: Record<number, React.ReactNode> }) {
  const { lists, press, refresh, error, notSaved } = useLists(initial);
  const [chosen, setChosen] = useState<number | null>(first);
  const [text, setText] = useState("");
  const [moving, setMoving] = useState(false);
  const [naming, setNaming] = useState(false);
  const [nameError, setNameError] = useState("");
  const box = useRef<HTMLInputElement>(null);
  const list = lists.find((l) => l.id === chosen) ?? lists[0];
  const id = list?.id;
  useEffect(() => setMoving(false), [id]);

  const open = list?.items.filter((i) => !i.done) ?? [];
  const done = list?.items.filter((i) => i.done) ?? [];
  const add = (words: string) => {
    const t = cleanText(words);
    if (!t || !list) return;
    press({ op: "add", list: list.id, key: newKey(), text: t });
    setText("");
    box.current?.focus();
  };

  return (
    <div className="card lists">
      <h1>Lists</h1>
      <div className="list-tabs" role="tablist" aria-label="Lists">
        {lists.map((l) => (
          <button key={l.id} type="button" role="tab" aria-selected={l.id === id} className={l.id === id ? "active" : ""} data-testid={`list-tab-${l.id}`} onClick={() => setChosen(l.id)}>
            {l.name} <span className="mono">{l.items.filter((i) => !i.done).length}</span>
          </button>
        ))}
        <button type="button" data-testid="list-new" aria-expanded={naming} onClick={() => setNaming((v) => !v)}>New list</button>
      </div>
      {naming ? (
        <form
          className="list-add"
          action={async (f) => {
            const r = await personalAction({}, f);
            setNameError(r.error ?? "");
            if (!r.id) return;
            await refresh();
            setChosen(r.id);
            setNaming(false);
          }}
        >
          <input type="hidden" name="do" value="list-add" />
          <input name="name" maxLength={40} required aria-label="Name of the new list" placeholder="Name of the new list" data-testid="list-name" />
          <button className="btn accent" type="submit" data-testid="list-name-save">Add</button>
          {nameError ? <span className="error" role="alert">{nameError}</span> : null}
        </form>
      ) : null}
      {error ? <p className="error" role="alert">{error}</p> : null}
      {notSaved ? <p className="error" role="status" data-testid="list-waiting">No connection. Your changes are kept here and saved when it is back.</p> : null}

      {list ? (
        <>
          <ul className="list-rows" data-testid="list-rows">
            {open.map((i, n) => (
              <li key={i.key}>
                <button type="button" className="list-check" aria-pressed="false" onClick={() => press({ op: "check", list: list.id, key: i.key, done: true })}>
                  <span className="box" aria-hidden="true" />
                  <span className="words">{i.text}</span>
                </button>
                {moving ? (
                  <span className="list-move">
                    <button type="button" aria-label={`Move ${i.text} up`} disabled={n === 0} onClick={() => press({ op: "move", list: list.id, key: i.key, before: open[n - 1].key })}>▲</button>
                    <button type="button" aria-label={`Move ${i.text} down`} disabled={n === open.length - 1} onClick={() => press({ op: "move", list: list.id, key: i.key, before: open[n + 2]?.key ?? null })}>▼</button>
                    <button type="button" aria-label={`Remove ${i.text}`} onClick={() => press({ op: "drop", list: list.id, key: i.key })}>✕</button>
                  </span>
                ) : null}
              </li>
            ))}
            {done.map((i) => (
              <li key={i.key} className="done">
                <button type="button" className="list-check" aria-pressed="true" onClick={() => press({ op: "check", list: list.id, key: i.key, done: false })}>
                  <span className="box" aria-hidden="true">✓</span>
                  <span className="words">{i.text}</span>
                </button>
              </li>
            ))}
          </ul>
          {list.items.length ? null : <p className="subtle">Nothing on this list.</p>}
          <div className="press list-tools">
            {open.length ? <button className="btn ghost" type="button" aria-pressed={moving} data-testid="list-reorder" onClick={() => setMoving((v) => !v)}>{moving ? "Done changing" : "Reorder or remove"}</button> : null}
            {done.length ? <button className="btn ghost" type="button" data-testid="list-clear" onClick={() => press({ op: "clear", list: list.id, keys: done.map((i) => i.key) })}>Clear checked</button> : null}
            {give[list.id] ?? null}
            <Press key={list.id} what="list-remove" fields={{ id: list.id }} testid="list-remove" sure={`Remove ${list.name} for both of you?`}>Remove this list</Press>
          </div>
          <form
            className="list-add stay"
            onSubmit={(e) => {
              e.preventDefault();
              add(text);
            }}
          >
            <input ref={box} value={text} onChange={(e) => setText(e.target.value)} maxLength={ITEM_MAX} enterKeyHint="done" autoComplete="off" aria-label={`Add to ${list.name}`} placeholder={`Add to ${list.name}`} data-testid="list-text" />
            <button className="btn accent" type="submit" data-testid="list-add">Add</button>
          </form>
        </>
      ) : (
        <p>No lists. Press New list to make one.</p>
      )}
    </div>
  );
}
