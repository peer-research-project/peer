import { describe, expect, it } from "vitest";
import { buildOutline, type PdfPageText, type PdfTextItem } from "./pdf-outline";

// Round 8 (C-8d, ruling 37): no box over a figure's tick labels; a display's numerator row is not prose.
// Every text is invented (a book about quillwort cells).

function item(str: string, at: Partial<PdfTextItem> = {}): PdfTextItem {
  return { str, height: 10, width: str.length * 4.6, fontName: "body", x: 100, y: 500, ...at };
}
const PROSE_A = [
  "Quillwort cathodes fade when the lattice strains under",
  "repeated cycling, and the fade can be slowed by a coating",
  "that carries part of the strain away from the grain edges.",
  "Marsh samplers were left in the tank for the whole of the",
  "second week, and the readings that came back were steady",
  "enough to be averaged over the full run of the series.",
];
const PROSE_B = [
  "Quillwort cathodes fade when the lattice strains under",
  "repeated cycling, and the fade can be slowed by a coating",
  "that carries part of the strain away from the grain edges.",
  "Marsh samplers were left in the tank for the whole of the",
  "second week, and the readings that came back were steady",
  "enough to be averaged over the full run of the series.",
];
type Placed = { y: number; items: PdfTextItem[] };
const prose = (lines: string[], top: number): Placed[] => lines.map((t, i) => ({ y: top - i * 12, items: [item(t, { y: top - i * 12 })] }));
function pageWith(display: (top: number) => Placed[], gap = 36): PdfPageText {
  const above = prose(PROSE_A, 780);
  const rows = display(780 - 5 * 12 - gap);
  const below = prose(PROSE_B, Math.min(...rows.map((r) => r.y)) - 36);
  return { page: 1, items: [...above, ...rows, ...below].flatMap((r) => r.items) };
}
const outlineOf = (page: PdfPageText) => buildOutline([page, { ...page, page: 2 }]);
/** `outlineOf` reads the page twice, so its equations come twice: the first copy. */
const firstEquations = (page: PdfPageText) => {
  const all = outlineOf(page).equations ?? [];
  return all.slice(0, all.length / 2);
};

describe("item 1: a stack of a figure's tick labels gets no box", () => {
  const row = (text: string, y: number, x = 235, width = text.length * 4.6): Placed => ({ y, items: [item(text, { y, x, width })] });

  it("gives no box to two rows of an axis's numbers (the OCR layer of a scanned plot)", () => {
    const eqs = firstEquations(pageWith((top) => [row("5 6 7 8 9 10 11 12 13", top), row("·15", top + 7)]));
    expect(eqs.length).toBeGreaterThan(0);
    expect(eqs.every((eq) => eq.box === undefined)).toBe(true);
  });

  it("gives no box when the band holds the opening of a figure's caption (a tick the OCR layer read into its row)", () => {
    const eqs = firstEquations(pageWith((top) => [row("o", top + 8), row("0 10", top), row("FIGURE 5 0", top - 5, 76, 170)]));
    expect(eqs.every((eq) => eq.box === undefined)).toBe(true);
  });

  it("still gives a box to a stack whose rows are only subscripts and exponents (digits that neither rise nor fall)", () => {
    const eqs = firstEquations(pageWith((top) => [row("pO", top + 6, 100), row("2 9 4 8", top, 100), row("2 2", top - 6, 100)]));
    expect(eqs.length).toBeGreaterThan(0);
    expect(eqs.some((eq) => eq.box !== undefined)).toBe(true);
  });

  it("gives no box to a table's rows (three rows of numbers or more, set tight)", () => {
    const eqs = firstEquations(
      pageWith((top) => [
        row("1 (1, 1, 1) 4.849 4.830 100.00", top + 14, 100, 140),
        row("2 (3, 1, 1) 2.527 2.522 42.04", top + 7, 100, 140),
        row("3 (4, 0, 0) 2.092 2.091 64.97", top, 100, 140),
        row("4 (3, 3, 1) 1.920 1.919 5.88", top - 7, 100, 140),
      ]),
    );
    expect(eqs.length).toBeGreaterThan(0);
    expect(eqs.every((eq) => eq.box === undefined)).toBe(true);
  });

  it("still gives a box to a matrix of whole numbers (rows of numbers with no decimal point)", () => {
    const eqs = firstEquations(
      pageWith((top) => [row("1 0 0", top + 14, 100), row("1 2 3", top + 7, 100), row("0 0 1", top, 100), row("1 1 3", top - 7, 100)]),
    );
    expect(eqs.length).toBeGreaterThan(0);
    expect(eqs.some((eq) => eq.box !== undefined)).toBe(true);
  });

  it("still gives a box to a fraction with no number: a variable over a variable", () => {
    const eqs = firstEquations(pageWith((top) => [row("kT", top, 200), row("RT", top - 7, 200)]));
    expect(eqs.length).toBe(1);
    expect(eqs[0].box).toBeDefined();
  });

  it("still gives a box to a numbered equation whose numerator row is two numbers", () => {
    const page = pageWith((top) => [
      row("1 2", top + 8, 150),
      { y: top, items: [item("x = a + b", { y: top, x: 100, width: 60, fontName: "math" }), item("(4)", { y: top, x: 330, width: 14 })] },
    ]);
    const eq = firstEquations(page).find((e) => e.number === "(4)");
    expect(eq?.box).toBeDefined();
  });
});
