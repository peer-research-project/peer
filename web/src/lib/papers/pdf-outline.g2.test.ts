import { describe, expect, it } from "vitest";
import { buildOutline, type PdfPageText, type PdfTextItem } from "./pdf-outline";

// G2 (PDF garbled text, round 3): structure rules for scans and short papers. Every text is invented.

function item(str: string, at: Partial<PdfTextItem> = {}): PdfTextItem {
  return { str, height: 10, width: str.length * 4.6, fontName: "body", x: 100, y: 500, ...at };
}
type Row = [string, Partial<PdfTextItem>?];
const pageOf = (n: number, rows: Row[], top = 780, pitch = 12): PdfPageText => ({
  page: n,
  items: rows.map(([text, at], i) => item(text, { y: top - i * pitch, ...at })),
});
const headingsOf = (pages: PdfPageText[]) => (buildOutline(pages).sections ?? []).map((s) => s.heading);

const PROSE = [
  "Quillwort cathodes fade when the lattice strains under",
  "repeated cycling, and the fade can be slowed by a coating",
  "that carries part of the strain away from the grain edges.",
  "Marsh samplers were left in the tank for the whole of the",
  "second week, and the readings that came back were steady",
  "enough to be averaged over the full run of the series.",
];

describe("1-B2-01 a scan's page-local font ids", () => {
  const pageWith = (n: number, font: (i: number) => string): PdfPageText =>
    pageOf(n, [...PROSE, ...PROSE].map((t, i): Row => [t, { fontName: font(n) }]));
  const scanPages = [1, 2, 3, 4].map((n) => pageWith(n, (p) => `page-${p}-font`));
  const bornDigital = [1, 2, 3, 4].map((n) => pageWith(n, () => "shared-font"));

  it("does not read every paragraph-opening line of a scan as a heading", () => {
    // Without the normalisation each page's lines are "another face" than the one page the body face was read from.
    expect(headingsOf(scanPages).filter(Boolean)).toEqual([]);
  });

  it("leaves a born-digital paper (one font across pages) as it was", () => {
    expect(headingsOf(bornDigital).filter(Boolean)).toEqual([]);
  });

  it("still finds a heading set in its own face on a scan page", () => {
    const pages = scanPages.map((p, i) =>
      i === 1
        ? { ...p, items: [item("Crystal growth", { fontName: "page-2-italic", y: 790 }), ...p.items] }
        : p,
    );
    expect(headingsOf(pages)).toContain("Crystal growth");
  });
});
