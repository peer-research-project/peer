import { describe, expect, it } from "vitest";
import { extractPdfTextFromBytes } from "./pdf-text";
import type { Run } from "./minimal-pdf.test-helper";

// C1 / 1-B1-05: a scan with an invisible OCR text layer is told apart from a normal PDF by its operator list
// (a picture over the whole page + text render mode 3), not by guessing at word quality.

const PAGE_RUNS: Run[] = [
  ["Reading Papers With A Question In Mind", 72, 80, 18],
  ["Abstract", 72, 130, 14],
  ["We study how readers find the few sentences that answer their question.", 72, 150, 11],
  ["A map of the paper before reading shortens the search considerably.", 72, 164, 11],
  ["1 Introduction", 72, 210, 11],
  ["Every paper is a haystack and the reader is looking for a few needles in it.", 72, 230, 11],
  ["Without a map, the only strategy is to read everything from the first page.", 72, 244, 11],
];

/** A PDF of `pages` copies of PAGE_RUNS. `image`: size (points) of a picture drawn on each page; `mode`: text render mode. */
function pdfOf(options: { pages: number; image?: [number, number]; mode: 0 | 3 }): Buffer {
  const objects: Array<string | { dict: string; data: Buffer }> = [];
  const add = (b: (typeof objects)[number]) => objects.push(b);
  add("<< /Type /Font /Subtype /Type1 /BaseFont /Helvetica /Encoding /WinAnsiEncoding >>"); // 1
  add({ dict: "<< /Type /XObject /Subtype /Image /Width 1 /Height 1 /ColorSpace /DeviceGray /BitsPerComponent 8 /Length 1 >>", data: Buffer.from([200]) }); // 2
  const pagesId = add(""); // 3
  const esc = (s: string) => s.replace(/\\/g, "\\\\").replace(/\(/g, "\\(").replace(/\)/g, "\\)");
  const kids: number[] = [];
  for (let p = 0; p < options.pages; p++) {
    // The first page is the paper's frame; the others carry their own sentences (a line repeated on every page would
    // be read as a running head and dropped).
    const runs: Run[] =
      p === 0
        ? PAGE_RUNS
        : [
            [`Section ${p} of the study describes trial number ${p * 7} in some detail here.`, 72, 100, 11],
            [`Participants ${p * 3} through ${p * 3 + 2} completed every task without help.`, 72, 114, 11],
          ];
    const text = runs.map(([t, x, top, size]) => `BT /F1 ${size} Tf ${options.mode} Tr ${x} ${842 - top} Td (${esc(t)}) Tj ET`).join("\n");
    const picture = options.image ? `q ${options.image[0]} 0 0 ${options.image[1]} 0 0 cm /Im1 Do Q\n` : "";
    const stream = picture + text;
    const contents = add({ dict: `<< /Length ${Buffer.byteLength(stream, "latin1")} >>`, data: Buffer.from(stream, "latin1") });
    kids.push(add(`<< /Type /Page /Parent ${pagesId} 0 R /MediaBox [0 0 595 842] /Resources << /Font << /F1 1 0 R >> /XObject << /Im1 2 0 R >> >> /Contents ${contents} 0 R >>`));
  }
  objects[pagesId - 1] = `<< /Type /Pages /Kids [${kids.map((k) => `${k} 0 R`).join(" ")}] /Count ${kids.length} >>`;
  const catalog = add(`<< /Type /Catalog /Pages ${pagesId} 0 R >>`);
  const chunks: Buffer[] = [Buffer.from("%PDF-1.4\n", "latin1")];
  const offsets: number[] = [];
  let length = chunks[0]!.length;
  objects.forEach((o, i) => {
    offsets.push(length);
    const c =
      typeof o === "string"
        ? Buffer.from(`${i + 1} 0 obj\n${o}\nendobj\n`, "latin1")
        : Buffer.concat([Buffer.from(`${i + 1} 0 obj\n${o.dict}\nstream\n`, "latin1"), o.data, Buffer.from("\nendstream\nendobj\n", "latin1")]);
    chunks.push(c);
    length += c.length;
  });
  const tail =
    `xref\n0 ${objects.length + 1}\n0000000000 65535 f \n` +
    offsets.map((o) => `${String(o).padStart(10, "0")} 00000 n \n`).join("") +
    `trailer\n<< /Size ${objects.length + 1} /Root ${catalog} 0 R >>\nstartxref\n${length}\n%%EOF\n`;
  chunks.push(Buffer.from(tail, "latin1"));
  return Buffer.concat(chunks);
}

const ocrLayerOf = async (pdf: Buffer) => {
  const result = await extractPdfTextFromBytes(pdf);
  expect(result.ok).toBe(true);
  return result.doc!.textQuality?.ocrLayer;
};

describe("textQuality.ocrLayer (C1, 1-B1-05)", () => {
  it("is true for pages that are a full-page picture with invisible text", async () => {
    expect(await ocrLayerOf(pdfOf({ pages: 3, image: [595, 842], mode: 3 }))).toBe(true);
  });

  it("is absent for a normal PDF", async () => {
    expect(await ocrLayerOf(pdfOf({ pages: 3, mode: 0 }))).toBeUndefined();
  });

  it("is absent when the text is invisible but no picture covers the page, or a picture has visible text", async () => {
    expect(await ocrLayerOf(pdfOf({ pages: 3, mode: 3 }))).toBeUndefined();
    expect(await ocrLayerOf(pdfOf({ pages: 3, image: [595, 842], mode: 0 }))).toBeUndefined();
  });

  it("is absent when the picture is only a small figure", async () => {
    expect(await ocrLayerOf(pdfOf({ pages: 3, image: [100, 100], mode: 3 }))).toBeUndefined();
  });
});
