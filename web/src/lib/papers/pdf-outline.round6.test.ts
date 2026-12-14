import { describe, expect, it } from "vitest";
import { buildOutline, type PdfPageText, type PdfTextItem } from "./pdf-outline";

// Round 6 (C-6b, ruling 27): synthetic rows only (a book about quillwort cells; no sentence of any real paper).

function item(str: string, at: Partial<PdfTextItem> = {}): PdfTextItem {
  return { str, height: 10, width: str.length * 4.6, fontName: "body", x: 100, y: 500, ...at };
}
type Kind = "body" | "pre" | "chap" | "ital" | "alt";
const STYLE: Record<Kind, Partial<PdfTextItem>> = {
  body: {},
  pre: { height: 12 }, //                       a preface heading: 12 pt in the body's face
  chap: { height: 11, fontName: "display" }, // a chapter's heading: its own face
  alt: { height: 11, fontName: "overlay" }, //  a third face (a second copy of a heading, a running head)
  ital: { fontName: "italic" }, //             a paragraph whose first words are italic
};
interface Row {
  text: string;
  kind?: Kind;
  gap?: number;
}
function page(n: number, rows: Row[], top = 780): PdfPageText {
  let y = top;
  return {
    page: n,
    items: rows.map((row, i) => {
      y -= i === 0 ? 0 : (row.gap ?? 14);
      return item(row.text, { y, ...STYLE[row.kind ?? "body"] });
    }),
  };
}
const P = (text: string): Row => ({ text });
const PRE = (text: string): Row => ({ text, kind: "pre", gap: 28 });
const CH = (text: string): Row => ({ text, kind: "chap", gap: 28 });
const WRAP = (text: string): Row => ({ text, kind: "chap", gap: 13 });
const ALT = (text: string): Row => ({ text, kind: "alt", gap: 28 });
const ITAL = (text: string): Row => ({ text, kind: "ital", gap: 28 });
const GAP = (text: string): Row => ({ text, gap: 28 });
const PROSE = [
  "The cells were cycled between the limits that the supplier gave for them",
  "and the capacity that was measured at each rate is shown in the table",
  "where the first column holds the rate and the second holds the capacity",
  "of the film that was made on the same day as the one that was tested.",
];
const prose = (): Row[] => PROSE.map(P);

function book(): PdfPageText[] {
  return [
    page(1, [
      ...prose(), ...prose(),
      PRE("1 How to Use This Book"), ...prose(),
      PRE("2 Symbols and Units"), ...prose(),
      PRE("3 Terms of Art"), ...prose(),
    ]),
    page(2, [
      ...prose(),
      CH("1.1 Opening Remarks"), ...prose(),
      CH("1.2 Practical Parameters"), ...prose(),
      CH("1.2.3 The Maximum Theoretical Energy"), GAP(PROSE[0]), ...prose(),
      CH("1.2.4 Variation of the Voltage as Cells are Discharged"), WRAP("and Recharged"), GAP(PROSE[1]), ...prose(),
      CH("1.2.5 Heat from Self-Discharge Inside Cells"), WRAP("in Electrochemical Cells"), ITAL("Electrochemical self-discharge causes heat generation or Joule heating, due to the"), ...prose(),
    ]),
  ];
}

describe("item 1 (A5 D2): a book's chapter numbering that starts again in a face of its own", () => {
  it("keeps the chapter's numbered headings, a wrapped one as one row", () => {
    const heads = (buildOutline(book()).sections ?? []).map((s) => s.heading);
    expect(heads).toContain("1.2.3 The Maximum Theoretical Energy");
    expect(heads).toContain("1.2.4 Variation of the Voltage as Cells are Discharged and Recharged");
    expect(heads.some((h) => h === "and Recharged")).toBe(false);
  });

  it("does not take a paragraph's italic first line under a heading for a heading, which emptied the heading above it", () => {
    const sections = buildOutline(book()).sections ?? [];
    const heads = sections.map((s) => s.heading);
    expect(heads).toContain("1.2.5 Heat from Self-Discharge Inside Cells in Electrochemical Cells");
    expect(heads.some((h) => (h ?? "").startsWith("Electrochemical self-discharge"))).toBe(false);
  });
});

