import { describe, expect, it } from "vitest";
import { buildOutline, type PdfPageText, type PdfTextItem } from "./pdf-outline";

// Round 9 (C-9c, ruling 40): a bound volume's next article starts on the page where the list ends; its display equation keeps its box.
// Every text is invented (a book about quillwort cells).

function item(str: string, at: Partial<PdfTextItem> = {}): PdfTextItem {
  return { str, height: 10, width: str.length * 4.6, fontName: "body", x: 100, y: 500, ...at };
}
interface Row {
  text: string;
  x?: number;
  gap?: number;
  height?: number;
  fontName?: string;
}
function page(n: number, rows: Row[], top = 780): PdfPageText {
  let y = top;
  return {
    page: n,
    items: rows.map((row, i) => {
      y -= i === 0 ? 0 : (row.gap ?? 14);
      return item(row.text, { y, x: row.x ?? 100, ...(row.height ? { height: row.height } : {}), ...(row.fontName ? { fontName: row.fontName } : {}) });
    }),
  };
}
const P = (text: string): Row => ({ text });
const H = (text: string): Row => ({ text, height: 12, gap: 28 });
const PROSE = [
  "The cells were cycled between the limits that the supplier gave for them",
  "and the capacity that was measured at each rate is shown in the table",
  "where the first column holds the rate and the second holds the capacity",
  "of the film that was made on the same day as the one that was tested.",
];
const prose = (): Row[] => PROSE.map(P);
const ENTRIES = [
  P("[1] A. Quillwort, B. Sedge, Growth of the quillwort cell wall, J. Invented Bot. 12 (1990)"),
  P("[2] C. Rush, The reed and its cells, Reedbed Press, Marsh City, 1984, p. 55."),
  P("[3] D. Fen, E. Bog, Wall thickness under flooding, Ann. Mire Sci. 7 (2001) 1-9."),
  P("[4] F. Moss, Peat chemistry, Mire Rev. 3 (1975) 22-30."),
];
const TITLE: Row = { text: "Wall Thickness of Quillwort Cells under Repeated Flooding in Peat Beds", height: 20, gap: 34 };
const DISPLAY: Row[] = [
  { ...P("Here the thickness is given by the relation"), gap: 30 },
  { text: "E = RT ln(c1/c2)    (3)", x: 100, gap: 30 },
  { ...P("where R is the gas constant and T is the absolute temperature of the bed"), gap: 30 },
];
const volume = (listHeading: Row) => buildOutline([page(1, [H("1 Introduction"), ...prose(), ...prose(), H("2 Results"), ...prose(), H("3 Conclusions"), ...prose()]), page(2, [listHeading, ...ENTRIES, TITLE, H("Introduction"), ...prose(), ...DISPLAY, ...prose()])]);

describe("round 9 (ruling 40): the next article after a list found by its words alone", () => {
  it("is read, and its display equation has a box", () => {
    const out = volume({ text: "R E F E R E N C E S", height: 8 });
    expect(out.references?.entries).toHaveLength(4);
    const eq = (out.equations ?? []).filter((e) => e.number === "(3)");
    expect(eq).toHaveLength(1);
    expect(eq[0].box).toBeDefined();
    expect(out.sections?.some((s) => /Wall Thickness|Introduction/.test(s.heading ?? "") && s.page === 2)).toBe(true);
  });
});

