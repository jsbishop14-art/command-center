// Comparing names that people and tills write differently (CC16). Pure code, no database.

export function toCents(v: unknown): number | null {
  if (typeof v === "number") return Number.isFinite(v) ? Math.round(v * 100) : null;
  if (typeof v !== "string") return null;
  const m = /^\s*(\()?\s*([-+−–]?)\s*(?:us)?\s*\$?\s*([-−–]?)\s*(\d{1,3}(?:,\d{3})+|\d+)?(?:\.(\d{1,2}))?\s*(-|cr|dr)?\s*(\))?\s*$/i.exec(v);
  if (!m || (m[4] === undefined && m[5] === undefined)) return null;
  const cents = Number((m[4] ?? "0").replace(/,/g, "")) * 100 + Number((m[5] ?? "0").padEnd(2, "0"));
  const minus = !!m[1] || /[-−–]/.test(m[2] + m[3]) || m[6] === "-" || /^cr$/i.test(m[6] ?? "");
  return minus && cents ? -cents : cents;
}
export const money = (cents: number): string => `${cents < 0 ? "-" : ""}$${(Math.abs(cents) / 100).toLocaleString("en-US", { minimumFractionDigits: 2, maximumFractionDigits: 2 })}`;

const REAL = (y: number, m: number, d: number) => {
  const t = new Date(Date.UTC(y, m - 1, d));
  return t.getUTCFullYear() === y && t.getUTCMonth() === m - 1 && t.getUTCDate() === d;
};
const MONTHS = ["jan", "feb", "mar", "apr", "may", "jun", "jul", "aug", "sep", "oct", "nov", "dec"];
const iso = (y: number, m: number, d: number) => {
  const year = y < 100 ? 2000 + y : y;
  return REAL(year, m, d) && year >= 2000 && year < 2100 ? `${year}-${String(m).padStart(2, "0")}-${String(d).padStart(2, "0")}` : null;
};
const DATES: [RegExp, (m: RegExpExecArray) => string | null][] = [
  [/\b(20\d{2})[-/.](\d{1,2})[-/.](\d{1,2})\b/, (m) => iso(Number(m[1]), Number(m[2]), Number(m[3]))],
  [/\b(\d{1,2})[-/.](\d{1,2})[-/.](20\d{2}|\d{2})\b/, (m) => iso(Number(m[3]), Number(m[1]), Number(m[2]))],
  [/\b(jan|feb|mar|apr|may|jun|jul|aug|sep|oct|nov|dec)[a-z]*\.?\s+(\d{1,2})(?:st|nd|rd|th)?,?\s+(20\d{2})\b/i, (m) => iso(Number(m[3]), MONTHS.indexOf(m[1].toLowerCase()) + 1, Number(m[2]))],
  [/\b(\d{1,2})[- ](jan|feb|mar|apr|may|jun|jul|aug|sep|oct|nov|dec)[a-z]*[- ,]+(20\d{2})\b/i, (m) => iso(Number(m[3]), MONTHS.indexOf(m[2].toLowerCase()) + 1, Number(m[1]))],
];
export function toDate(text: string): string | null {
  for (const [re, read] of DATES) {
    const m = re.exec(text);
    const d = m && read(m);
    if (d) return d;
  }
  return null;
}

// How many letters differ, counting two swapped letters as one.
export function distance(a: string, b: string): number {
  const d = Array.from({ length: a.length + 1 }, (_, i) => [i, ...Array<number>(b.length).fill(0)]);
  for (let j = 1; j <= b.length; j++) d[0][j] = j;
  for (let i = 1; i <= a.length; i++) {
    for (let j = 1; j <= b.length; j++) {
      d[i][j] = Math.min(d[i - 1][j] + 1, d[i][j - 1] + 1, d[i - 1][j - 1] + (a[i - 1] === b[j - 1] ? 0 : 1));
      if (i > 1 && j > 1 && a[i - 1] === b[j - 2] && a[i - 2] === b[j - 1]) d[i][j] = Math.min(d[i][j], d[i - 2][j - 2] + 1);
    }
  }
  return d[a.length][b.length];
}

