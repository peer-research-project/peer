import { describe, expect, it } from "vitest";
import { buildOutline, type PdfPageText, type PdfTextItem } from "./pdf-outline";

// Round 8 (C-8c, ruling 35): the reference list never shows text that is not a reference, and it is found where the print
// sets its heading small or letter-spaced. Synthetic rows only (a paper about quillwort cells; every name is invented).

function item(str: string, at: Partial<PdfTextItem> = {}): PdfTextItem {
  return { str, height: 10, width: str.length * 4.6, fontName: "body", x: 100, y: 500, ...at };
}
interface Row {
  text: string;
  head?: boolean;
  x?: number;
  gap?: number;
  height?: number;
}
function page(n: number, rows: Row[], top = 780): PdfPageText {
  let y = top;
  return {
    page: n,
    items: rows.map((row, i) => {
      y -= i === 0 ? 0 : (row.gap ?? 14);
      return item(row.text, { y, x: row.x ?? 100, ...(row.head ? { height: 12 } : {}), ...(row.height ? { height: row.height } : {}) });
    }),
  };
}
const P = (text: string, x?: number): Row => ({ text, x });
const H = (text: string): Row => ({ text, head: true, gap: 28 });
const PROSE = [
  "The cells were cycled between the limits that the supplier gave for them",
  "and the capacity that was measured at each rate is shown in the table",
  "where the first column holds the rate and the second holds the capacity",
  "of the film that was made on the same day as the one that was tested.",
];
const prose = (): Row[] => PROSE.map((text) => P(text));
const body = (): Row[] => [H("1 Introduction"), ...prose(), ...prose(), H("2 Results"), ...prose(), ...prose(), H("3 Conclusions"), ...prose()];

const BRACKETED = [
  P("[1] A. Quillwort, B. Sedge, Growth of the quillwort cell wall, J. Invented Bot. 12 (1990)"),
  P("345-360."),
  P("[2] C. Rush, The reed and its cells, Reedbed Press, Marsh City, 1984, p. 55."),
  P("[3] D. Fen, E. Bog, Wall thickness under flooding, Ann. Mire Sci. 7 (2001) 1-9."),
  P("[4] F. Moss, Peat chemistry, Mire Rev. 3 (1975) 22-30."),
];

describe("round 8 (ruling 35): a list holds only references", () => {
  it("a contents page's \"References 14\" is not the references heading", () => {
    const out = buildOutline([page(1, [H("1 Introduction"), ...prose(), H("Contents"), P("The chapters of this book are listed below."), H("References 14"), P("Chapter two begins on page 15 of this book"), H("2 Results"), ...prose(), H("References"), ...BRACKETED])]);
    expect(out.references?.heading).toBe("References");
    expect(out.references?.entries).toHaveLength(4);
    expect(out.references?.entries.join(" ")).not.toMatch(/Chapter two/);
  });

  it("a paper whose only such line is the contents line has no list", () => {
    const out = buildOutline([page(1, [H("1 Introduction"), ...prose(), H("Contents"), P("The chapters of this book are listed below."), H("References 14"), P("Chapter two begins on page 15 of this book"), P("A. Fen, Notes, 2001, p. 4."), H("2 Results"), ...prose()])]);
    expect(out.references).toBeUndefined();
  });

  it("the journal's history box and an address under the last entry are not part of it", () => {
    const out = buildOutline([
      page(1, [...body(), H("References"), ...BRACKETED, P("Received 12 May 2008; accepted 3 June 2008"), P("Department of Marsh Science, Fen University, Marsh City"), P("e-mail: quillwort@fen.example")]),
    ]);
    expect(out.references?.entries).toHaveLength(4);
    expect(out.references?.entries.join(" ")).not.toMatch(/Received|Department|@/);
  });

  it("a page after the last entry that opens with a table is not part of it", () => {
    const out = buildOutline([
      page(1, [...body(), H("References"), ...BRACKETED]),
      page(2, [{ text: "Run No T Time Notes", height: 9.4 }, { text: "1 200 15 solid after 15 h", height: 9.4 }, { text: "2 175 15 contains an impurity", height: 9.4 }]),
    ]);
    expect(out.references?.entries).toHaveLength(4);
    expect(out.references?.entries[3]).toBe("[4] F. Moss, Peat chemistry, Mire Rev. 3 (1975) 22-30.");
  });

  it("an entry whose authors fill the next page's first rows (no year yet, the list's own size) is kept", () => {
    const authors = ["G. Reed, H. Rush, I. Fen, J. Bog, K. Moss, L. Sedge, M. Quillwort,", "N. Reed, O. Rush, P. Fen, Q. Bog, R. Moss, S. Sedge, T. Quillwort,", "U. Reed, V. Rush, W. Fen, X. Bog, Y. Moss, Z. Sedge, A. Mire, B. Marsh,", "C. Reed, D. Rush, E. Fen, F. Bog, G. Moss, H. Sedge, I. Quillwort,", "J. Reed, K. Rush, L. Fen, M. Bog, N. Moss, O. Sedge, P. Quillwort,", "Q. Reed, R. Rush, S. Fen, T. Bog, U. Moss, V. Sedge, W. Quillwort,"];
    const out = buildOutline([
      page(1, [...body(), H("References"), ...BRACKETED, P("[5] A. Marsh, B. Sedge, C. Fen, D. Bog.")]),
      page(2, [...authors.map((text) => P(text)), P("Marsh cells, J. Invented Bot. 15 (1992) 4-18."), P("[6] H. Mire, Peat, Mire Rev. 4 (1976) 2-9.")]),
    ]);
    expect(out.references?.entries).toHaveLength(6);
  });

  it("a footer's wrapped sentence inside the list does not end it", () => {
    const out = buildOutline([
      page(1, [...body(), H("References"), ...BRACKETED.slice(0, 4), P("accepted manuscript version of this article is solely governed by the"), P("[4] F. Moss, Peat chemistry, Mire Rev. 3 (1975) 22-30."), P("[5] G. Reed, Marsh cells, J. Invented Bot. 15 (1992) 4-18.")]),
    ]);
    expect(out.references?.entries).toHaveLength(5);
  });

  it("a page of the list that goes on is kept", () => {
    const out = buildOutline([
      page(1, [...body(), H("References"), ...BRACKETED.slice(0, 4)]),
      page(2, [P("[4] F. Moss, Peat chemistry, Mire Rev. 3 (1975) 22-30."), P("[5] G. Reed, Marsh cells, J. Invented Bot. 15 (1992) 4-18.")]),
    ]);
    expect(out.references?.entries).toHaveLength(5);
  });

  it("the print's end mark after the last entry is dropped", () => {
    const out = buildOutline([page(1, [...body(), H("References"), ...BRACKETED.slice(0, 4), P("[5] G. Reed, Marsh cells, J. Invented Bot. 15 (1992) 4-18. \uFFFD")])]);
    expect(out.references?.entries.at(-1)).toBe("[5] G. Reed, Marsh cells, J. Invented Bot. 15 (1992) 4-18.");
  });

  it("a book's next chapter label ends the list", () => {
    const out = buildOutline([
      page(1, [...body(), H("References"), ...BRACKETED, P("C H A P T E R 2"), P("1. G. Reed, Marsh cells, J. Invented Bot. 15 (1992) 4-18.")]),
    ]);
    expect(out.references?.entries).toHaveLength(4);
    expect(out.references?.entries.join(" ")).not.toMatch(/C H A P T E R/);
  });
});
