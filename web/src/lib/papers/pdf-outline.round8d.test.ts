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
    // Round 9 (ruling 40): such rows are no equation at all, boxed or not (they were a text-only equation before).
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

describe("item 2: the rows over the numbered row of a display are in its band", () => {
  const TOP = 780 - 5 * 12 - 36;
  const at = (text: string, y: number, x: number, fontName = "math"): Placed => ({ y, items: [item(text, { y, x, width: text.length * 4.6, fontName })] });
  const numbered = (text: string, label: string, y: number, x = 100): Placed => ({
    y,
    items: [item(text, { y, x, width: text.length * 4.6, fontName: "math" }), item(label, { y, x: 330, width: 18 })],
  });
  const eqOf = (page: PdfPageText, number: string) => firstEquations(page).find((e) => e.number === number);

  it("takes a numerator named in words ('PeakHeighti − PeakHeightk', one long run of letters) set tight over the row", () => {
    const eq = eqOf(
      pageWith((top) => [at("PeakHeighti − PeakHeightk", top + 5.5, 150), numbered("LAM(%) = × 100%", "(9)", top), at("PeakHeighi", top - 5.5, 160)]),
      "(9)",
    );
    expect(eq?.box && eq.box[3]).toBeGreaterThan(TOP + 5.5 + 6);
  });

  it("takes the display's main row when its bracket pieces ('jj zz') read as words, and the numerator over it", () => {
    const eq = eqOf(
      pageWith((top) => [
        at("i−E y", top + 16.8, 150),
        at("j a z", top + 13.1, 150),
        at("k = A expjj zz", top + 9.2, 100, "body"),
        numbered("k RT {", "(7)", top),
      ]),
      "(7)",
    );
    expect(eq?.box && eq.box[3]).toBeGreaterThan(TOP + 16.8 + 6);
  });

  it("takes rows whose words are only bracket pieces ('jj zz', 'zzj') as notation, not as a sentence", () => {
    const eq = eqOf(
      pageWith((top) => [at("jω zj ΔG z", top + 14, 150), at("0 j zjj zz jj zz", top + 9.5, 100, "body"), numbered("j g z = 3π k TB", "(2)", top)]),
      "(2)",
    );
    expect(eq?.box && eq.box[3]).toBeGreaterThan(TOP + 14 + 6);
  });

  it("stops a tight stack at the loose row two lines above it (the box does not run on through another display to the prose)", () => {
    // The gap to the prose is 90 pt, so the loose rows stand well under it.
    const top = 780 - 5 * 12 - 90;
    const eq = eqOf(
      pageWith(
        (t) => [at("a b", t + 52, 150), at("c d", t + 40, 150), at("e f", t + 14, 150), at("g h", t + 10, 150), at("m n", t + 5, 150), numbered("x = y + z", "(5)", t)],
        90,
      ),
      "(5)",
    );
    expect(eq?.box).toBeDefined();
    expect(eq?.box && eq.box[3]).toBeLessThan(top + 14 + 14);
  });

  it("leaves a tight two-word line of the sentence (the body's face, no notation) as prose: the box stops under it", () => {
    const top = 780 - 5 * 12 - 36;
    const eq = eqOf(pageWith((t) => [at("mixing, or", t + 8, 100, "body"), numbered("x = y + z", "(5)", t)]), "(5)");
    expect(eq?.box && eq.box[3]).toBeLessThan(top + 8);
  });

  it("keeps the box when the prose below a display with a tight row is far off (a caption at the foot of the page)", () => {
    const rows = [
      { y: 650, items: [item("jm t tm", { y: 643.2, x: 100, fontName: "math", width: 40 })] },
      numbered("x = y + z", "(5)", 650),
    ];
    const page: PdfPageText = { page: 1, items: [...prose(PROSE_A, 780), ...rows, ...prose(PROSE_B, 400)].flatMap((r) => r.items) };
    const eq = eqOf(page, "(5)");
    expect(eq?.box).toBeDefined();
  });

  it("does not take a row of the other column (wholly to the left of the display's rows) into the band", () => {
    const eq = eqOf(
      pageWith((t) => [
        at("a b", t + 14, 340),
        at("H = k", t + 10, 95),
        at("PeakHeighti − PeakHeightk", t + 5, 340),
        numbered("x = y + z", "(5)", t, 330),
      ]),
      "(5)",
    );
    expect(eq?.box && eq.box[0]).toBeGreaterThan(200);
  });

  it("still stops at a sentence of three words, tight or not", () => {
    const eq = eqOf(
      pageWith((top) => [at("where the symbols stand for these", top + 8, 100, "body"), numbered("x = y + z", "(5)", top)]),
      "(5)",
    );
    expect(eq?.box && eq.box[3]).toBeLessThan(TOP + 8);
  });
});
