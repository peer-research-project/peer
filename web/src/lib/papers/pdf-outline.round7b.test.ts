import { describe, expect, it } from "vitest";
import { buildOutline, equationOf, type PdfLine, type PdfPageText, type PdfTextItem } from "./pdf-outline";

// Round 7 (C-7b, ruling 30): the first row of a display is in its band; chapter-numbered labels "(3.8)".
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
  "where the symbols stand for the quantities that the marsh",
  "samplers measured in the second week of the long series",
  "and the readings were averaged over the whole of the run.",
  "Quillwort cathodes fade when the lattice strains under",
  "repeated cycling, and the fade can be slowed by a coating",
  "that carries part of the strain away from the grain edges.",
];
type Placed = { y: number; items: PdfTextItem[] };
const prose = (lines: string[], top: number): Placed[] => lines.map((t, i) => ({ y: top - i * 12, items: [item(t, { y: top - i * 12 })] }));
function pageWith(display: (top: number) => Placed[], gap = 24): PdfPageText {
  const above = prose(PROSE_A, 780);
  const rows = display(780 - 5 * 12 - gap);
  const below = prose(PROSE_B, Math.min(...rows.map((r) => r.y)) - 24);
  return { page: 1, items: [...above, ...rows, ...below].flatMap((r) => r.items) };
}
const outlineOf = (page: PdfPageText) => buildOutline([page, { ...page, page: 2 }]);

describe("item 1: a display's first row set with the math font's brackets is not prose", () => {
  // The font reads "(" as eth and ")" as capital thorn: "u rð j β; τ²Þ" are three "words" of two letters to a naive count.
  const FIRST = "u rð j β; τ²Þ ¼ ∫u r qj ; τ² u qð jβÞdq";
  const display = (top: number): Placed[] => [
    { y: top, items: [item(FIRST, { y: top, x: 90, height: 14, fontName: "bigmath", width: 120 })] },
    { y: top - 16, items: [item("¼ ð2 πÞN =2 B þ ΦA", { y: top - 16, x: 126, fontName: "math", width: 150 }), item("(25)", { y: top - 16, x: 330, width: 18 })] },
    { y: top - 30, items: [item("exp t B þ ΦA", { y: top - 30, x: 150, fontName: "math", width: 90 })] },
  ];

  it("keeps the first row inside the equation's box", () => {
    const page = pageWith(display);
    const eq = outlineOf(page).equations?.[0];
    expect(eq?.number).toBe("(25)");
    const topRow = 780 - 5 * 12 - 24;
    expect(eq?.box && eq.box[3]).toBeGreaterThan(topRow + 5);
    expect(eq?.box && eq.box[0]).toBeLessThan(100);
  });

  it("keeps the first row's text out of the prose", () => {
    const body = (outlineOf(pageWith(display)).sections ?? []).map((s) => s.text).join("\n");
    expect(body).not.toContain("∫u r");
  });

  it("still stops at a real sentence of three words", () => {
    const page = pageWith((top) => [
      { y: top, items: [item("where the first row is a sentence of words", { y: top })] },
      ...display(top - 16).slice(1),
    ]);
    const eq = outlineOf(page).equations?.[0];
    const topRow = 780 - 5 * 12 - 24 - 16;
    expect(eq?.box && eq.box[3]).toBeLessThan(topRow + 12);
  });
});

