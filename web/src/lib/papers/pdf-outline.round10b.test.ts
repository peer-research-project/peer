import { describe, expect, it } from "vitest";
import { joinProse, type FlowLine, type PdfLine } from "./pdf-outline";

// Round 10 (C-10b, ruling 44): round 9 split small-print prose at every printed line end. Prose that runs on (a Methods paragraph, a patent, a
// reference list, a justified line with a wide gap in it, a superscript's own row) is one paragraph again; a table's rows, an equation's number
// row and a figure's letter still are not. Synthetic rows only (a study of quillwort cells; no sentence of any real paper).

function line(text: string, y: number, x: number, at: Partial<PdfLine> = {}): PdfLine {
  return { page: 1, text, x, y, size: 12, font: "body", reach: 440, ...at };
}
/** Ten full lines of body prose, 14 pt apart, at the left edge. */
const body = (): PdfLine[] =>
  Array.from({ length: 10 }, (_, i) => line(`the quillwort cells of the first kind were counted at hour ${i + 1} of the long study`, 700 - i * 14, 72));
const FLOOR = 700 - 9 * 14;
const paragraphs = (rows: PdfLine[], options = {}): string[] => joinProse(rows, options).split("\n\n");

describe("joinProse: small print that fills its column is prose (ruling 44)", () => {
  /** A page of body prose at the left edge and a Methods paragraph in print 0.8 of the body, at an origin of its own. */
  const page = (methods: PdfLine[]): PdfLine[] => [
    ...Array.from({ length: 12 }, (_, i) => line(`the quillwort cells of the first kind were counted at hour ${i + 1} of it`, 700 - i * 10, 26, { size: 9.3, reach: 249 })),
    ...methods,
  ];
  const small = (text: string, y: number, at: Partial<PdfLine> = {}) => line(text, y, 43, { size: 7.5, reach: 249, ...at });
  const methods = (): PdfLine[] =>
    Array.from({ length: 8 }, (_, i) => small(`the cells of kind ${i} were measured in the stream and they were`, 560 - i * 8.4));

  it("joins the lines of a Methods paragraph set 0.8 of the body size, whatever the body size the caller knows", () => {
    const joined = paragraphs(page(methods()), { bodySize: 9.3 });
    expect(joined.some((p) => p.includes("were measured in the stream and they were the cells of kind 1"))).toBe(true);
    expect(joined).toHaveLength(2);
  });

  it("still cuts short rows of the same print (a table's cells are not a column of prose)", () => {
    const table = Array.from({ length: 8 }, (_, i) => small(`cell ${i} of the kind counted`, 560 - i * 8.4, { reach: 100 }));
    expect(paragraphs(page(table), { bodySize: 9.3 }).length).toBeGreaterThan(2);
  });

  it("still cuts two columns' cells read as one row (a word cut inside the line, a capital after it)", () => {
    const rows = [
      ...page([]),
      small("Ex-situ and in-situ (in-situ Pristine, post- Pristine: Atomic baseline", 560),
      small("with nano-cell setup cycling, real-time Post-cycling: Structural", 551.6),
    ];
    expect(joinProse(rows, { bodySize: 9.3 })).not.toContain("baseline with nano-cell");
  });

  it("does not take a capital-opening line for the sentence's end, nor a line after a full stop", () => {
    const stop = [...page([]), small("the cells of kind 0 were measured in the stream.", 560), small("the next sentence goes on in lower case here", 551.6)];
    expect(paragraphs(stop, { bodySize: 9.3 }).filter((p) => p.includes("the next sentence"))).toHaveLength(1);
    expect(joinProse(stop, { bodySize: 9.3 })).not.toContain("stream. the next");
  });
});

