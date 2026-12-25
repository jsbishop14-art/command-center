"use client";

import { useRef, useState } from "react";

// A place to drop files, or press to pick them. The files go with the form it is in. With `send`, dropping
// submits that form at once.
export default function DropZone({ name = "file", accept, label, testid, multiple = false, send = false }: { name?: string; accept: string; label: string; testid: string; multiple?: boolean; send?: boolean }) {
  const input = useRef<HTMLInputElement>(null);
  const [over, setOver] = useState(false);
  const [names, setNames] = useState("");
  const show = () => setNames([...(input.current?.files ?? [])].map((f) => f.name).join(", "));
  return (
    <label
      className={`drop-zone${over ? " over" : ""}`}
      onDragOver={(e) => {
        e.preventDefault();
        setOver(true);
      }}
      onDragLeave={() => setOver(false)}
      onDrop={(e) => {
        e.preventDefault();
        setOver(false);
        if (!input.current || !e.dataTransfer.files.length) return;
        input.current.files = e.dataTransfer.files;
        show();
        if (send) input.current.form?.requestSubmit();
      }}
    >
      <span>{label}</span>
      <input ref={input} type="file" name={name} accept={accept} multiple={multiple} data-testid={testid} onChange={show} />
      {names ? <span className="subtle">{names}</span> : null}
    </label>
  );
}