// 1 = the same word, less for a typing error, 0 = different. A number is the same or it is not.
export function alike(a: string, b: string): number {
  if (a === b) return 1;
  if (/\d/.test(a + b)) return 0;
  const long = Math.max(a.length, b.length);
  const off = distance(a, b);
  return (long >= 7 && off <= 2) || (long >= 4 && off <= 1) ? 1 - off / 10 : 0;
}

export const wordsOf = (s: string): string[] => s.toLowerCase().normalize("NFKD").replace(/[\u0300-\u036f'’]/g, "").match(/[a-z]+|\d+/g) ?? [];

// ---- Suppliers ------------------------------------------------------------------------------------------

// Words that say nothing about who it is: company endings and what banks put around the name.
const NOISE = new Set("the inc llc co corp company ltd store stores pos purchase debit credit card checkcard visa mastercard amex ach payment online web www com sq tst paypal pp recurring authorized on us usa fl transaction withdrawal receipt receipts order orders invoice invoices billing noreply no reply".split(" "));
// Words many suppliers share, so sharing one of them alone means nothing.
const COMMON = new Set("home depot supply supplies building builders materials center centers centre hardware lumber tile paint electric electrical plumbing pool office auto parts tools rental rentals gas station market north south east west palm beach county city".split(" "));

const telling = (s: string) => wordsOf(s).filter((w) => /[a-z]/.test(w) && !NOISE.has(w));
export const supplierKey = (s: string): string => telling(s).slice(0, 4).join(" ");

export function supplierClose(a: string, b: string): boolean {
  const [wa, wb] = [telling(a), telling(b)];
  if (!wa.length || !wb.length) return false;
  const [ja, jb] = [wa.join(""), wb.join("")];
  const [short, long] = ja.length <= jb.length ? [ja, jb] : [jb, ja];
  if (short.length >= 4 && !COMMON.has(short) && long.startsWith(short)) return true;
  if (ja.length >= 6 && jb.length >= 6 && distance(ja, jb) <= 1) return true;
  return wa.some((x) => x.length >= 4 && !COMMON.has(x) && wb.some((y) => !COMMON.has(y) && alike(x, y) > 0));
}

// ---- Which job a PO means ---------------------------------------------------------------------------------

export type JobText = { id: string; name: string; number: string; client: string; address: string };
export type JobScore = { id: string; name: string; score: number };

const FILLER = new Set("po job the for and of at a no num number name project st street rd road ave avenue dr drive ln lane ct court blvd way pl place cir circle ter terrace fl apt unit".split(" "));
// Words many jobs share. They count for half, so "kitchen" alone never settles it.
const USUAL = new Set("house home kitchen bath bathroom remodel renovation addition pool new build residence master guest garage porch deck roof condo office repair".split(" "));

// Best first. The score is how much of the PO the job explains, from 0 to 1.
export function rankJobs(po: string, jobs: JobText[]): JobScore[] {
  const said = wordsOf(po).filter((w) => !FILLER.has(w));
  if (!said.length) return [];
  const joined = said.join("");
  return jobs
    .map((j) => {
      const theirs = wordsOf(`${j.name} ${j.number} ${j.client} ${j.address}`);
      let score = said.reduce((sum, w) => sum + Math.max(0, ...theirs.map((t) => alike(w, t))) * (USUAL.has(w) ? 0.5 : 1), 0) / said.length;
      const number = wordsOf(j.number).join("");
      if (number.length >= 3 && joined === number) score = 1;
      // Written as one word: "OAKSTKITCHEN".
      const name = wordsOf(j.name).join("");
      if (said.length === 1 && joined.length >= 7 && name.length >= 7 && distance(joined, name) <= 2) score = Math.max(score, 1 - distance(joined, name) / 8);
      return { id: j.id, name: j.name, score };
    })
    .filter((j) => j.score > 0)
    .sort((a, b) => b.score - a.score || a.name.localeCompare(b.name));
}

// One clear match, or null: it has to explain most of the PO and be well ahead of the next one.
export function clearJob(ranked: JobScore[]): JobScore | null {
  const [first, second] = ranked;
  return first && first.score >= 0.6 && first.score - (second?.score ?? 0) >= 0.2 ? first : null;
}
