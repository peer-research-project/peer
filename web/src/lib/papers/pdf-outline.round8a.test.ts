import { describe, expect, it } from "vitest";
import { buildOutline, type PdfPageText, type PdfTextItem } from "./pdf-outline";

// Round 8 (C-8a, rulings 34 and 36): synthetic rows only (a book about quillwort cells; no sentence of any real paper).

function item(str: string, at: Partial<PdfTextItem> = {}): PdfTextItem {
  return { str, height: 11, width: str.length * 4.6, fontName: "body", x: 100, y: 500, ...at };
}
const PROSE = [
  "The cells were cycled between the limits that the supplier gave for them",
  "and the capacity that was measured at each rate is shown in the table",
  "where the first column holds the rate and the second holds the capacity",
  "of the film that was made on the same day as the one that was tested.",
];
const headings = (pages: PdfPageText[]) => (buildOutline(pages).sections ?? []).map((s) => s.heading);

describe("ruling 34: a scan's run-in title whose dash run the OCR read as dots and tildes keeps its row", () => {
  // Each page has fonts of its own (a scan). Page 2: prose, then the italic title line, then prose in the body face.
  const build = (title: string, scan = true): PdfPageText[] =>
    [1, 2, 3, 4].map((n) => {
      const body = scan ? `page-${n}-font` : "shared-font";
      const alt = scan ? `page-${n}-italic` : "shared-italic";
      const prose = (top: number): PdfTextItem[] => PROSE.map((t, i) => item(t, { fontName: body, y: top - i * 12 }));
      const items = [...prose(780)];
      if (n === 2) items.push(...prose(700), item(title, { fontName: alt, height: 12, x: 109, y: 640 }), ...prose(628));
      return { page: n, items };
    });

  it("takes the whole title, with its commas, and not the dots and tildes", () => {
    const got = headings(build("Growth overpotential, rate, and quillwort time, . ~ . ~"));
    expect(got).toContain("Growth overpotential, rate, and quillwort time");
    expect(got.join("|")).not.toContain("~ .");
  });

  it("leaves a born-digital paper, a title with a digit, a sentence and a line that only ends in a stop alone", () => {
    expect(headings(build("Growth overpotential, rate, and quillwort time, . ~ . ~", false))).not.toContain("Growth overpotential, rate, and quillwort time");
    expect(headings(build("Growth of 3 cells, rate, and quillwort time, . ~ . ~"))).not.toContain("Growth of 3 cells, rate, and quillwort time");
    expect(headings(build("The cell was sealed under argon, and was tight, . ~ . ~"))).not.toContain("The cell was sealed under argon, and was tight,");
    expect(headings(build("Growth overpotential, rate, and quillwort time, ."))).not.toContain("Growth overpotential, rate, and quillwort time");
  });
});

