import { handOn, NAME, other } from "@/lib/personal/hand";
import { openHand, type HandKind } from "@/lib/personal/hand-log";
import type { Role } from "@/lib/users";
import Press from "./Press";

// Give a reminder, list or card to the other person, or take it back (CC18). Nothing while its switch is off.
export default function GiveButton({ kind, id, viewer }: { kind: HandKind; id: string | number; viewer: Role }) {
  if (!handOn()) return null;
  const h = openHand(kind, id);
  if (!h) return <Press what="give" fields={{ kind, ref: id }} testid={`give-${kind}-${id}`}>Give to {NAME[other(viewer)]}</Press>;
  return (
    <span className="given" data-testid={`given-${kind}-${id}`}>
      <span className="subtle">{h.giver === viewer ? `Given to ${NAME[h.taker]}` : `Given to you by ${NAME[h.giver]}`}</span>
      <Press what="take-back" fields={{ id: h.id }} testid={`take-back-${kind}-${id}`}>{h.giver === viewer ? "Take back" : "Give back"}</Press>
    </span>
  );
}
