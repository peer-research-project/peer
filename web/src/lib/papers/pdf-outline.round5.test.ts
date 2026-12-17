import { describe, expect, it } from "vitest";
import { bodyStyle, furnitureOf, headingOf, isFurniture, type PdfLine } from "./pdf-outline";

// Round 5 (C-5b, ruling 24): synthetic rows only.

function line(text: string, at: Partial<PdfLine> = {}): PdfLine {
  return { page: 1, text, x: 100, y: 500, size: 10, font: "body", ...at };
}
const BODY = { size: 10, font: "body" };

describe("item 1 (A4 N3): a sub-section heading made mostly of a number and a formula is a heading", () => {
  it("takes the number-and-formula rows of a chemistry paper", () => {
    expect(headingOf(line("3.2.2. O2 \u2013LiCoO\u2082", { size: 10.4 }), BODY)).toBe("3.2.2. O2 \u2013LiCoO\u2082");
    expect(headingOf(line("3.2.3. P3- and O3 phases", { size: 10.4 }), BODY)).toBe("3.2.3. P3- and O3 phases");
    expect(headingOf(line("3.2.1. P2 \u2013Na2 / 3 CoO\u2082", { size: 10.4 }), BODY)).toBe("3.2.1. P2 \u2013Na2 / 3 CoO\u2082");
  });

  it("still refuses a row of figures that happens to start with a point number, and a plain-number one", () => {
    expect(headingOf(line("3.2.2. 10 20 30 40 50 60", { size: 10.4 }), BODY)).toBeNull();
    // a plain integer number is judged by the whole row, as before (a list item or a page number with a code)
    expect(headingOf(line("9 I0 ii"), BODY)).toBeNull();
  });
});

// ── Item 2 (A4 N4): fake rows the round-3/4 rules admitted ─────────────────────────────────────────────────────────

/** Twelve lines of prose in the body's face, one pitch apart, from the top of page 1 down: enough for a body style. */
function prose(texts: string[], from = 700): PdfLine[] {
  return texts.map((text, i) => line(text, { y: from - i * 12 }));
}
const FILLER = [
  "The cells were cycled between the limits that the supplier gave for them",
  "and the capacity that was measured at each rate is shown in the table,",
  "where the first column holds the rate and the second holds the capacity",
  "of the film that was made on the same day as the one that was tested.",
  "Every film was made twice and the two sets of values were then compared",
  "with each other, so that a difference between them could be told from",
  "the scatter that the method has in it, which is small for these cells.",
  "The films that were thicker held more charge but lost it more quickly,",
  "and the loss grew with the number of cycles that the cell had been through,",
  "so that the thick films were worse than the thin ones after a hundred of them.",
];

describe("item 2a (A4 N4): a number cut off a label word at a line's end is no section number", () => {
  const lines = (above: string): PdfLine[] => [
    ...prose([...FILLER, above, "7. In contrast, when fully ionized the polymer adopts an open coil", "configuration in solution because of the repulsion between its parts."]),
  ];
  const rowOf = (ls: PdfLine[]) => ls.find((l) => l.text.startsWith("7. In"))!;

  it("keeps a numbered line that follows 'as shown in Fig.' out of the headings", () => {
    const ls = lines("of large mass and low adlayer thickness, as shown in Fig.");
    expect(headingOf(rowOf(ls), bodyStyle(ls))).toBeNull();
  });

  it("still takes a numbered heading under a line that ends on another word with a stop", () => {
    const ls = lines("of large mass and low adlayer thickness, as shown by the data.");
    expect(headingOf(rowOf(ls), bodyStyle(ls))).toBe("7. In contrast, when fully ionized the polymer adopts an open coil");
  });
});

describe("item 2b (A4 N4): the first line of a numbered paragraph is no heading", () => {
  const rows = (first: string, second: string): PdfLine[] => [
    ...prose([...FILLER, "Dans le cas de l'argent, le diagramme calcule par Rahmel fait apparaitre la courbe.", first, second, "donnee thermodynamique ne permet de calculer un domaine d'acidite et la"]),
  ];
  const FIRST = "4. Le cas des nitrates alcalins fondus, traite par Conte et Ingram a";
  const pick = (ls: PdfLine[]) => ls.find((l) => l.text.startsWith("4. "))!;
  const pick2 = (ls: PdfLine[]) => ls.find((l) => l.text.startsWith("2.2.3.5"))!;

  it("refuses a long numbered line whose next line runs as far and holds a sentence's end", () => {
    const ls = rows(FIRST, "150C et a 327C, n'apporte pas d'element theorique nouveau. Aueune");
    expect(headingOf(pick(ls), bodyStyle(ls))).toBeNull();
  });

  it("still takes a numbered run-in title (a title, a stop, then the paragraph's first words)", () => {
    const run = "2.2.3.5. Electronic resistance. Resistance to electron flow can rise when";
    const ls = rows(run, "the film grows thicker with cycling and the contacts age. Aueune");
    expect(headingOf(pick2(ls), bodyStyle(ls))).toBe(run);
  });

  it("still takes it when the next line is short (a heading's wrapped last words)", () => {
    const ls = rows(FIRST, "et Ingram");
    expect(headingOf(pick(ls), bodyStyle(ls))).toBe(FIRST);
  });

  it("still takes it when the next line holds no sentence end", () => {
    const ls = rows(FIRST, "150C et a 327C, n'apporte pas d'element theorique nouveau, Aueune");
    expect(headingOf(pick(ls), bodyStyle(ls))).toBe(FIRST);
  });
});