describe("joinProse: a full line of prose is not cut by what sits beside it (ruling 44)", () => {
  it("keeps a line with another column's word far to its right inside the sentence", () => {
    const rows = [...body(), line("the cells were counted again at hour eleven of the", FLOOR - 14, 72, { reach: 430 }), line("long study of the stream", FLOOR - 28, 72, { reach: 200, tail: { text: "Alumina", gap: 150 } })];
    expect(paragraphs(rows)).toHaveLength(1);
  });

  it("keeps a justified line with a wide gap (an inline formula) inside the sentence", () => {
    const rows = [...body(), line("the cells were counted again at hour eleven of the", FLOOR - 14, 72, { reach: 430, tail: { text: "kC", gap: 40 } }), line("long study of the stream", FLOOR - 28, 72, { reach: 200 })];
    expect(paragraphs(rows)).toHaveLength(1);
  });

  it("still cuts the line under a table row whose cells stand a long way apart", () => {
    const rows = [...body(), line("a row of the table with its cells far apart here", FLOOR - 14, 72, { tail: { text: "42", gap: 150 } }), line("another row of the table with cells far apart too", FLOOR - 28, 72)];
    expect(paragraphs(rows).length).toBeGreaterThan(1);
  });

  it("still cuts a capital-opening line, and a line after a finished sentence, under a full line", () => {
    const capital = [...body(), line("the cells were counted again at hour eleven of the", FLOOR - 14, 72, { reach: 430 }), line("Long study of the stream", FLOOR - 28, 72, { reach: 200, tail: { text: "Alumina", gap: 150 } })];
    expect(joinProse(capital)).not.toContain("of the Long study");
    const stop = [...body(), line("the cells were counted again at hour eleven of it.", FLOOR - 14, 72, { reach: 430 }), line("long study of the stream", FLOOR - 28, 72, { reach: 200, tail: { text: "Alumina", gap: 150 } })];
    expect(joinProse(stop)).not.toContain("of it. long");
  });

  it("still cuts two rows that both have a table's gap in them (a list of symbols and their meanings), however wide they are", () => {
    const row = (text: string, y: number) => line(text, y, 72, { reach: 430, tail: { text: "phase response of the impedance spectrum", gap: 37 } });
    const rows = [...body(), row("w [1/s] angular frequency of the measured values here", FLOOR - 14), row("rIM [%] relative deviation of the imaginary part", FLOOR - 26)];
    expect(paragraphs(rows).length).toBeGreaterThan(1);
  });

  it("still cuts the line under a row that is only two thirds of its column's measure (a short row is no full line)", () => {
    const rows = [...body(), line("the cells were counted again at hour eleven of the", FLOOR - 14, 72, { reach: 300 }), line("long study of the stream", FLOOR - 28, 72, { reach: 200, tail: { text: "Alumina", gap: 150 } })];
    expect(paragraphs(rows).length).toBeGreaterThan(1);
  });

  it("still cuts a symbol key that opens in Greek, under a row as wide as prose", () => {
    const rows = [...body(), line("the cells were counted again at hour eleven of the", FLOOR - 14, 72, { reach: 430 }), line("β adhesion energy of a cell", FLOOR - 28, 72, { reach: 200, tail: { text: "(J)", gap: 150 } })];
    expect(joinProse(rows)).not.toContain("of the β");
  });
});

describe("joinProse: a raised fragment stays with the prose around it (ruling 44)", () => {
  const rows = (fragmentSize: number): FlowLine[] => [
    ...body(),
    line("the cells were counted again at hour eleven of the", FLOOR - 14, 72, { reach: 430 }),
    // the fold sets such a row on the line above it (`continues`)
    { ...line("31,39,42,43", FLOOR - 17.5, 72, { size: fragmentSize, reach: 38, tail: { text: "43", gap: 20 } }), continues: true as const },
    line("study of the stream and the next sample", FLOOR - 28, 72, { reach: 430, tail: { text: "may not", gap: 38 } }),
  ];
  it("joins the line under a superscript's own row, set smaller and far shorter than the column", () => {
    expect(paragraphs(rows(9))).toHaveLength(1);
  });
  it("cuts it when that row is set in the size of the prose", () => {
    expect(paragraphs(rows(12)).length).toBeGreaterThan(1);
  });
});