describe("round 9 (ruling 40): a figure's labels are no equation", () => {
  const ROW = (text: string, y: number, x = 235, size = 10): { y: number; items: PdfTextItem[] } => ({ y, items: [item(text, { y, x, width: text.length * 4.6, height: size })] });
  const lines = (top: number, rows: { y: number; items: PdfTextItem[] }[]): PdfPageText => {
    const above = PROSE.map((t, i) => ({ y: top - i * 12, items: [item(t, { y: top - i * 12 })] }));
    const bottom = Math.min(...rows.map((r) => r.y));
    const below = PROSE.map((t, i) => ({ y: bottom - 60 - i * 12, items: [item(t, { y: bottom - 60 - i * 12 })] }));
    return { page: 1, items: [...above, ...rows, ...below].flatMap((r) => r.items) };
  };
  const eqsOf = (page: PdfPageText) => {
    const all = buildOutline([page, { ...page, page: 2 }]).equations ?? [];
    return all.slice(0, all.length / 2);
  };
  const textOf = (page: PdfPageText) => (buildOutline([page, { ...page, page: 2 }]).sections ?? []).map((s) => s.text).join("\n");

  it("a row of tick numbers (a raised number read as digits, a bullet between) with the axis title in capitals under it: no box, no equation", () => {
    const page = lines(700, [ROW("o 7", 600, 265), ROW("5 \u2022 \u00b9\u2070 \u00b9\u00b2", 592.5), ROW("PHOSPHORUS CONTENT, WT. PERCENT", 578, 240, 5.2)]);
    expect(eqsOf(page)).toHaveLength(0);
    expect(textOf(page)).not.toContain("5 \u2022");
  });

  it("a tick row alone (no axis title) is not taken for an axis: a stack of whole numbers that rise keeps its box when a symbol is in it", () => {
    const page = lines(700, [ROW("pO", 606, 100), ROW("2 9 4 8", 600, 100), ROW("2 2", 594, 100)]);
    expect(eqsOf(page).some((e) => e.box !== undefined)).toBe(true);
  });

  it("an axis title in capitals beside a row that is no tick row leaves a real fraction its box", () => {
    const page = lines(700, [ROW("kT", 606, 200), ROW("RT", 600, 200), ROW("TEMPERATURE RISE, KELVIN", 560, 300)]);
    expect(eqsOf(page).some((e) => e.box !== undefined)).toBe(true);
  });
  it("two rows of a plot's ticks with the opening of its caption beside them, and rows of an axis that only rise: no equation at all", () => {
    const caption = lines(700, [ROW("o", 608, 235), ROW("0 10", 600, 235), ROW("FIGURE 5 0", 595, 76)]);
    expect(eqsOf(caption)).toHaveLength(0);
    const axis = lines(700, [ROW("5 6 7 8 9 10 11 12 13", 600, 273), ROW("\u00b715", 593, 254)]);
    expect(eqsOf(axis)).toHaveLength(0);
  });
});

describe("round 9 (ruling 40): a display whose main row is a picture", () => {
  const at = (text: string, y: number, x: number): { y: number; items: PdfTextItem[] } => ({ y, items: [item(text, { y, x, width: text.length * 4.6 })] });
  const boxesOf = (rows: (top: number) => { y: number; items: PdfTextItem[] }[]) => {
    const top = 780 - 5 * 12 - 36;
    const above = PROSE.concat(PROSE).slice(0, 6).map((t, i) => ({ y: 780 - i * 12, items: [item(t, { y: 780 - i * 12 })] }));
    const shown = rows(top);
    const below = PROSE.concat(PROSE).slice(0, 6).map((t, i) => ({ y: top - 36 - i * 12, items: [item(t, { y: top - 36 - i * 12 })] }));
    const page: PdfPageText = { page: 1, items: [...above, ...shown, ...below].flatMap((r) => r.items) };
    const all = buildOutline([page, { ...page, page: 2 }]).equations ?? [];
    return all.slice(0, all.length / 2).flatMap((e) => (e.box ? [e.box] : []));
  };

  it("the box of a fraction and a bracketed label at the margin reaches the left edge of the prose, where the picture of 'E =' stands", () => {
    const boxes = boxesOf((top) => [at("[3]", top + 4, 400), at("4F", top, 280), at("x0", top - 4, 300)]);
    expect(boxes).toHaveLength(1);
    expect(boxes[0][0]).toBeLessThanOrEqual(101);
  });

  it("a fraction with no label keeps the box of its own rows", () => {
    const boxes = boxesOf((top) => [at("kT", top + 4, 280), at("4F", top, 280), at("x0", top - 4, 300)]);
    expect(boxes.length).toBeGreaterThan(0);
    expect(boxes[0][0]).toBeGreaterThan(200);
  });

  it("a display whose own rows hold the '=' (the text layer has its main row) keeps the box of its rows", () => {
    const boxes = boxesOf((top) => [at("[3]", top + 4, 400), at("E = 4F", top, 280), at("x0", top - 4, 300)]);
    expect(boxes.length).toBeGreaterThan(0);
    expect(boxes[0][0]).toBeGreaterThan(200);
  });
});
