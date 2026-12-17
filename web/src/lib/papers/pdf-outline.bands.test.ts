import { describe, expect, it } from "vitest";
import { buildOutline, equationOf, linesOfPage, type PdfPageText, type PdfTextItem } from "./pdf-outline";

// Round 4 (C-E): an equation's band, its box and its number. Every text is invented.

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
/** A page with prose, then the given display rows, then more prose: the display's first row stands `gap` under the prose above. */
function pageWith(display: (top: number) => Placed[], gap = 24): PdfPageText {
  const above = prose(PROSE_A, 780);
  const aboveBottom = 780 - 5 * 12;
  const rows = display(aboveBottom - gap);
  const last = Math.min(...rows.map((r) => r.y));
  const below = prose(PROSE_B, last - 24);
  return { page: 1, items: [...above, ...rows, ...below].flatMap((r) => r.items) };
}
const mathRow = (text: string, y: number, x = 180, font = "math"): Placed => ({ y, items: [item(text, { y, x, fontName: font })] });
const numbered = (text: string, label: string, y: number): Placed => ({
  y,
  items: [item(text, { y, x: 100, width: 150 }), item(label, { y, x: 330, width: 18 })],
});
const outlineOf = (page: PdfPageText) => buildOutline([page, { ...page, page: 2 }]);
const first = (page: PdfPageText) => outlineOf(page).equations?.[0];

describe("the band of a numbered equation takes every row of its display (round 4, E1)", () => {
  // numerator over the numbered row over a denominator, set apart from the prose by the usual display space
  const display = (top: number): Placed[] => [mathRow("S hixi", top), numbered("L = h1 h2 =", "(8)", top - 8), mathRow("p1 p2 zq", top - 16, 150)];
  const page = pageWith(display);

  it("puts the numerator above the numbered row inside the box, and keeps its text out of the prose", () => {
    const outline = outlineOf(page);
    const eq = outline.equations?.[0];
    expect(eq?.number).toBe("(8)");
    // numerator baseline 780-60-24=696; its ink reaches above it by about its height
    expect(eq?.box && eq.box[3]).toBeGreaterThan(696 + 6);
    expect(eq?.box && eq.box[1]).toBeLessThan(680 - 1);
    const body = (outline.sections ?? []).map((s) => s.text).join("\n");
    expect(body).not.toContain("hixi");
    expect(body).not.toContain("p1 p2");
  });

  it("does not make a heading of the numerator (a short row in a face of its own)", () => {
    expect((outlineOf(page).sections ?? []).map((s) => s.heading).filter(Boolean)).not.toContain("S hixi");
  });

  it("starts the box below the descenders of the prose line above, not at its baseline", () => {
    const eq = first(page);
    const proseBaseline = 780 - 5 * 12;
    expect(eq?.box && eq.box[3]).toBeLessThanOrEqual(proseBaseline - 10 * 0.45);
  });

  it("is not stopped by a big bracket row of 30 characters (a row far larger than the body is not prose)", () => {
    const big = pageWith((top) => [
      { y: top, items: [item("((N+b*)ze eta ) ( N e) xx", { y: top, x: 120, height: 24, fontName: "math" })] },
      numbered("exp exp = ", "(14)", top - 14),
      mathRow("kT kT", top - 22, 150),
    ]);
    const eq = first(big);
    expect(eq?.number).toBe("(14)");
    expect(eq?.box && eq.box[3]).toBeGreaterThan(780 - 60 - 24);
  });
});

describe("two numbered rows with no prose between them (round 4, E2)", () => {
  const stacked = pageWith((top) => [
    mathRow("n1 n2", top, 150),
    numbered("N = a b", "(5)", top - 8),
    mathRow("d1 d2", top - 16, 150),
    mathRow("m1 m2", top - 32, 150),
    numbered("G = c d", "(6)", top - 40),
    mathRow("e1 e2", top - 48, 150),
  ]);

  it("gives each its own box, split at the widest gap between them", () => {
    const eqs = (outlineOf(stacked).equations ?? []).slice(0, 2);
    expect(eqs.map((e) => e.number)).toEqual(["(5)", "(6)"]);
    const [a, b] = eqs;
    expect(a.box && b.box && a.box[1]).toBeGreaterThanOrEqual(b.box![3]);
    // (5)'s denominator is in (5)'s box and (6)'s numerator is in (6)'s
    const top = 780 - 60 - 24;
    expect(a.box![1]).toBeLessThan(top - 16);
    expect(b.box![3]).toBeGreaterThan(top - 32);
  });
});