describe("joinProse: an equation's number row and a figure's letter are not prose (ruling 44)", () => {
  it("keeps the row that carries an equation's number far right out of the sentence above it and the equation under it", () => {
    const rows = [
      ...body(),
      line("the rare earth solubility can be drawn from the equation:", FLOOR - 14, 72, { reach: 300 }),
      line("1 (11)", FLOOR - 26, 72, { reach: 194, tail: { text: "(11)", gap: 170 } }),
      line("ln S = a x + b", FLOOR - 29, 253, { reach: 247 }),
    ];
    const joined = paragraphs(rows);
    expect(joined.some((p) => p.includes("equation: 1 (11)"))).toBe(false);
    expect(joined.some((p) => p.includes("(11) ln S"))).toBe(false);
  });

  it("still joins a short numeral row with no number at the margin", () => {
    const rows = [...body(), line("the rare earth solubility can be drawn from", FLOOR - 14, 72, { reach: 300 }), line("1 (11)", FLOOR - 26, 72, { reach: 40 }), line("and the rest of the sentence goes on here", FLOOR - 38, 72)];
    expect(paragraphs(rows)).toHaveLength(1);
  });

  it("keeps a figure's lone axis letter apart from the capital-opening sentence a float's gap below it", () => {
    const rows = [...body(), line("z", FLOOR - 14, 233, { reach: 6 }), line("The structural changes during heat treatment are large", FLOOR - 14 - 86, 72)];
    const joined = paragraphs(rows);
    expect(joined.some((p) => p.startsWith("z The structural"))).toBe(false);
    expect(joined.some((p) => p.endsWith("z"))).toBe(true);
  });

  it("still lets a sentence of the prose run across a float's gap, and joins a lone letter under an ordinary gap", () => {
    const across = [...body(), line("the cells were counted again at hour eleven of the", FLOOR - 14, 72), line("long study of the stream", FLOOR - 14 - 86, 72)];
    expect(paragraphs(across)).toHaveLength(1);
    const rows = [...body(), line("a", FLOOR - 14, 72, { reach: 6 }), line("Time (s) is the unit of the axis in the figure", FLOOR - 26, 72)];
    expect(paragraphs(rows).some((p) => p.includes("a Time (s)"))).toBe(true);
  });
});

describe("joinProse: a page break does not join small print to body text (ruling 44)", () => {
  const pages = (belowSize: number): PdfLine[] => [
    ...Array.from({ length: 10 }, (_, i) => line(`the quillwort cells of the first kind were counted at hour ${i + 1} of the long study`, 700 - i * 14, 72, { size: 8 })),
    line("Real-time: Li migration", 100, 194, { size: belowSize, reach: 64 }),
    { ...line("initiates, while subsequent post-mortem TEM can resolve its detail", 700, 38, { size: 8, reach: 251 }), page: 2 },
  ];
  it("cuts a table's last cell, set smaller, from the line at the top of the next page", () => {
    expect(joinProse(pages(6.4))).not.toContain("migration initiates");
  });
  it("still joins a line set in the body's own size across the break", () => {
    expect(joinProse(pages(8))).toContain("migration initiates");
  });
});

describe("joinProse: a row of charges alone is a fragment, a row of figures is not (ruling 44)", () => {
  const rows = (middle: string): PdfLine[] => [
    ...body(),
    line("the cells were counted again at hour eleven, where Co", FLOOR - 14, 72, { reach: 430 }),
    line(middle, FLOOR - 20, 72, { size: 7.6, reach: 26, tail: { text: "+", gap: 30 } }),
    line("study of the stream and the next sample", FLOOR - 28, 72, { reach: 430 }),
  ];
  it("keeps the prose around a row such as 3 + /4 + in one paragraph", () => {
    expect(paragraphs(rows("3 \u00fe /4 \u00fe"))).toHaveLength(1);
  });
  it("still treats a short row of plain figures as a row of its own", () => {
    expect(paragraphs(rows("20 5 0.2")).length).toBeGreaterThan(1);
  });
});

