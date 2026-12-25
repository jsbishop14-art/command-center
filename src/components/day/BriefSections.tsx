import Link from "next/link";
import type { Section } from "@/lib/day/briefs";

// The morning brief's sections (CC17). An empty one was already left out.
export default function BriefSections({ sections }: { sections: Section[] }) {
  return (
    <>
      {sections.map((s) => (
        <div key={s.key} className="brief-part" data-testid={`brief-${s.key}`}>
          <h3>{s.title}</h3>
          <ul>
            {s.lines.map((l, i) => <li key={i}>{l.href ? <Link href={l.href}>{l.text}</Link> : l.text}</li>)}
          </ul>
        </div>
      ))}
    </>
  );
}