describe("item 2: chapter-numbered labels", () => {
  const numbered = (text: string, label: string, y: number): Placed => ({
    y,
    items: [item(text, { y, x: 100, width: 150, fontName: "math" }), item(label, { y, x: 330, width: 22 })],
  });
  // `outlineOf` reads the page twice (a paper has more than one page), so its equations come twice.
  const numberOf = (rows: (top: number) => Placed[]) => {
    const all = outlineOf(pageWith(rows)).equations ?? [];
    return all.slice(0, all.length / 2).map((e) => e.number);
  };

  it("takes (3.8), (3.10), (3.2.1) and (3.10a) at the right margin of a display", () => {
    for (const label of ["(3.8)", "(3.10)", "(3.2.1)", "(3.10a)"]) {
      expect(numberOf((top) => [numbered("2Li + Sb = Li2Sb", label, top)])).toEqual([label]);
    }
  });

  it("gives the display a box and takes it out of the prose", () => {
    const outline = outlineOf(pageWith((top) => [numbered("2Li + Sb = Li2Sb", "(3.8)", top)]));
    expect(outline.equations?.[0]?.box).toBeDefined();
    expect((outline.sections ?? []).map((s) => s.text).join("\n")).not.toContain("2Li + Sb");
  });

  it("takes a label standing alone at the right margin beside its rows (the orphan label)", () => {
    const outline = outlineOf(
      pageWith((top) => [
        { y: top, items: [item("Li + Li2Sb = Li3Sb", { y: top, x: 180, width: 100, fontName: "math" })] },
        { y: top - 4, items: [item("(3.9)", { y: top - 4, x: 330, width: 22 })] },
      ]),
    );
    expect(outline.equations?.map((e) => e.number)).toContain("(3.9)");
  });

  it("does not take a decimal that is a value, a citation of a quantity or a number with words around it", () => {
    expect(numberOf((top) => [numbered("2Li + Sb = Li2Sb", "(3.8 eV)", top)])).toEqual([]);
    expect(numberOf((top) => [numbered("2Li + Sb = Li2Sb", "(0.8)", top)])).toEqual([]);
    expect(numberOf((top) => [numbered("2Li + Sb = Li2Sb", "(3.)", top)])).toEqual([]);
    expect(numberOf((top) => [numbered("x = 4 and the mean of the run", "(2.5)", top)])).toEqual([]);
  });

  it("does not take a decimal at the end of a row of one run (nothing to tell it from a value in a sentence)", () => {
    const line = (text: string): PdfLine => ({ page: 1, text, x: 100, y: 500, size: 10, font: "body" });
    expect(equationOf(line("2Li + Sb = Li2Sb (3.8)"))).toBeNull();
    expect(equationOf(line("2Li + Sb = Li2Sb (38)"))?.number).toBe("(38)");
  });
});

describe("item 2b: a prose line set tight above or below a display does not cut its ink", () => {
  const numbered = (text: string, label: string, y: number): Placed => ({
    y,
    items: [item(text, { y, x: 100, width: 150, fontName: "math" }), item(label, { y, x: 330, width: 22 })],
  });
  it("holds the whole numbered row when a one-word line stands 9 pt above it", () => {
    // "and" at 700, the numbered row's baseline at 691: the room (700 - 5 = 695) is under the row's capitals (691 + 7.5)
    const rows: Placed[] = [
      ...prose(PROSE_A, 760),
      { y: 700, items: [item("and", { y: 700 })] },
      numbered("2Li + Sb = Li2Sb", "(3.9)", 691),
      ...prose(PROSE_B, 650),
    ];
    const outline = buildOutline([{ page: 1, items: rows.flatMap((r) => r.items) }, { page: 2, items: [] }]);
    const eq = outline.equations?.[0];
    expect(eq?.number).toBe("(3.9)");
    // the row's capitals reach 691 + 7.5; the box stops just under the baseline of "and" (700 - 2)
    expect(eq?.box && eq.box[3]).toBeGreaterThanOrEqual(697.9);
    expect(eq?.box && eq.box[3]).toBeLessThanOrEqual(700);
  });
  it("still holds the whole numbered row when a prose line stands tight under it", () => {
    const rows: Placed[] = [
      ...prose(PROSE_A, 760),
      numbered("2Li + Sb = Li2Sb", "(3.9)", 680),
      { y: 673, items: [item("and the symbols are", { y: 673 })] },
      ...prose(PROSE_B, 661),
    ];
    const outline = buildOutline([{ page: 1, items: rows.flatMap((r) => r.items) }, { page: 2, items: [] }]);
    const eq = outline.equations?.[0];
    expect(eq?.box && eq.box[1]).toBeLessThanOrEqual(680 - 3);
  });
});
