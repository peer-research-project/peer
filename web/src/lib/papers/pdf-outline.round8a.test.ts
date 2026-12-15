import { describe, expect, it } from "vitest";
import { buildOutline, type PdfPageText, type PdfTextItem } from "./pdf-outline";

// Round 8 (C-8a, rulings 34 and 36): synthetic rows only (a book about quillwort cells; no sentence of any real paper).

function item(str: string, at: Partial<PdfTextItem> = {}): PdfTextItem {
  return { str, height: 11, width: str.length * 4.6, fontName: "body", x: 100, y: 500, ...at };
}
const PROSE = [
  "The cells were cycled between the limits that the supplier gave for them",
  "and the capacity that was measured at each rate is shown in the table",
  "where the first column holds the rate and the second holds the capacity",
  "of the film that was made on the same day as the one that was tested.",
];
const headings = (pages: PdfPageText[]) => (buildOutline(pages).sections ?? []).map((s) => s.heading);

describe("ruling 34: a scan's run-in title whose dash run the OCR read as dots and tildes keeps its row", () => {
  // Each page has fonts of its own (a scan). Page 2: prose, then the italic title line, then prose in the body face.
  const build = (title: string, scan = true): PdfPageText[] =>
    [1, 2, 3, 4].map((n) => {
      const body = scan ? `page-${n}-font` : "shared-font";
      const alt = scan ? `page-${n}-italic` : "shared-italic";
      const prose = (top: number): PdfTextItem[] => PROSE.map((t, i) => item(t, { fontName: body, y: top - i * 12 }));
      const items = [...prose(780)];
      if (n === 2) items.push(...prose(700), item(title, { fontName: alt, height: 12, x: 109, y: 640 }), ...prose(628));
      return { page: n, items };
    });

  it("takes the whole title, with its commas, and not the dots and tildes", () => {
    const got = headings(build("Growth overpotential, rate, and quillwort time, . ~ . ~"));
    expect(got).toContain("Growth overpotential, rate, and quillwort time");
    expect(got.join("|")).not.toContain("~ .");
  });

  it("leaves a born-digital paper, a title with a digit, a sentence and a line that only ends in a stop alone", () => {
    expect(headings(build("Growth overpotential, rate, and quillwort time, . ~ . ~", false))).not.toContain("Growth overpotential, rate, and quillwort time");
    expect(headings(build("Growth of 3 cells, rate, and quillwort time, . ~ . ~"))).not.toContain("Growth of 3 cells, rate, and quillwort time");
    expect(headings(build("The cell was sealed under argon, and was tight, . ~ . ~"))).not.toContain("The cell was sealed under argon, and was tight,");
    expect(headings(build("Growth overpotential, rate, and quillwort time, ."))).not.toContain("Growth overpotential, rate, and quillwort time");
  });
});
