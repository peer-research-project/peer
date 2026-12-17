import { describe, expect, it } from "vitest";
import { joinProse, type PdfLine } from "./pdf-outline";

// Round 9 (C-9b, ruling 39): the paragraph join (round 8) must not glue table cells, a table's header, an equation row, a heading or a column's
// fragment into prose. Synthetic rows only (a study of quillwort cells; no sentence of any real paper).

function line(text: string, y: number, x: number, at: Partial<PdfLine> = {}): PdfLine {
  return { page: 1, text, x, y, size: 12, font: "body", reach: 440, ...at };
}
/** Ten full lines of one paragraph, 14 pt apart, at the left edge. */
const body = (): PdfLine[] =>
  Array.from({ length: 10 }, (_, i) => line(`the quillwort cells of the first kind were counted at hour ${i + 1} of the long study`, 700 - i * 14, 72));
const FLOOR = 700 - 9 * 14;

describe("joinProse: a name or a short label is not glued to the lines around it (ruling 39)", () => {
  it("keeps a name set in capitals apart from the line under it", () => {
    const p = joinProse([...body(), line("QUILLWORT NOTES", FLOOR - 14, 72, { reach: 120 }), line("the notes are free of charge at the address below", FLOOR - 28, 72)]);
    const paragraphs = p.split("\n\n");
    expect(paragraphs).toHaveLength(3);
    expect(paragraphs[1]).toBe("QUILLWORT NOTES");
  });

  it("keeps a short label, with more than a line's gap under it, apart from the sentence that a capital opens", () => {
    const p = joinProse([
      ...body(),
      line("Notes on the cells", FLOOR - 14, 72, { reach: 120 }),
      line("The notes are free of charge at the address below", FLOOR - 14 - 19.6, 72),
    ]);
    expect(p.split("\n\n").pop()).toBe("The notes are free of charge at the address below");
  });

  it("does not cut a word broken at a short line's end from the capital that follows", () => {
    const p = joinProse([...body(), line("Notes on the gener-", FLOOR - 14, 72, { reach: 120 }), line("Ally larger cells were found in the open stream", FLOOR - 14 - 19.6, 72)]);
    expect(p.split("\n\n")).toHaveLength(1);
  });

  it("still joins a short line under an ordinary gap, and a lower-case line under a wider one", () => {
    const tight = joinProse([...body(), line("Notes on the cells", FLOOR - 14, 72, { reach: 120 }), line("The notes are free of charge at the address below", FLOOR - 28, 72)]);
    expect(tight.split("\n\n").some((q) => q.includes("Notes on the cells The notes"))).toBe(true);
    const lower = joinProse([...body(), line("notes on the cells", FLOOR - 14, 72, { reach: 120 }), line("and the rest of the sentence goes on here", FLOOR - 14 - 19.6, 72)]);
    expect(lower.split("\n\n").some((q) => q.includes("notes on the cells and the rest"))).toBe(true);
  });
});

describe("joinProse: a short equation row with a tall run is not glued to the prose under it (ruling 39)", () => {
  it("keeps a short row whose tallest run stands out apart from the line under it, and joins an ordinary short line", () => {
    const rows = (tall: number): PdfLine[] => [
      ...body(),
      line("M plus e minus equals M (pure)", FLOOR - 14, 72, { size: tall, titleSize: 12, reach: 120 }),
      line("the potential of the metal is taken for the origin, and on the other part", FLOOR - 28, 72),
    ];
    expect(joinProse(rows(15.7)).split("\n\n").pop()).toBe("the potential of the metal is taken for the origin, and on the other part");
    expect(joinProse(rows(12)).split("\n\n")).toHaveLength(1);
  });
});

describe("joinProse: a capitals-only row is a name only when it is one", () => {
  it("joins a continuation made of one abbreviation, or of figures and symbols, set in capitals", () => {
    const p = joinProse([...body(), line("under a microscope (SEM) (JSM-7800F).", FLOOR - 14, 72, { reach: 200 }), line("(E) TSC 12%, (F) TSC 15%.", FLOOR - 28, 72, { reach: 160 })]);
    expect(p.split("\n\n")).toHaveLength(1);
  });
});