describe("item 2c (A4 N4): a pull quote is no heading", () => {
  const BODY_TEXT = [
    ...FILLER,
    "This Editorial aims to provide the broad nanoscience and",
    "nanotechnology communities with a brief tutorial on some of",
    "the key aspects of powder data that are often misread here.",
  ];
  const big = (text: string, i: number): PdfLine => line(text, { size: 13, font: "quote", x: 120, y: 400 - i * 15 });
  const QUOTE = ["This Editorial aims to provide the broad", "nanoscience and nanotechnology", "communities with a brief tutorial on"];

  it("refuses the rows of a larger-type repeat of a sentence of the page", () => {
    const ls = [...prose(BODY_TEXT), ...QUOTE.map(big)];
    const body = bodyStyle(ls);
    for (const l of ls.filter((x) => x.font === "quote")) expect(headingOf(l, body)).toBeNull();
  });

  it("still takes larger rows that the page's prose does not repeat", () => {
    const own = ["A Short Primer on Powder Diffraction", "of Nanoscale Materials and Their Structure", "Measured on Small Laboratory Instruments"];
    const ls = [...prose(BODY_TEXT), ...own.map(big)];
    const body = bodyStyle(ls);
    expect(headingOf(ls.find((x) => x.text.startsWith("A Short"))!, body)).toBe("A Short Primer on Powder Diffraction");
  });
});

describe("item 2d (A4 N4): a running head that carries its page number is furniture, whatever an OCR layer made of a letter", () => {
  const head = (page: number, words: string): PdfLine => line(`${3740 + page} ${words}`, { page, y: 800, size: 12 });
  const pageRows = (page: number, words: string): PdfLine[] => [
    head(page, words),
    ...Array.from({ length: 12 }, (_, i) => line(`body row ${i} of the page text with enough words in it`, { page, y: 700 - i * 12 })),
  ];

  it("takes the row whose letters the OCR layer changed on one page", () => {
    const rows = [
      ...pageRows(3, "Quill and Fenwick: Sputtered cermet films"),
      ...pageRows(4, "Quill and Fenwick: Sputtered cermet films"),
      ...pageRows(5, "Quill and Fenwlck: Sputtered cermet fi1ms"),
      ...pageRows(6, "Quill and Fenwick: Sputtered cermet films"),
    ];
    const furniture = furnitureOf(rows, 4, { size: 10, font: "body" });
    expect(isFurniture(rows.find((l) => l.page === 5 && l.y === 800)!, furniture)).toBe(true);
  });

  it("does not take heads whose numbers do not count up with the pages", () => {
    const rows = [
      ...pageRows(3, "Quill and Fenwick: Sputtered cermet films"),
      ...pageRows(4, "Quill and Fenwick: Sputtered cermet films"),
      ...pageRows(5, "Quill and Fenwlck: Sputtered cermet fi1ms"),
      ...pageRows(6, "Quill and Fenwick: Sputtered cermet films"),
    ].map((l) => (l.page === 5 && l.y === 800 ? { ...l, text: l.text.replace("3745", "3999") } : l));
    const furniture = furnitureOf(rows, 4, { size: 10, font: "body" });
    expect(isFurniture(rows.find((l) => l.page === 5 && l.y === 800)!, furniture)).toBe(false);
  });
});

describe("item 2e (A4 N4): a line of author names is no heading", () => {
  const other = { font: "face2" };
  it("refuses a list of people with an author's mark or a middle initial", () => {
    expect(headingOf(line("Alma Quill, Bertrand Fenwick, Corin Marsh, Dara Elm*", other), BODY)).toBeNull();
    expect(headingOf(line("Alma Quill, Bertrand Fenwick, Corin P. Marsh and Dara Elm", other), BODY)).toBeNull();
  });
  it("still takes a title-case list of terms", () => {
    expect(headingOf(line("Cobalt Oxide, Nickel Oxide, Iron Oxide, Tin Oxide", other), BODY)).toBe("Cobalt Oxide, Nickel Oxide, Iron Oxide, Tin Oxide");
    expect(headingOf(line("Synthesis, Structure, and Properties", other), BODY)).toBe("Synthesis, Structure, and Properties");
  });
});
