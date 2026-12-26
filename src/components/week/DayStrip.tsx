"use client";

import { useState } from "react";

export type StripDay = { date: string; dow: string; num: number; title: string; mark: boolean };

// The phone's Week ahead: press a day to see it, or All for the six in order. A dot marks a day with a job
// nobody is on, or a question.
export default function DayStrip({ days, parts }: { days: StripDay[]; parts: React.ReactNode[] }) {
  const [on, setOn] = useState<string>(days[0]?.date ?? "all");
  // At midnight the days move along: a day that is gone shows the first one.
  const shown = on === "all" || days.some((d) => d.date === on) ? on : days[0].date;
  return (
    <>
      <div className="day-strip" role="group" aria-label="Day">
        {days.map((d) => (
          <button key={d.date} type="button" aria-pressed={shown === d.date} aria-label={`${d.title}${d.mark ? ", needs a look" : ""}`} onClick={() => setOn(d.date)} data-testid={`strip-${d.date}`}>
            {d.dow}
            <strong>{d.num}</strong>
            <i className={d.mark ? "on" : undefined} />
          </button>
        ))}
        <button type="button" aria-pressed={shown === "all"} onClick={() => setOn("all")} data-testid="strip-all">All</button>
      </div>
      {days.map((d, n) => (
        <div key={d.date} className="day-part" hidden={shown !== "all" && shown !== d.date} data-date={d.date}>
          <h3>{d.title}</h3>
          {parts[n]}
        </div>
      ))}
    </>
  );
}