describe("joinProse: a table row or an equation row is not glued to what follows or precedes it (ruling 39)", () => {
  it("does not carry a line on from a row whose last run stands far off (a cell, an equation's number)", () => {
    const rows = [
      line("the quillwort cells of the first kind were counted at hour one", 700, 72),
      line("c over a ideal with a cell count of three", 686, 72, { reach: 300, tail: { text: "None", gap: 150 } }),
      line("and so the cell distortions were small", 672, 72, { reach: 250 }),
    ];
    const paragraphs = joinProse(rows).split("\n\n");
    expect(paragraphs.length).toBeGreaterThan(1);
    expect(paragraphs.find((q) => q.includes("cell count of three"))).not.toContain("and so the cell");
  });

  it("keeps a row set in another size apart from the prose around it, and joins a line set a little off", () => {
    const small = joinProse([
      line("the quillwort cells of the first kind were counted at hour one", 700, 72),
      line("M plus e minus equals M (pure)", 686, 72, { size: 15, reach: 120 }),
      line("the cells went on to be counted at hour two of the long study", 672, 72),
    ]);
    expect(small.split("\n\n")).toHaveLength(3);
    const noise = joinProse([
      line("the quillwort cells of the first kind were counted at hour one", 700, 72),
      line("the cells went on to be counted at hour two of the long study", 686, 72, { size: 12.6 }),
    ]);
    expect(noise.split("\n\n")).toHaveLength(1);
  });
});

describe("joinProse: a row that has a table's gap in it is not glued to the row above (ruling 39)", () => {
  it("keeps a row whose last run stands far off apart from a short row above it", () => {
    const rows = [
      line("the quillwort cells of the first kind were counted at hour one", 700, 72),
      line("the cell count was about", 686, 190, { reach: 63 }),
      line("Undistorted cell widths and counts", 682, 72, { reach: 433, tail: { text: "three", gap: 139 } }),
    ];
    expect(joinProse(rows)).not.toContain("about Undistorted");
  });
});

describe("joinProse: the document's body size, when the caller knows it, sets what is small print (ruling 39)", () => {
  it("does not take a section made mostly of one table for body text", () => {
    const page = (): PdfLine[] => [
      ...Array.from({ length: 3 }, (_, i) => line(`the first kind of cell was counted at hour ${i + 1} in the long study`, 720 - i * 10, 26, { size: 8, reach: 250 })),
      ...Array.from({ length: 12 }, (_, i) => line(`cell ${i} of the first kind counted at hour ${i + 1} in the long study`, 650 - i * 7, 38, { size: 6.4, reach: 100 })),
    ];
    // Round 10 (ruling 44): the table's rows are short (a cell's width), not a column's measure: full lines of small print are prose, short rows of it are not.
    const own = joinProse(page()).split("\n\n").length;
    const known = joinProse(page(), { bodySize: 8 }).split("\n\n").length;
    expect(known).toBeGreaterThan(own);
  });
});

describe("joinProse: a bare fragment of notation stays in the sentence it was set in (ruling 39)", () => {
  it("does not cut a charge row, set small and far apart, out of the paragraph", () => {
    const p = joinProse([
      ...body(),
      line("+ +", FLOOR - 14, 72, { size: 7, reach: 120, tail: { text: "+", gap: 100 } }),
      line("the cells were counted again at hour eleven of the long study", FLOOR - 28, 72),
    ]);
    expect(p.split("\n\n")).toHaveLength(1);
  });
});

describe("joinProse: narrowings after the four-paper check (ruling 39)", () => {
  it("keeps a stray index at a line's end (tail gap, one short lower-case word) inside the sentence", () => {
    const p = joinProse([...body(), line("the surface concentration of Meads at the", FLOOR - 14, 72, { tail: { text: "ads", gap: 40 } }), line("equilibrium potential of the phase is small and the formation", FLOOR - 28, 72)]);
    expect(p.split("\n\n")).toHaveLength(1);
  });
  it("keeps a smaller lead-in line joined to the lower-case prose under it", () => {
    const p = joinProse([
      line("NICKEL OXIDE (NiO) is commonly used as the cathode material", 700, 72, { size: 8, titleSize: 8 }),
      line("for molten carbonate fuel cells (MCFCs). In general, the process", 686, 72, { size: 12, titleSize: 12 }),
      ...body().map((l) => ({ ...l, y: l.y - 30 })),
    ]);
    expect(p.split("\n\n")[0]).toContain("material for molten");
  });
});

describe("joinProse: a cut word is one prose word whatever gap the rows have (ruling 39)", () => {
  it("heals a hyphen cut across a row with a wide gap in it (a justified line, an inline formula)", () => {
    const rows = [
      ...body(),
      line("is defined by an equilibrium constant and a very long inde-", FLOOR - 14, 72),
      line("pendent quantity measured in the same way as before", FLOOR - 28, 72, { tail: { text: "kC", gap: 60 } }),
    ];
    expect(joinProse(rows).split("\n\n")).toHaveLength(1);
  });
  it("still cuts a table row with the same gap when no word was cut", () => {
    const rows = [
      ...body(),
      line("a row of the table with its cells far apart here", FLOOR - 14, 72, { tail: { text: "42", gap: 150 } }),
      line("another row of the table with cells far apart too", FLOOR - 28, 72),
    ];
    expect(joinProse(rows).split("\n\n").length).toBeGreaterThan(1);
  });
});

