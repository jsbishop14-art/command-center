// Card and account numbers are cut to their last four digits before anything is stored, shown, logged or
// sent to Claude (CC16 spec check 8). Every word read from a receipt or a statement goes through here first.

const last4 = (digits: string) => `••${digits.slice(-4)}`;
const digitsOf = (s: string) => s.replace(/\D/g, "");

// Card shapes, with or without spaces and dashes, and any other run of 12 digits or more.
const CARD = /\b\d{4}([ -]?)\d{4}\1\d{4}\1\d{1,7}\b|\b\d{4}([ -]?)\d{6}\2\d{4,5}\b|\d{12,}/g;
// A number that is named as an account, routing or card number, however short. It may already be starred out.
const NAMED =
  /\b((?:bank |checking |savings |customer |card |routing |member )?(?:account|acct|a\/c|routing|card|iban|aba)(?:holder)?(?: ?(?:number|num|no\.?|nbr|#|id))*\s*[:#.]*\s*)((?:[x*•.…]{1,20}[ -]?)?\d[\d -]{3,30}\d)/gi;

export function maskNumbers(text: string): string {
  return text
    .replace(CARD, (m) => last4(digitsOf(m)))
    .replace(NAMED, (m, name: string, num: string) => (digitsOf(num).length > 4 ? `${name}${last4(digitsOf(num))}` : m));
}

// A statement line or a file name: here any run of 5 digits or more could be an account.
export function maskAll(text: string): string {
  return maskNumbers(text).replace(/\d(?:[ -]?\d){4,}/g, (m) => last4(digitsOf(m)));
}

const luhn = (d: string) => [...d].reverse().reduce((sum, c, i) => sum + (i % 2 ? (Number(c) * 2 > 9 ? Number(c) * 2 - 9 : Number(c) * 2) : Number(c)), 0) % 10 === 0;

// Whether a file shows a whole card number: a copy with it cut is then used in place of the file.
export const showsCard = (text: string): boolean =>
  (text.match(/\d(?:[ -]?\d){12,18}/g) ?? []).map(digitsOf).some((d) => /^[2-6]/.test(d) && d.length >= 14 && d.length <= 16 && luhn(d));

// The same for a card or a named account number. Dropped files are kept, so they are held to this.
export const showsNumber = (text: string): boolean => showsCard(text) || maskNumbers(text) !== text;
