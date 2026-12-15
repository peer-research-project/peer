import { describe, expect, it } from "vitest";
import { referenceEntriesOf, type PdfLine } from "./pdf-outline";

// Round 8 (C-8c, ruling 35): merged entries are split. Rows are synthetic (a paper about quillwort cells; every name is invented).

function rowsOf(texts: string[], at: { x?: (i: number) => number; size?: number } = {}): PdfLine[] {
  return texts.map((text, i) => ({ page: 1, text, x: at.x ? at.x(i) : 100, y: 700 - i * 12, size: at.size ?? 10, font: "body" }));
}
const entry = (n: number): string => `[${n}] A. Quillwort, B. Sedge, Growth of the cell wall ${n}, J. Invented Bot. 12 (1990) ${n}-${n + 9}.`;
const run = (upto: number): string[] => Array.from({ length: upto }, (_, i) => entry(i + 1));

describe("round 8: a number the text layer misread still opens its entry, as the next number of the count", () => {
  it("a bracket's closing mark read as a 1", () => {
    const rows = rowsOf([...run(13), "[141 R. Hoppe, Z. Invented Chem. 433 (1977) 181.", entry(15), entry(16)]);
    const out = referenceEntriesOf(rows);
    expect(out).toHaveLength(16);
    expect(out[13]).toContain("Hoppe");
  });

  it("a degree sign for the 0 of 10, a lowercase l and b for the 1 and 6 of 16, a spaced I I for 11", () => {
    const rows = rowsOf([...run(9), "1\u00B0 F. R. Duke, J. Invented Chem. 62, 417 (1958).", "I I Eichkorn, G., Schlitter, F., Z. Phys. Chem., 62 (1968): 1-8.", ...Array.from({ length: 4 }, (_, i) => entry(12 + i)), "lb J. Goret, Bull. Soc. Invented. 1074 (1964).", entry(17)]);
    const out = referenceEntriesOf(rows);
    expect(out).toHaveLength(17);
    expect(out[9]).toContain("Duke");
    expect(out[10]).toContain("Eichkorn");
    expect(out[15]).toContain("Goret");
  });

  it("a misread that spells a number other than the next one is not a marker", () => {
    const rows = rowsOf([...run(5), "lb J. Goret, Bull. Soc. Invented. 1074 (1964).", entry(6)]);
    const out = referenceEntriesOf(rows);
    expect(out).toHaveLength(6);
    expect(out[4]).toContain("Goret");
  });
});

describe("round 8: initials are not misread numbers", () => {
  it("a line that opens with an initial the count could take for an S is the entry's own", () => {
    const rows = rowsOf([...run(4), "[5] X. Liu, G.-L. Xu, V.", "S. C. Kolluru, C. Zhao, Q. Li, X. Zhou, Y. Liu, Adv. Invented Mater. 2021, 12, 3.", entry(6)]);
    const out = referenceEntriesOf(rows);
    expect(out).toHaveLength(6);
    expect(out[4]).toContain("S. C. Kolluru");
  });

  it("a bracketed S is the 8 of the count", () => {
    const rows = rowsOf([...run(7), "[S] T. Ohzuku, A. Ueda, J. Invented Soc. 140 (1993) 1862.", entry(9)]);
    const out = referenceEntriesOf(rows);
    expect(out).toHaveLength(9);
    expect(out[7]).toContain("Ohzuku");
  });
});

describe("round 8: markers the old pattern refused", () => {
  const plain = (n: number, tail = "A. Quillwort, B. Sedge, Growth of the cell wall, J. Invented Bot. 12 (1990) 345-360."): string => `${n}. ${tail}`;

  it("after a name's particle, a lone small letter, a lettered part or an address", () => {
    const rows = rowsOf([plain(1), plain(2), plain(3, "d. Barton, J. Fen, Proc. Roy. Invented Soc. 268, 485 (1962)."), plain(4), plain(5, "de Leon, A.; Rodier, B. Janus nanosheets. ACS Invented 2010, 4, 1."), "6 (a) Kumar, T. P.; Balakrishnan, P. G. Safety mechanisms. J. Invented Sources 2006, 155, 401.", "7http://www.reedbed.example/ Accessed on 27/02/2015, Reedbed Press, Marsh City.", plain(8)]);
    const out = referenceEntriesOf(rows);
    expect(out).toHaveLength(8);
    expect(out[2]).toContain("Barton");
    expect(out[4]).toContain("Leon");
    expect(out[5]).toContain("Kumar");
    expect(out[6]).toContain("reedbed");
  });

  it("a number that a hyphenated line end ran into is still the next number at the start of its line", () => {
    const rows = rowsOf([plain(1), plain(2, "A. Quillwort, Zero-strain insertion mechanism of the cell wall for advanced lithium-ion batteries (shuttle-"), "3. Scharner S, Weppner W (1999) Evidence of two-phase formation. J Invented Soc 146:857", plain(4)]);
    const out = referenceEntriesOf(rows);
    expect(out).toHaveLength(4);
    expect(out[2]).toMatch(/^3\. Scharner/);
  });
});