describe("a row that runs a sentence on is prose, not part of the band (round 4, E1)", () => {
  it("leaves a lone 'x' flush with the column, at the leading below prose, in the prose", () => {
    // prose baseline 720; "eta" one leading under it (708); the display's first row 25 under that
    const withTail = pageWith((top) => [
      { y: top + 25, items: [item("eta", { y: top + 25, x: 100, fontName: "math", width: 12 })] },
      mathRow("n1 n2", top, 150),
      numbered("N = a b", "(5)", top - 8),
      mathRow("d1 d2", top - 16, 150),
    ], 24 + 13);
    const eq = first(withTail);
    expect(eq?.number).toBe("(5)");
    // the box top is under the line "eta" (baseline 708), above the numerator (683)
    expect(eq?.box && eq.box[3]).toBeLessThanOrEqual(708 - 10 * 0.45);
    expect(eq?.box && eq.box[3]).toBeGreaterThan(683 + 6);
    expect((outlineOf(withTail).sections ?? []).map((s) => s.text).join("\n")).toContain("eta");
  });
});

describe("a number standing alone at the right margin (round 4, E3)", () => {
  const orphan = pageWith((top) => [
    mathRow("0 RT", top, 150),
    { y: top - 8, items: [item("E = E0 + ln for n = 0,1", { y: top - 8, x: 100, width: 220 })] },
    mathRow("zF a(v)", top - 16, 150),
    { y: top - 24, items: [item("(26)", { y: top - 24, x: 330, width: 18 })] },
  ]);

  it("finds the equation from the rows beside the number and boxes the whole display", () => {
    const eq = first(orphan);
    expect(eq?.number).toBe("(26)");
    expect(eq?.text).toContain("E = E0");
    const top = 780 - 60 - 24;
    expect(eq?.box && eq.box[3]).toBeGreaterThan(top);
    expect(eq?.box && eq.box[1]).toBeLessThan(top - 24 - 1);
    const body = (outlineOf(orphan).sections ?? []).map((s) => s.text).join("\n");
    expect(body).not.toContain("(26)");
  });

  it("ignores a lone bracketed number that has no equals sign beside it (a table's index)", () => {
    const table = pageWith((top) => [
      mathRow("Au 799 4", top, 150),
      mathRow("Cu 100 2", top - 14, 150),
      { y: top - 28, items: [item("Ag -125 0", { y: top - 28, x: 100, width: 90 })] },
      { y: top - 42, items: [item("(100)", { y: top - 42, x: 330, width: 20 })] },
    ]);
    expect(outlineOf(table).equations ?? []).toEqual([]);
  });
});

describe("a number an OCR layer writes in three runs (round 4, E4)", () => {
  const scanRow = (text: string): PdfTextItem[] => [
    item(text, { y: 500, x: 100, width: 150 }),
    item(" ", { y: 500, x: 250, width: 190 }),
    item("( 1", { y: 500, x: 440, width: 13 }),
    item(" ", { y: 500, x: 453, width: 1 }),
    item(")", { y: 500, x: 454, width: 4 }),
  ];

  it("is the number of the equation on that row", () => {
    const lines = linesOfPage({ page: 1, items: scanRow("A = K S") });
    expect(equationOf(lines[0])?.number).toBe("(1)");
  });

  it("still refuses a sentence that ends in a bracket of its own", () => {
    const lines = linesOfPage({ page: 1, items: [item("the rate was fixed at A = 2 (see", { y: 500, x: 100, width: 150 }), item(" ", { y: 500, x: 250, width: 190 }), item("(2", { y: 500, x: 440, width: 8 }), item(")", { y: 500, x: 448, width: 4 })] });
    // the bracket opens in a run of its own here too, so it reads as a number; the guard is the words before it
    expect(equationOf(lines[0])).toBeNull();
  });
});
