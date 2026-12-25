import { formatPhone } from "@/lib/phone/normalize";

// One key per person, however the number is written: "p:5615550123", "p:+447700900123" or
// "e:someone@example.com". null for short codes and names, which are never a person to answer. Same
// rule as norm() in scripts/messages/messages.py. Safe to use in the browser.

export function handleKey(handle: string | null | undefined): string | null {
  const h = (handle ?? "").trim();
  if (h.includes("@")) return `e:${h.toLowerCase()}`;
  let digits = h.replace(/\D/g, "");
  if (h.startsWith("+") && !digits.startsWith("1")) return digits.length >= 8 ? `p:+${digits}` : null;
  if (digits.length === 11 && digits.startsWith("1")) digits = digits.slice(1);
  return digits.length === 10 ? `p:${digits}` : null;
}

// The 10 digits of a US number, or null.
export function usDigits(key: string): string | null {
  return /^p:\d{10}$/.test(key) ? key.slice(2) : null;
}

// The address Messages and the phone use: +15615550123 or an email.
export function address(key: string): string {
  const ten = usDigits(key);
  return ten ? `+1${ten}` : key.slice(2);
}

// What the screen shows when there is no name.
export function showKey(key: string): string {
  const ten = usDigits(key);
  return ten ? formatPhone(ten) : key.slice(2);
}

// Opens Messages on the phone with the reply filled in. Nothing is sent until Josh presses send there.
export function phoneLink(addresses: string[], text: string): string {
  const body = encodeURIComponent(text);
  return addresses.length === 1 ? `sms:${addresses[0]}?&body=${body}` : `sms:/open?addresses=${addresses.join(",")}&body=${body}`;
}
