// A plain PDF of words: the copy of a receipt that came as an email, or of a file that showed a whole card
// number. One fixed-width font, no pictures.

const PER_PAGE = 60;
const WIDE = 90;

export function textPdf(text: string): Buffer {
  const plain = text.normalize("NFKD").replace(/•/g, "*").replace(/[’‘]/g, "'").replace(/[“”]/g, '"').replace(/[–—]/g, "-").replace(/[^\x20-\x7e\n]/g, "");
  const lines = plain.split("\n").flatMap((l) => l.match(new RegExp(`.{1,${WIDE}}`, "g")) ?? [""]).slice(0, PER_PAGE * 10);
  const pages: string[][] = [];
  for (let i = 0; i < Math.max(1, lines.length); i += PER_PAGE) pages.push(lines.slice(i, i + PER_PAGE));
  const objects = [
    "<</Type/Catalog/Pages 2 0 R>>",
    `<</Type/Pages/Count ${pages.length}/Kids[${pages.map((_, i) => `${4 + i * 2} 0 R`).join(" ")}]>>`,
    "<</Type/Font/Subtype/Type1/BaseFont/Courier>>",
    ...pages.flatMap((p, i) => {
      const words = `BT /F1 10 Tf 36 750 Td 12 TL ${p.map((l) => `(${l.replace(/[\\()]/g, "\\$&")}) Tj T*`).join("\n")} ET`;
      return [`<</Type/Page/Parent 2 0 R/MediaBox[0 0 612 792]/Resources<</Font<</F1 3 0 R>>>>/Contents ${5 + i * 2} 0 R>>`, `<</Length ${words.length}>>stream\n${words}\nendstream`];
    }),
  ];
  let out = "%PDF-1.4\n";
  const at = objects.map((o, i) => {
    const from = out.length;
    out += `${i + 1} 0 obj\n${o}\nendobj\n`;
    return from;
  });
  const xref = out.length;
  out += `xref\n0 ${objects.length + 1}\n0000000000 65535 f \n${at.map((n) => `${String(n).padStart(10, "0")} 00000 n \n`).join("")}trailer<</Size ${objects.length + 1}/Root 1 0 R>>\nstartxref\n${xref}\n%%EOF`;
  return Buffer.from(out, "latin1");
}