describe("joinProse: the second line of a table cell goes on from its row (ruling 39)", () => {
  const rows = (second: Partial<PdfLine>, text = "of N atoms and the plain faces"): PdfLine[] => [
    ...body(),
    line("xi boundary extension of a cluster", FLOOR - 14, 42, { reach: 200, tail: { text: "boundary extension of a cluster", gap: 40 } }),
    line(text, FLOOR - 26, 117, { reach: 200, ...second }),
  ];
  it("joins a lower-case line standing a table gap right of a row that has a cell gap in it", () => {
    expect(joinProse(rows({}), { bodySize: 12 })).toContain("cluster of N atoms");
  });
  it("keeps a capital-opening line, or one with a cell gap of its own, as its own row", () => {
    expect(joinProse(rows({}, "Next symbol in the table of terms"), { bodySize: 12 })).not.toContain("cluster Next");
    expect(joinProse(rows({ tail: { text: "cm", gap: 60 } }), { bodySize: 12 })).not.toContain("cluster of N atoms");
  });
});

describe("joinProse: smaller print at an origin of its own is not one paragraph of cells (ruling 39)", () => {
  const page = (): PdfLine[] => [
    ...Array.from({ length: 12 }, (_, i) => line(`the quillwort cells of the first kind were counted at hour ${i + 1} of it`, 700 - i * 10, 26, { size: 8, reach: 250 })),
    line("Ex-situ and in-situ (in-situ Pristine, post- Pristine: Atomic baseline", 570, 38, { size: 6.4, reach: 225 }),
    line("with nano-cell setup cycling, real-time Post-cycling: Structural", 561, 38, { size: 6.4, reach: 220 }),
  ];
  it("still heals a larger-print quote at an origin of its own, a word cut at its line's end included", () => {
    const quote = [
      ...Array.from({ length: 12 }, (_, i) => line(`the quillwort cells of the first kind were counted at hour ${i + 1} of it`, 700 - i * 10, 26, { size: 8, reach: 250 })),
      line("samples of quillwort cells having differ-", 560, 40, { size: 10.5, reach: 210 }),
      line("ent sizes and shapes can look different,", 548, 40, { size: 10.5, reach: 210 }),
    ];
    expect(joinProse(quote)).toContain("different sizes and shapes");
  });
  it("still heals a word cut at the end of a small-print line (a reference list, a Methods paragraph), whatever the body size", () => {
    const small = [
      ...Array.from({ length: 12 }, (_, i) => line(`the quillwort cells of the first kind were counted at hour ${i + 1} of it`, 700 - i * 10, 26, { size: 8, reach: 250 })),
      line("samples of quillwort cells having differ-", 560, 40, { size: 6.4, reach: 210 }),
      line("ent sizes and shapes can look different,", 551, 40, { size: 6.4, reach: 210 }),
    ];
    expect(joinProse(small, { bodySize: 8 })).toContain("different sizes and shapes");
  });
  it("does not take the cell's second row for a continuation of the first", () => {
    const paragraphs = joinProse(page()).split("\n\n");
    expect(paragraphs.some((q) => q.includes("Atomic baseline with nano-cell"))).toBe(false);
  });
});

describe("joinProse: a word cut at a row that has a gutter in it is not joined to the next column's words (ruling 39)", () => {
  const rows = (second: Partial<PdfLine>): PdfLine[] => [
    line("In the stream a cell was gener-", 700, 40, { size: 9 }),
    line("ally larger than the same cell cost tar- lyte in the pool", 690, 40, { size: 9, ...second }),
  ];
  it("does not join across a gutter", () => {
    expect(joinProse(rows({ tail: { text: "lyte in the pool", gap: 14.2 } }))).not.toContain("generally");
  });
  it("still joins a cut word whose next line has no gutter, or a gutter without a broken word in it", () => {
    expect(joinProse(rows({}))).toContain("generally");
    const plain = [line("In the stream a cell was gener-", 700, 40, { size: 9 }), line("ally larger than the same cell in the pool and on", 690, 40, { size: 9, tail: { text: "pool and on", gap: 14.2 } })];
    expect(joinProse(plain)).toContain("generally");
  });
});
