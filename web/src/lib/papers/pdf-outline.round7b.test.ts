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
