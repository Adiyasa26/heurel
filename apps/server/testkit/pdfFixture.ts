/** A PDF with one Helvetica page per entry; an empty entry is a page with a drawing and no text. */
export function pdfFixture(pages: readonly string[], options: { password?: boolean } = {}) {
  const objects = [
    "<< /Type /Catalog /Pages 2 0 R >>",
    "",
    "<< /Type /Font /Subtype /Type1 /BaseFont /Helvetica >>",
  ];
  const add = (object: string) => objects.push(object);
  const kids = pages.map((page) => {
    const lines = page.split("\n").filter(Boolean);
    const shown = lines.map((line) => `(${line.replace(/[\\()]/g, "\\$&")}) Tj T*`).join(" ");
    const body = shown ? `BT /F1 12 Tf 14 TL 50 780 Td ${shown} ET` : "0 0 10 10 re f";
    const contents = add(`<< /Length ${body.length} >>\nstream\n${body}\nendstream`);
    return add(
      `<< /Type /Page /Parent 2 0 R /MediaBox [0 0 595 842] /Resources << /Font << /F1 3 0 R >> >> /Contents ${contents} 0 R >>`,
    );
  });
  objects[1] = `<< /Type /Pages /Count ${kids.length} /Kids [${kids.map((id) => `${id} 0 R`).join(" ")}] >>`;
  // No password matches these made-up keys, so a reader always asks for one.
  const encrypt = options.password
    ? `/Encrypt ${add(
        `<< /Filter /Standard /V 1 /R 2 /Length 40 /P -4 /O <${"41".repeat(32)}> /U <${"42".repeat(32)}> >>`,
      )} 0 R /ID [<00><00>]`
    : "";
  let out = "%PDF-1.4\n";
  const offsets = objects.map((object, index) => {
    const offset = out.length;
    out += `${index + 1} 0 obj\n${object}\nendobj\n`;
    return `${String(offset).padStart(10, "0")} 00000 n \n`;
  });
  const start = out.length;
  out += `xref\n0 ${objects.length + 1}\n0000000000 65535 f \n${offsets.join("")}trailer\n<< /Size ${objects.length + 1} /Root 1 0 R ${encrypt} >>\nstartxref\n${start}\n%%EOF`;
  return Buffer.from(out, "latin1");
}