describe("item 1b: a going-back number in another face is a restart only as a sub-section, once, with a capital", () => {
  const heads = (extra: Row[]) => (buildOutline([page(1, [...prose(), ...prose(), PRE("1 How to Use This Book"), ...prose(), PRE("2 Symbols and Units"), ...prose(), PRE("3 Terms of Art"), ...prose()]), page(2, [...prose(), ...extra])]).sections ?? []).map((s) => s.heading);

  it("leaves a bare top-level number, a number with a lowercase word, and a second copy of the same number out", () => {
    const got = heads([CH("2 Another Face Entirely"), ...prose(), CH("1.1 Opening Remarks"), ...prose(), ALT("1.1 Opening Remarks"), ...prose(), ALT("1.0 lower case words follow"), ...prose()]);
    expect(got).toContain("1.1 Opening Remarks");
    expect(got).not.toContain("2 Another Face Entirely");
    expect(got.filter((h) => h === "1.1 Opening Remarks")).toHaveLength(1);
    expect(got).not.toContain("1.0 lower case words follow");
  });
});

describe("item 3 (A5 D2): a sub-heading set at the body's size under a larger heading keeps its row", () => {
  it("keeps a long italic sub-heading that wraps in its own face, unlike a paragraph's italic opening words", () => {
    const pages = [
      page(1, [...prose(), ...prose(), PRE("1 Results"), ITAL("Synthesis and electrochemical characterization of"), { text: "Quillwort films", kind: "ital", gap: 13 }, GAP(PROSE[0]), ...prose()]),
      page(2, [...prose(), ...prose()]),
    ];
    expect((buildOutline(pages).sections ?? []).map((s) => s.heading).some((h) => (h ?? "").startsWith("Synthesis and electrochemical characterization of"))).toBe(true);
  });
});

describe("item 3b: a long bold sub-heading that ends on a content word, with prose right under it, keeps its row", () => {
  it("keeps it, though the line under it is in another face", () => {
    const pages = [
      page(1, [...prose(), ...prose(), PRE("1 Methods"), ITAL("Growth of single crystals of quillwort cells and films"), P(PROSE[0]), ...prose()]),
      page(2, [...prose(), ...prose()]),
    ];
    expect((buildOutline(pages).sections ?? []).map((s) => s.heading)).toContain("Growth of single crystals of quillwort cells and films");
  });
});

describe("item 2 (A5 D2): a scan's run-in title that wraps onto a second line is taken whole", () => {
  // Page 2: a heading in its own face, a title that wraps, then prose; each page has fonts of its own (a scan).
  const build = (first: string, second: string, scan = true): PdfPageText[] =>
    [1, 2, 3, 4].map((n) => {
      const body = scan ? `page-${n}-font` : "shared-font";
      const alt = scan ? `page-${n}-italic` : "shared-italic";
      const prose = (top: number): PdfTextItem[] => PROSE.map((t, i) => item(t, { fontName: body, height: 11, y: top - i * 12 }));
      const items = [...prose(780)];
      if (n === 2) {
        items.push(
          item("Experimental", { fontName: alt, height: 11, y: 690 }),
          item(first, { fontName: alt, height: 11, y: 666 }),
          item(second, { fontName: body, height: 11, y: 654 }),
          ...prose(642),
        );
      }
      return { page: n, items };
    });
  const headings = (pages: PdfPageText[]) => (buildOutline(pages).sections ?? []).map((s) => s.heading);
  const TITLE = "Cell initiation time and morphology of the";

  it("makes the two lines one heading and keeps the rest of the second line as the paragraph's first words", () => {
    const sections = buildOutline(build(TITLE, "deposited film.--Two initiation times are shown.")).sections ?? [];
    const row = sections.find((s) => s.heading === "Cell initiation time and morphology of the deposited film");
    expect(row).toBeTruthy();
    expect(row?.text).toContain("Two initiation times are shown.");
    expect(row?.text).not.toContain("--");
    expect(sections.map((s) => s.heading)).not.toContain(TITLE);
  });

  it("takes a title with an OCR slash and more than sixty letters whole", () => {
    expect(headings(build("Dendrite initiation time and morphology of the", "deposited z/nc.--Two initiation times are shown."))).toContain(
      "Dendrite initiation time and morphology of the deposited z/nc",
    );
  });

  it("does not join a short heading to the run-in title of the paragraph under it", () => {
    const got = headings(build("Experimental setup", "Electrolyte.--The electrolyte was a solution of salt."));
    expect(got).toContain("Electrolyte");
    expect(got).not.toContain("Experimental setup Electrolyte");
  });

  it("leaves a born-digital paper, a first line with a stop, and a second line without the dash run alone", () => {
    expect(headings(build(TITLE, "deposited film.--Two initiation times are shown.", false))).not.toContain("Cell initiation time and morphology of the deposited film");
    expect(headings(build("The cell was sealed under argon and was tight.", "deposited film.--Two initiation times are shown."))).not.toContain("The cell was sealed under argon and was tight. deposited film");
    expect(headings(build(TITLE, "deposited film and the first times are shown."))).not.toContain("Cell initiation time and morphology of the deposited film");
  });
});
