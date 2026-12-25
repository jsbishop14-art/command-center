import { showsNumber } from "@/lib/receipts/mask";
import { SettingError } from "@/lib/assistant/settings";

// Words somebody types for a reminder or a list may not hold an account, card or Social Security number
// (CC18 spec section 1). They are refused, not cut, so nobody believes the number was kept. A phone number is fine.

const PLAIN_RUN = /(?<!\d)\d{8,}(?!\d)/g;
const isPhone = (d: string) => /^1?[2-9]\d{9}$/.test(d);

export const holdsNumber = (s: string): boolean => showsNumber(s) || /(?<!\d)\d{3}-\d{2}-\d{4}(?!\d)/.test(s) || (s.match(PLAIN_RUN) ?? []).some((d) => !isPhone(d));

export function noNumbers(...words: string[]): void {
  if (words.some(holdsNumber)) throw new SettingError("Leave account and card numbers out. The last 4 digits are enough. Nothing was saved.");
}
