import { addDays } from "@/lib/ezbinder/dates";
import { isDate } from "./repeat";

// The days named in a few words of an email (CC18): "Monday, December 28", "12/28", "tomorrow", "Dec 28 - 30".
// Without a year it is the one nearest after the email's own day.

const MONTHS = ["jan", "feb", "mar", "apr", "may", "jun", "jul", "aug", "sep", "oct", "nov", "dec"];
const DAYS = ["sun", "mon", "tue", "wed", "thu", "fri", "sat"];
const NAMED = /\b(jan(?:uary)?|feb(?:ruary)?|mar(?:ch)?|apr(?:il)?|may|june?|july?|aug(?:ust)?|sept?(?:ember)?|oct(?:ober)?|nov(?:ember)?|dec(?:ember)?)\.? (\d{1,2})(?:st|nd|rd|th)?\b(?:,? (20\d{2})\b)?(?: ?[-–] ?(\d{1,2})\b(?![:/]))?/gi;
const FLIPPED = /\b(\d{1,2}) ?(jan(?:uary)?|feb(?:ruary)?|mar(?:ch)?|apr(?:il)?|may|june?|july?|aug(?:ust)?|sept?(?:ember)?|oct(?:ober)?|nov(?:ember)?|dec(?:ember)?)\b\.?(?:,? (20\d{2})\b)?/gi;
const SLASHED = /(?<![\d/])(\d{1,2})\/(\d{1,2})(?:\/(20)?(\d{2}))?(?![\d/])/g;
const ISO = /\b20\d{2}-\d{2}-\d{2}\b/g;
const WEEKDAY = /\b(sun|mon|tues?|wed(?:nes)?|thu(?:rs)?|fri|sat(?:ur)?)(?:day)?\b/gi;

const pad = (n: number) => String(n).padStart(2, "0");

export function daysIn(words: string, from: string): string[] {
  const out: string[] = [];
  const put = (month: number, day: number, year?: number) => {
    const y = Number(from.slice(0, 4));
    // A month ago still counts as this year; anything older is next year's.
    const tries = year ? [year] : [y - 1, y, y + 1];
    const hit = tries.map((t) => `${t}-${pad(month)}-${pad(day)}`).find((d) => isDate(d) && (year || d >= addDays(from, -30)));
    if (hit) out.push(hit);
  };
  for (const m of words.matchAll(NAMED)) {
    const month = MONTHS.indexOf(m[1].slice(0, 3).toLowerCase()) + 1;
    put(month, Number(m[2]), m[3] ? Number(m[3]) : undefined);
    if (m[4] && Number(m[4]) > Number(m[2])) put(month, Number(m[4]), m[3] ? Number(m[3]) : undefined);
  }
  for (const m of words.matchAll(FLIPPED)) put(MONTHS.indexOf(m[2].slice(0, 3).toLowerCase()) + 1, Number(m[1]), m[3] ? Number(m[3]) : undefined);
  for (const m of words.matchAll(SLASHED)) put(Number(m[1]), Number(m[2]), m[4] ? 2000 + Number(m[4]) : undefined);
  for (const m of words.matchAll(ISO)) if (isDate(m[0])) out.push(m[0]);
  if (/\btoday\b|\btonight\b/i.test(words)) out.push(from);
  if (/\btomorrow\b/i.test(words)) out.push(addDays(from, 1));
  // A weekday alone. Beside a date it only repeats it.
  if (!out.length) {
    const at = new Date(`${from}T12:00:00Z`).getUTCDay();
    for (const m of words.matchAll(WEEKDAY)) out.push(addDays(from, (DAYS.indexOf(m[1].slice(0, 3).toLowerCase()) - at + 7) % 7));
  }
  return [...new Set(out)].sort();
}
