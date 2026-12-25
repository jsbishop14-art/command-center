import { mailFile, mailMessage, myMailAddress } from "@/lib/mail/read";
import type { Attached } from "@/lib/mail/send";
import { maskNumbers, showsCard } from "./mask";
import { textPdf } from "./pdf";
import { readFileText, toJpeg } from "./reader";
import { loadFile, type Receipt } from "./store";
import { SettingError } from "@/lib/assistant/settings";

// The file that goes with a receipt when it is entered or forwarded. An emailed one is read from Gmail
// again, so no second copy is kept. If it shows a whole card number, or is too big for EZ Binder, a copy
// of its words with the number cut goes instead.

const MOST = 2_200_000; // EZ Binder takes 3 MB once encoded, which is about a third bigger than the file

export const typeOf = (b: Buffer): "application/pdf" | "image/jpeg" | "image/png" | "other" =>
  b.subarray(0, 1024).includes("%PDF-") ? "application/pdf" : b[0] === 0xff && b[1] === 0xd8 ? "image/jpeg" : b.subarray(1, 4).toString("latin1") === "PNG" ? "image/png" : "other";

const words = (text: string): Attached => ({ name: "receipt.pdf", type: "application/pdf", data: textPdf(maskNumbers(text)) });

async function ready(data: Buffer): Promise<Attached> {
  const read = await readFileText(data);
  if (!read) throw new SettingError("The receipt's file could not be opened again, so nothing was sent. Try again in a minute.");
  if (showsCard(read.text)) return words(read.text);
  const type = typeOf(data);
  if (type === "application/pdf") return data.length <= MOST ? { name: "receipt.pdf", type, data } : words(read.text);
  if (type !== "other" && data.length <= MOST) return { name: type === "image/png" ? "receipt.png" : "receipt.jpg", type, data };
  const small = await toJpeg(data, MOST);
  if (!small) throw new SettingError("The photo could not be made small enough for EZ Binder, so nothing was sent.");
  return { name: "receipt.jpg", type: "image/jpeg", data: small };
}

// null = it has none: a charge from a statement.
export async function receiptFile(r: Receipt): Promise<Attached | null> {
  if (r.source === "statement") return null;
  if (r.source === "drop") {
    const data = r.file ? loadFile(r.file) : null;
    if (!data) throw new SettingError("The dropped file is no longer on this Mac. Drop it again.");
    return ready(data);
  }
  const gone = new SettingError("That email is no longer in Gmail, so its receipt cannot be attached. Drop the file instead.");
  if (r.partId !== null) {
    const data = await mailFile(r.mailId!, r.partId);
    if (!data) throw gone;
    return ready(data);
  }
  const m = await mailMessage(r.mailId!, await myMailAddress());
  if (!m) throw gone;
  return words([`From: ${m.fromName || m.from}`, `Subject: ${m.subject}`, "", m.body].join("\n"));
}
