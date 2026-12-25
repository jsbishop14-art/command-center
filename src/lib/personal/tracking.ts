// Carriers, their tracking numbers, and their own tracking pages (CC18). A tracking link is always built here
// from the number, never taken from the email, so an email cannot plant one.

type Carrier = { name: string; words: RegExp; number: RegExp; page: (n: string) => string; sure?: true };
const CARRIERS: Carrier[] = [
  // `sure`: the shape alone says who it is. The others need the carrier's name in the email.
  { name: "UPS", words: /\bUPS\b/, number: /\b1Z[0-9A-Z]{16}\b/i, page: (n) => `https://www.ups.com/track?tracknum=${n}`, sure: true },
  { name: "Amazon", words: /\bamazon\b/i, number: /\bTBA\d{12}\b/i, page: () => "https://www.amazon.com/gp/css/order-history", sure: true },
  { name: "USPS", words: /\bUSPS\b|\bpostal service\b/i, number: /\b9[2-5]\d{20}\b|\b[A-Z]{2}\d{9}US\b/, page: (n) => `https://tools.usps.com/go/TrackConfirmAction?tLabels=${n}`, sure: true },
  { name: "FedEx", words: /\bfedex\b/i, number: /\b(?:\d{12}|\d{15}|\d{20})\b/, page: (n) => `https://www.fedex.com/fedextrack/?trknbr=${n}` },
  { name: "OnTrac", words: /\bontrac\b/i, number: /\b[CD]\d{14}\b/, page: (n) => `https://www.ontrac.com/tracking/?number=${n}` },
  { name: "DHL", words: /\bDHL\b/, number: /\b\d{10}\b/, page: (n) => `https://www.dhl.com/us-en/home/tracking.html?tracking-id=${n}` },
];

export const trackingPage = (carrier: string, n: string): string => {
  const c = CARRIERS.find((x) => x.name === carrier);
  return c && /^[A-Z0-9]{8,30}$/.test(n) ? c.page(n) : "";
};

// The carrier and number in an email. Numbers are often printed in groups of four, so those are joined first.
// A bare run of digits counts only right after the word "tracking" and with the carrier named: an order
// number or a phone number has the same shape.
export function findTracking(words: string): { carrier: string; tracking: string } {
  const joined = words.replace(/\b(\d{4}) (?=\d{4}\b)/g, "$1").replace(/\b(\d{20}) (\d{2})\b/g, "$1$2");
  for (const c of CARRIERS.filter((x) => x.sure)) {
    const m = c.number.exec(joined);
    if (m) return { carrier: c.name, tracking: m[0].toUpperCase() };
  }
  for (const c of CARRIERS.filter((x) => !x.sure && x.words.test(joined))) {
    for (const t of joined.matchAll(/\btracking\b[^\n]{0,40}/gi)) {
      const m = c.number.exec(t[0]);
      if (m) return { carrier: c.name, tracking: m[0] };
    }
  }
  return { carrier: CARRIERS.find((c) => c.words.test(joined))?.name ?? "", tracking: "" };
}