describe("ruling 36: fake rows that a narrow finite signal refuses", () => {
  // A born-digital paper of four pages (one shared body face); `insert` rows go on page 2 under a real heading "Methods used".
  interface Row {
    text: string;
    at?: Partial<PdfTextItem>;
    gap?: number;
    more?: PdfTextItem[];
  }
  const build = (rows: Row[], tail = 20): PdfPageText[] =>
    [1, 2, 3, 4].map((n) => {
      const items: PdfTextItem[] = PROSE.map((t, i) => item(t, { y: 780 - i * 12 }));
      if (n === 2) {
        let y = 700;
        items.push(item("Methods used", { fontName: "alt", height: 14, y }));
        y -= 24;
        items.push(...PROSE.map((t, i) => item(t, { y: y - i * 12 })));
        y -= 4 * 12 + 14;
        for (const row of rows) {
          y -= row.gap ?? 12;
          items.push(item(row.text, { y, ...row.at }), ...(row.more ?? []).map((m) => ({ ...m, y })));
        }
        y -= tail;
        items.push(...PROSE.map((t, i) => item(t, { y: y - i * 12 })));
      }
      return { page: n, items };
    });

  it("a line that starts left of the page, far from its ink, is no heading (a rotated axis title)", () => {
    const rotated: Row = { text: "Energy Density of the cells", at: { fontName: "alt", height: 12, x: 300 }, gap: 30, more: [item(" ", { x: -40, fontName: "alt", height: 12 })] };
    const plain: Row = { text: "Energy Density of the cells", at: { fontName: "alt", height: 12, x: 300 }, gap: 30 };
    expect(headings(build([rotated]))).not.toContain("Energy Density of the cells");
    expect(headings(build([plain]))).toContain("Energy Density of the cells");
  });

  it("a bare number that opens a sentence is no section; a bare number that opens a title is", () => {
    const at = { fontName: "alt", height: 12 };
    expect(headings(build([{ text: "10 mol% of the film was mixed and put into the oven", at, gap: 30 }]))).not.toContain("10 mol% of the film was mixed and put into the oven");
    expect(headings(build([{ text: "4 into 2", at, gap: 30 }]))).not.toContain("4 into 2");
    expect(headings(build([{ text: "0 Printed in the Netherlands", at, gap: 30 }]))).not.toContain("0 Printed in the Netherlands");
    expect(headings(build([{ text: "9 An intermediate domain where species can be found.", at, gap: 30 }]))).not.toContain("9 An intermediate domain where species can be found.");
    expect(headings(build([{ text: "2 This work utilizes in situ transmission electron micro-", at, gap: 30 }]))).not.toContain("2 This work utilizes in situ transmission electron micro-");
    // a title stays: short, no stop, and a wrapped one whose first line ends on a short word
    expect(headings(build([{ text: "2 Applications of Cell Storage", at, gap: 30 }]))).toContain("2 Applications of Cell Storage");
    expect(headings(build([{ text: "3 Thermal and electro-", at, gap: 30 }]))).toContain("3 Thermal and electro-");
    expect(headings(build([{ text: "5 Methods of Measuring the", at, gap: 30 }]))).toContain("5 Methods of Measuring the");
  });

  it("one oversized run does not make a long line of body-sized words a heading", () => {
    const long = "Growth of the film to 500 and 16.0 mm in the same cell for a day";
    const stray = item("\u00B5", { height: 16, x: 150 });
    expect(headings(build([{ text: long, gap: 30, more: [stray] }])).filter((h) => (h ?? "").startsWith("Growth of the film to"))).toEqual([]);
    // a title whose OCR sizes jitter around the larger size (most characters just under the heading's size) is still set larger
    const jitter = "Growth of the film in the same cell for a day";
    expect(headings(build([{ text: jitter, at: { height: 12.2 }, gap: 30, more: [item("!", { height: 12.6, x: 500 })] }])).some((h) => (h ?? "").startsWith("Growth of the film in the same"))).toBe(true);
    // the same line set larger as a whole stays a heading
    expect(headings(build([{ text: "Growth of the film in the same cell for a day", at: { height: 16, fontName: "alt" }, gap: 30 }]))).toContain("Growth of the film in the same cell for a day");
  });

  it("four lines of a paragraph in a face of its own are text; a heading of two lines in that face is not", () => {
    const at = { fontName: "alt" };
    const bio = [
      { text: "She has written many papers on cells and was a member of", at, gap: 30 },
      { text: "the council for the shore survey of the region. Now she", at },
      { text: "serves as an editor for a journal on the topics of film", at },
      { text: "growth and of cells, and she teaches at the university.", at },
    ];
    expect(headings(build(bio))).not.toContain("She has written many papers on cells and was a member of");
    expect(headings(build(bio.slice(0, 3)))).toContain("She has written many papers on cells and was a member of");
  });

  it("a short line among a figure's scattered labels is no heading; the same line beside prose is", () => {
    const at = { fontName: "alt", height: 12 };
    const labels: Row[] = [
      { text: "Charge", at: { x: 140 }, gap: 100 },
      { text: "Gliding", at: { x: 300 } },
      { text: "Slab", at: { x: 150 } },
      { text: "Phase mark", at: { ...at, x: 220 }, gap: 12 },
      { text: "Rest", at: { x: 190 } },
    ];
    expect(headings(build(labels, 100))).not.toContain("Phase mark");
    expect(headings(build([{ text: "Phase mark", at: { ...at, x: 220 }, gap: 100 }], 100))).toContain("Phase mark");
  });
  it("a strip of author names that opens with a bar is no heading", () => {
    const at = { fontName: "alt", height: 12 };
    expect(headings(build([{ text: "| Ada Fenwick | Boris Lund |", at, gap: 30 }]))).not.toContain("| Ada Fenwick | Boris Lund |");
    expect(headings(build([{ text: "Ada Fenwick and Boris Lund", at, gap: 30 }]))).toContain("Ada Fenwick and Boris Lund");
  });

  it("a numbered sentence between two lines of its own paragraph is text; a numbered run-in title and a numbered title are not", () => {
    // The three lines are in a face other than the paper's body face (as on a page whose own face is not the paper's), so the number's
    // standing after open prose (`followsOpenProse`) cannot tell: the paragraph's own lines do.
    const at = { fontName: "page-face" };
    const sentence = "3. The second phase has monoclinic distortions of the first phase.";
    const prose = [
      { text: "fers in terms of the number of sheets within the unit cell: 2 or", at, gap: 30 },
      { text: sentence, at },
      { text: "Reflecting the layered crystallographic structure, the properties of this", at },
    ];
    expect(headings(build(prose)).filter((h) => (h ?? "").startsWith("3. The second phase"))).toEqual([]);
    const runIn = "3. Second phase. The second phase has monoclinic distortions of the first phase.";
    expect(headings(build([prose[0], { text: runIn, at }, prose[2]])).some((h) => (h ?? "").startsWith("3. Second phase."))).toBe(true);
  });

});