describe("round 8: line numbers in the list, and entries the print did not number", () => {
  it("a manuscript's line numbers inside the list are taken off, and the entries split at their own numbers", () => {
    const rows = rowsOf([
      "482 (1) Quillwort, A.; Sedge, B. Growth of the cell wall. J. Invented Bot.",
      "483 1990, 12, 345-360.",
      "484 (2) Rush, C. The reed and its cells. Reedbed Press: Marsh City,",
      "485 1984.",
      "486 (3) Fen, D.; Bog, E. Wall thickness under flooding. Ann. Mire Sci.",
      "487 2001, 7, 1-9.",
      "488 (4) Moss, F. Peat chemistry. Mire Rev. 1975, 3, 22-30.",
    ]);
    const out = referenceEntriesOf(rows);
    expect(out).toHaveLength(4);
    expect(out[0]).toBe("(1) Quillwort, A.; Sedge, B. Growth of the cell wall. J. Invented Bot. 1990, 12, 345-360.");
    expect(out.join(" ")).not.toMatch(/48\d /);
  });

  it("numbers that start at 1 and go with the entries are the list's own", () => {
    const rows = rowsOf(["1 Quillwort A, Sedge B. Growth of the cell wall. J Invented Bot 1990;12:345-60.", "2 Rush C. The reed and its cells. Reedbed Press; 1984.", "3 Fen D, Bog E. Wall thickness. Ann Mire Sci 2001;7:1-9.", "4 Moss F. Peat chemistry. Mire Rev 1975;3:22-30.", "5 Reed G. Marsh cells. J Invented Bot 1992;15:4-18.", "6 Sedge H. Mire notes. Mire Rev 1976;4:2-9."]);
    const out = referenceEntriesOf(rows);
    expect(out).toHaveLength(6);
    expect(out[0]).toMatch(/^1 Quillwort/);
  });

  it("a numbered list that goes on, unnumbered, in author-year entries is split where those entries open", () => {
    const numbered = [entry(1), entry(2), entry(3), entry(4)];
    const tail = [
      "5. Radovici O, Vass C, Solacolu I (1974) Some aspects of copper electrodeposition from",
      "pyrophosphate electrolytes. Electrodeposition Surf Treat 2(4):263-273. https://doi.org/10.1016/0300-9416(74)90002-9",
      "Survila A, Kanapeckait S, Staisiunas L (2017) Electrochemical processes in weakly acid",
      "solutions containing copper glycine complexes. Electrochim Acta 259:1045-1052. https://doi.org/10.1016/j.electacta.2017.10.188",
      "Aravinda CL, Mayanna SM, Muralidharan VS (2000) Electrochemical behaviour of alkaline",
      "copper complexes. Proc Indian Acad Sci 112(5):543-550. https://doi.org/10.1007/bf02709287",
      "Zheng JW, Li D, Ying Y et al (2012) Copper ultrasonic electrodeposition on zinc alloy in",
      "alkaline bath containing hydroxyethylidene diphosphonic acid. Surf Coat Technol 206:1-9.",
    ];
    const rows = rowsOf([...numbered, ...tail], { x: (i) => (i < 4 ? 100 : [100, 112, 106, 112, 106, 112, 106, 112][i - 4]) });
    const out = referenceEntriesOf(rows);
    expect(out).toHaveLength(8);
    expect(out[4]).toMatch(/^5\. Radovici/);
    expect(out[5]).toMatch(/^Survila/);
    expect(out[7]).toMatch(/^Zheng/);
  });

  it("an entry that is long in itself (a program's citation with forty authors) is not cut into several", () => {
    const authors = Array.from({ length: 12 }, (_, i) => `Fen, ${String.fromCharCode(65 + i)}. ${String.fromCharCode(65 + i)}.; Bog, ${String.fromCharCode(65 + i)}.;`);
    const rows = rowsOf([entry(1), entry(2), entry(3), "[4] " + authors.slice(0, 4).join(" "), authors.slice(4, 8).join(" "), authors.slice(8).join(" ") + " Invented Program 16, Revision C.01, Marsh Inc., 2016."]);
    const out = referenceEntriesOf(rows);
    expect(out).toHaveLength(4);
  });
  it("a long last entry whose lines merely look like names (a journal's words and a year) stays whole when nothing hangs", () => {
    const body = ["5. Radovici O, Vass C, Solacolu I (1974) Some aspects of copper electrodeposition from pyrophosphate electrolytes in the cell.", "Power Sources 1999, 81-82, 300. Electrodeposition and surface treatment of the film that was made on the same day.", "carries on with the words of the entry in lower case for a while longer yet.", "Power Sources 2001, 97, 308. A second long line that goes on with the words of the same entry for a while longer yet.", "carries on with the words of the entry in lower case for a while longer yet.", "Power Sources 2010, 12, 1. A third long line that goes on with the words of the same entry for a while longer yet."];
    const out = referenceEntriesOf(rowsOf([entry(1), entry(2), entry(3), entry(4), ...body]));
    expect(out).toHaveLength(5);
  });

  it("entries that open at different left edges are not an unnumbered run", () => {
    const body = ["5. Radovici O, Vass C, Solacolu I (1974) Some aspects of copper electrodeposition from pyrophosphate electrolytes in the cell.", "Survila A, Kanapeckait S, Staisiunas L (2017) Electrochemical processes in weakly acid solutions of the film that was made.", "solutions containing copper glycine complexes. Electrochim Acta 259:1045-1052. a line that goes on for a while longer yet.", "Aravinda CL, Mayanna SM, Muralidharan VS (2000) Electrochemical behaviour of alkaline copper complexes of the cell wall.", "copper complexes. Proc Indian Acad Sci 112(5):543-550. a line that goes on for a while longer yet and longer still.", "x"];
    const rows = rowsOf([entry(1), entry(2), entry(3), entry(4), ...body], { x: (i) => [100, 100, 100, 100, 100, 106, 112, 130, 112, 112][i] ?? 100 });
    expect(referenceEntriesOf(rows)).toHaveLength(5);
  });
  it("a stray row that reads like a name, at another left edge, does not stop the run from being split", () => {
    const tail = [
      "5. Radovici O, Vass C, Solacolu I (1974) Some aspects of copper electrodeposition from",
      "pyrophosphate electrolytes. Electrodeposition Surf Treat 2(4):263-273.",
      "Survila A, Kanapeckait S, Staisiunas L (2017) Electrochemical processes in weakly acid",
      "solutions containing copper glycine complexes. Electrochim Acta 259:1045-1052.",
      "Power Sources 1999, 81-82, 300. A line that goes on in another place with the same words as one more line.",
      "Aravinda CL, Mayanna SM, Muralidharan VS (2000) Electrochemical behaviour of alkaline",
      "copper complexes. Proc Indian Acad Sci 112(5):543-550.",
      "Zheng JW, Li D, Ying Y et al (2012) Copper ultrasonic electrodeposition on zinc alloy in",
      "alkaline bath containing hydroxyethylidene diphosphonic acid. Surf Coat Technol 206:1-9.",
    ];
    const edges = [100, 112, 106, 112, 118, 106, 112, 106, 112];
    const rows = rowsOf([entry(1), entry(2), entry(3), entry(4), ...tail], { x: (i) => (i < 4 ? 100 : edges[i - 4]) });
    const out = referenceEntriesOf(rows);
    expect(out.map((e) => e.slice(0, 8))).toEqual(["[1] A. Q", "[2] A. Q", "[3] A. Q", "[4] A. Q", "5. Radov", "Survila ", "Aravinda", "Zheng JW"]);
  });
});
