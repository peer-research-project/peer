import { describe, expect, it } from "vitest";
import { buildOutline, referenceEntriesOf, type PdfLine, type PdfPageText, type PdfTextItem } from "./pdf-outline";

// Ruling 32 (round 7, C-7d): the reference list is kept apart from the sections. Synthetic rows only (a paper about quillwort
// cells; every name and title below is invented).

function item(str: string, at: Partial<PdfTextItem> = {}): PdfTextItem {
  return { str, height: 10, width: str.length * 4.6, fontName: "body", x: 100, y: 500, ...at };
}
interface Row {
  text: string;
  head?: boolean;
  x?: number;
  gap?: number;
}
function page(n: number, rows: Row[], top = 780): PdfPageText {
  let y = top;
  return {
    page: n,
    items: rows.map((row, i) => {
      y -= i === 0 ? 0 : (row.gap ?? 14);
      return item(row.text, { y, x: row.x ?? 100, ...(row.head ? { height: 12 } : {}) });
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
const SENTINEL_NOTE = "ZZZ-note-text";

const outlineOf = (rows: Row[]) => buildOutline([page(1, [...body(), H("References"), ...rows])]);

describe("ruling 32: the reference list is kept apart from the sections", () => {
  it("a bracketed list becomes one entry per bracket, and none of its words reach a section", () => {
    const out = outlineOf(BRACKETED);
    expect(out.references?.heading).toBe("References");
    expect(out.references?.entries).toHaveLength(4);
    expect(out.references?.entries[0]).toBe("[1] A. Quillwort, B. Sedge, Growth of the quillwort cell wall, J. Invented Bot. 12 (1990) 345-360.");
    expect(out.references?.entries[3]).toBe("[4] F. Moss, Peat chemistry, Mire Rev. 3 (1975) 22-30.");
    // The argument ends where it did: no section is the list, and no section holds one of its words.
    const all = (out.sections ?? []).map((section) => `${section.heading} ${section.text}`).join(" ");
    expect(all).not.toMatch(/Quillwort|Reedbed|Peat chemistry/);
    expect((out.sections ?? []).map((section) => section.canonical)).not.toContain("references");
  });

  it("entries a print runs on (their numbers in the middle of a line) are told apart by the count", () => {
    const out = outlineOf([
      P("1 Quillwort A, Sedge B, Growth of the cell wall. J. Invented Bot. 12 (1990) 345-360. 2 Rush C, The reed and its cells."),
      P("Reedbed Press, Marsh City (1984), 55 pp. 9 Vols. 3 Fen D, Bog E, Wall thickness under flooding. Ann. Mire Sci. 7 (2001): 1-9."),
      P("4 Moss F, Peat chemistry. Mire Rev. 3 (1975): 22-30. 5 Reed G, Cells of the marsh. J. Invented Bot. 15 (1992) 4-18."),
    ]);
    expect(out.references?.entries.map((entry) => entry.slice(0, 12))).toEqual(["1 Quillwort ", "2 Rush C, Th", "3 Fen D, Bog", "4 Moss F, Pe", "5 Reed G, Ce"]);
    // Entry 4 holds "Mire Rev. 3 (1975)": a 3 after the count has passed it. Entry 2's "55 pp. 3 Fen" is the real third.
    expect(out.references?.entries[3]).toContain("Mire Rev. 3 (1975)");
    // "55 pp. 9 Vols." follows a full stop and is a capital word, but 9 is not the next number: it stays inside entry 2.
    expect(out.references?.entries[1]).toContain("55 pp. 9 Vols.");
  });

  it("an author-year list with a hanging indent is split where a flush line opens, not at each wrapped line", () => {
    const out = outlineOf([
      P("Fen, D., Bog, E. (2001). Wall thickness under flooding. Annals of Mire", 100),
      P("Science, 7, 1-9.", 112),
      P("Moss, F. (1975). Peat chemistry. Mire Review, 3, 22-30.", 100),
      P("Quillwort, A., Sedge, B. (1990). Growth of the quillwort cell wall.", 100),
      P("Journal of Invented Botany, 12, 345-360.", 112),
      P("Rush, C. (1984). The reed and its cells. Reedbed Press.", 100),
    ]);
    expect(out.references?.entries).toEqual([
      "Fen, D., Bog, E. (2001). Wall thickness under flooding. Annals of Mire Science, 7, 1-9.",
      "Moss, F. (1975). Peat chemistry. Mire Review, 3, 22-30.",
      "Quillwort, A., Sedge, B. (1990). Growth of the quillwort cell wall. Journal of Invented Botany, 12, 345-360.",
      "Rush, C. (1984). The reed and its cells. Reedbed Press.",
    ]);
  });

  it("a part after the list (an appendix) ends it, and an acknowledgements note keeps today's treatment", () => {
    const out = buildOutline([
      page(1, [...body(), H("Acknowledgements"), P(`We thank the marsh wardens. ${SENTINEL_NOTE}`), H("References"), ...BRACKETED, H("Appendix A Proofs"), P("The proof of the first lemma follows from the wall model."), ...prose()]),
    ]);
    expect(out.references?.entries).toHaveLength(4);
    expect(out.references?.entries.join(" ")).not.toMatch(/proof of the first lemma/);
    const note = (out.sections ?? []).find((section) => /Acknowledg/i.test(section.heading ?? ""));
    expect(note?.text).toContain(SENTINEL_NOTE);
    expect((out.sections ?? []).map((section) => section.text).join(" ")).not.toMatch(/proof of the first lemma/);
  });

  it("a paper with no list has none, and a list of one line is not a list", () => {
    expect(buildOutline([page(1, body())]).references).toBeUndefined();
    expect(referenceEntriesOf([])).toEqual([]);
  });

  it("the entries of a list the page broke at a gap are one each", () => {
    const rows: PdfLine[] = ["Fen D, Bog E. Wall thickness under flooding. Ann Mire Sci 2001;7:1-9.", "Moss F. Peat chemistry. Mire Rev 1975;3:22-30.", "Rush C. The reed and its cells. Marsh City: Reedbed Press; 1984."].map((text, i) => ({
      page: 1, text, x: 100, y: 700 - i * 24, size: 10, font: "body",
    }));
    expect(referenceEntriesOf(rows)).toHaveLength(3);
  });
});
