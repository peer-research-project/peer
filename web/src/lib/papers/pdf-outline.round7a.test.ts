import { describe, expect, it } from "vitest";
import { buildOutline, type PdfPageText, type PdfTextItem } from "./pdf-outline";

// Round 7 (C-7a, ruling 29): synthetic rows only (a study of quillwort cells; no sentence of any real paper).

function item(str: string, at: Partial<PdfTextItem> = {}): PdfTextItem {
  return { str, height: 10, width: str.length * 4.6, fontName: "body", x: 100, y: 500, ...at };
}
interface Row {
  text: string;
  gap?: number;
  at?: Partial<PdfTextItem>;
}
function page(n: number, rows: Row[], top = 780): PdfPageText {
  let y = top;
  return {
    page: n,
    items: rows.map((row, i) => {
      y -= i === 0 ? 0 : (row.gap ?? 14);
      return item(row.text, { y, ...row.at });
    }),
  };
}
const P = (text: string, at: Partial<PdfTextItem> = {}): Row => ({ text, at });
const BIG = (text: string): Row => ({ text, gap: 30, at: { height: 14, fontName: "display" } });
const PROSE = [
  "The cells were cycled between the limits that the supplier gave for them",
  "and the capacity that was measured at each rate is shown in the table",
  "where the first column holds the rate and the second holds the capacity",
  "of the film that was made on the same day as the one that was tested.",
];
const prose = (at: Partial<PdfTextItem> = {}): Row[] => PROSE.map((t) => P(t, at));
const heads = (pages: PdfPageText[]): string[] => (buildOutline(pages).sections ?? []).map((s) => s.heading ?? "");

describe("item 1 (A5 D4): the line numbers of a manuscript's gutter", () => {
  const numbered = (from: number, texts: string[], at: Partial<PdfTextItem> = {}): Row[] => texts.map((t, i) => P(`${from + i} ${t}`, at));
  const doc = (): PdfPageText[] => [
    page(1, [BIG("1. Introduction"), ...prose(), ...prose()]),
    page(2, [
      ...numbered(112, [...PROSE, ...PROSE]),
      // A sub-heading in a face of its own, with its line number among the others.
      { text: "120 Effect of current on the quillwort film", gap: 22, at: { fontName: "display" } },
      ...numbered(121, [...PROSE, "In an inert box the cells were assembled with the film that was dried"]),
      BIG("2. Methods"), ...prose(),
    ]),
  ];

  it("does not take the first words of a numbered line for a section", () => {
    const h = heads(doc());
    expect(h.filter((x) => /^1[12]\d /.test(x) && !x.includes("Effect"))).toEqual([]);
    expect(h).toContain("1. Introduction");
    expect(h).toContain("2. Methods");
  });

  it("reads a sub-heading among the numbers as its words, without the line's number", () => {
    const h = heads(doc());
    expect(h).toContain("Effect of current on the quillwort film");
    expect(h.some((x) => x.startsWith("120 "))).toBe(false);
  });

  it("keeps a numbered heading when only a few lines in a row are numbered", () => {
    const few = [page(1, [BIG("1. Introduction"), ...prose(), P("2 Methods and materials of the study"), ...prose(), P("3 Results of the cycling"), ...prose()])];
    expect(heads(few)).toEqual(expect.arrayContaining(["1. Introduction"]));
    const got = heads(few);
    expect(got).toContain("2 Methods and materials of the study");
    expect(got).toContain("3 Results of the cycling");
  });
});

describe("item 2 (A5 D4): a numbered list item set in a face of its own", () => {
  const ital: Partial<PdfTextItem> = { fontName: "italic" };
  const list = (): Row[] => [
    { text: "1. The film of the cell is made with a precise control of", gap: 24, at: { ...ital, x: 90 } },
    { text: "the thickness and the amount of the pores, which is not", at: { ...ital, x: 106 } },
    { text: "found by any other route used for these films.", at: { ...ital, x: 106 } },
    { text: "2. Many of the routes that exist now are suited for the", gap: 24, at: { ...ital, x: 90 } },
    { text: "making of fine films. The reason for this will be shown", at: { ...ital, x: 106 } },
    { text: "later, when each of the routes is described one by one.", at: { ...ital, x: 106 } },
  ];

  it("does not take the first line of an italic list item for a heading", () => {
    const got = heads([page(1, [BIG("1. Introduction"), ...prose(), ...list(), ...prose(), BIG("2. Methods"), ...prose()])]);
    expect(got.filter((x) => /^[12]\. (The film|Many of)/.test(x))).toEqual([]);
    expect(got).toEqual(expect.arrayContaining(["1. Introduction", "2. Methods"]));
  });

  it("does not take the first line of a list item in the body's own face when the paper's headings are set apart", () => {
    const plain: Row[] = [
      { text: "2. The film of the cell is made with a precise control of", gap: 24 },
      P("the thickness and the amount of the pores, which is not"),
      P("found by any other route used for these films."),
      { text: "3. Many of the routes that exist now are suited for the", gap: 24 },
      P("making of fine films. The reason for this will be shown"),
      P("later, when each of the routes is described one by one."),
    ];
    const got = heads([page(1, [BIG("1. Introduction"), ...prose(), ...plain, ...prose(), BIG("4. Methods"), ...prose()])]);
    expect(got.filter((x) => /^[23]\. (The film|Many of)/.test(x))).toEqual([]);
    expect(got).toEqual(expect.arrayContaining(["1. Introduction", "4. Methods"]));
  });

  it("still takes a numbered heading set in a face of its own with a short second line", () => {
    const got = heads([
      page(1, [BIG("1. Introduction"), ...prose(), { text: "2.1 Short heading set in its own face", gap: 24, at: { ...ital } }, ...prose()]),
    ]);
    expect(got).toContain("2.1 Short heading set in its own face");
  });
});

describe("item 3 (A5 D4): a patent's claims", () => {
  const claims = (): Row[] => [
    { text: "1. A film of quillwort cells for a cell comprising a layer of a", gap: 30, at: { fontName: "display" } },
    { text: "3. The film of claim 1, wherein the layer is thin", gap: 24, at: { fontName: "display" } },
    { text: "4. The film of claim 3, wherein the layer is dried", gap: 24, at: { fontName: "display" } },
    { text: "5. The cell of claims 1 to 4, wherein the film is wet", gap: 24, at: { fontName: "display" } },
  ];

  it("does not take a claim that cites another claim for a heading", () => {
    const got = heads([page(1, [BIG("1. Introduction"), ...prose(), ...claims(), ...prose()])]);
    expect(got.filter((x) => /claims? \d/.test(x))).toEqual([]);
  });

  it("still takes a heading that is set in the same face and does not cite a claim", () => {
    const got = heads([page(1, [BIG("1. Introduction"), ...prose(), { text: "3. Claims and limits of the study", gap: 30, at: { fontName: "display" } }, ...prose()])]);
    expect(got).toContain("3. Claims and limits of the study");
  });
});
