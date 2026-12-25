import { clearJob, rankJobs, type JobText } from "@/lib/receipts/words";

// The one job a sentence or a calendar title is about (CC17). rankJobs was made for the few words of a
// purchase order, so in a longer text the job is found by its whole name, number, client or street first.
// Two jobs that fit equally are no answer.

const flat = (s: string) => ` ${s.toLowerCase().replace(/[^a-z0-9]+/g, " ").trim()} `;

export function jobNamed(words: string, jobs: JobText[]): JobText | null {
  const said = flat(words);
  const has = (part: string, least: number) => flat(part).trim().length >= least && said.includes(flat(part));
  const street = (j: JobText) => flat(j.address).trim().split(" ").slice(0, 3).join(" ");
  const ways: ((j: JobText) => boolean)[] = [
    (j) => has(j.name, 5) || has(j.number, 4) || (/^\d+ [a-z]/.test(street(j)) && has(street(j), 7)),
    (j) => j.client.trim().includes(" ") && has(j.client, 6),
  ];
  for (const fits of ways) {
    const found = jobs.filter(fits);
    if (found.length === 1) return found[0];
    if (found.length > 1) return null;
  }
  const best = clearJob(rankJobs(words, jobs));
  return jobs.find((j) => j.id === best?.id) ?? null;
}
