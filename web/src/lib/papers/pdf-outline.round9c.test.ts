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
