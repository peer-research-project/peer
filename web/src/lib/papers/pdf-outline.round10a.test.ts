import { describe, expect, it } from "vitest";
import { buildOutline, type PdfPageText, type PdfTextItem } from "./pdf-outline";

// Round 10 (C-10a, ruling 43): synthetic rows only (a book about quillwort cells; no sentence of any real paper).
// An abstract ends where it ends; the words "rhizome" mark the abstract's lines and "quillwort" the paper's text.

function item(str: string, at: Partial<PdfTextItem> = {}): PdfTextItem {
  return { str, height: 11, width: str.length * 4.6, fontName: "body", x: 100, y: 500, ...at };
}
const PROSE = [
  "the cells were cycled between the limits that the supplier gave for them",
  "and the capacity that was measured at each rate is shown in the table",
  "where the first column holds the rate and the second holds the capacity",
  "of the film that was made on the same day as the one that was tested.",
];
const TAGS = ["alder", "birch", "cedar", "dogwood", "elm", "fir", "gorse", "hazel", "iris", "juniper"];
/** Four lines of prose starting at `top`, 12 points apart, opening with `word`; `n` keeps the words from page to page apart. */
const block = (word: string, top: number, n = 0, at: Partial<PdfTextItem> = {}): PdfTextItem[] =>
  PROSE.map((t, i) => item(`${word} ${t} ${TAGS[(n * 3 + Math.round(top / 40) + i) % TAGS.length]}${TAGS[(i + n) % TAGS.length]}`, { y: top - i * 12, ...at }));

const bold: Partial<PdfTextItem> = { fontName: "bold", height: 14 };

/** Pages 2 and 3: the paper's text, so that its face and size are the body's. */
const rest = (): PdfPageText[] => [2, 3].map((n) => ({ page: n, items: [...block("quillwort", 780, n), ...block("quillwort", 700, n), ...block("quillwort", 620, n), ...block("quillwort", 540, n)] }));

const sections = (pages: PdfPageText[]) => buildOutline(pages).sections ?? [];
const abstractOf = (pages: PdfPageText[]) => sections(pages).find((s) => s.canonical === "abstract");
const textOf = (pages: PdfPageText[]) => sections(pages).filter((s) => s.canonical !== "abstract").map((s) => s.text).join(" ");

/** Page 1: the heading ABSTRACT, nine lines of the abstract, then `after` (items) and `below` (the lines that follow them). */
function paper(after: PdfTextItem[], abstractAt: Partial<PdfTextItem> = {}, extra: PdfPageText[] = []): PdfPageText[] {
  const abs = [...block("rhizome", 740, 1, abstractAt), ...block("rhizome", 692, 2, abstractAt), item("rhizome and that is the end of what was claimed", { y: 644, ...abstractAt })];
  return [{ page: 1, items: [item("ABSTRACT", { y: 770, ...bold }), ...abs, ...after] }, ...rest(), ...extra];
}

describe("ruling 43: an abstract ends where the abstract ends", () => {
  it("ends at the heading of the Introduction, set in a face of its own, with a gap above it (an OCR slip forgiven)", () => {
    const pages = paper([item("Infroduction", { y: 596, fontName: "bold", height: 10 }), ...block("quillwort", 582, 4)]);
    const abs = abstractOf(pages);
    expect(abs?.text).toContain("rhizome");
    expect(abs?.text).not.toContain("quillwort");
    expect(textOf(pages)).toContain("quillwort");
  });

  it("ends at an Introduction set in capitals in the body's own face, at the top of a double-spaced page", () => {
    const loose = (word: string, top: number, n: number, count = 4): PdfTextItem[] =>
      PROSE.slice(0, count).map((t, i) => item(`${word} ${t} ${TAGS[(n * 3 + i) % TAGS.length]}${TAGS[(i + n) % TAGS.length]}`, { y: top - i * 24 }));
    const pages: PdfPageText[] = [
      { page: 1, items: [item("ABSTRACT", { y: 770, ...bold }), ...loose("rhizome", 740, 1), ...loose("rhizome", 640, 2)] },
      { page: 2, items: [item("INTRODUCTION", { y: 780 }), ...loose("quillwort", 756, 5), ...loose("quillwort", 640, 6), ...loose("quillwort", 540, 7)] },
      { page: 3, items: [...loose("quillwort", 780, 8), ...loose("quillwort", 680, 9), ...loose("quillwort", 580, 10)] },
    ];
    const abs = abstractOf(pages);
    expect(abs?.text).toContain("rhizome");
    expect(abs?.text).not.toContain("quillwort");
  });

  it("keeps an abstract whole when the line is no part's name, or has no gap above it, or no face of its own", () => {
    for (const after of [
      [item("Quillworts", { y: 596, fontName: "bold", height: 10 }), ...block("quillwort", 582, 4)],
      [item("Introduction", { y: 632, fontName: "bold", height: 10 }), ...block("quillwort", 618, 4)],
      [item("Introduction", { y: 596 }), ...block("quillwort", 582, 4)],
    ]) {
      expect(abstractOf(paper(after))?.text).toContain("quillwort");
    }
  });

  it("does not end a structured abstract at its own labels (Background, Methods, Results)", () => {
    const pages = paper([item("Background", { y: 596, fontName: "bold", height: 10 }), ...block("rhizome", 582, 4)]);
    expect(abstractOf(pages)?.text).toContain("Background");
  });

  it("ends the abstract after its keywords' paragraph, at the next page", () => {
    const abs = [...block("rhizome", 740, 1), ...block("rhizome", 692, 2), item("KEYWORDS: quillwort, rhizome, cell", { y: 644 }), item("lamella, stolon.", { y: 632 })];
    const pages: PdfPageText[] = [{ page: 1, items: [item("ABSTRACT", { y: 770, ...bold }), ...abs] }, { page: 2, items: [...block("quillwort", 780, 8), ...block("quillwort", 700, 9)] }, ...rest().slice(1)];
    const found = abstractOf(pages);
    expect(found?.text).toContain("KEYWORDS");
    expect(found?.text).not.toContain("the cells were cycled between the limits that the supplier gave for them alder");
    expect(textOf(pages)).toContain("quillwort");
  });

  it("ends the abstract where the text goes back out to the page's edge after a gap (an abstract in a narrower measure)", () => {
    const pages = paper([...block("quillwort", 596, 4, { x: 100 })], { x: 180 });
    const abs = abstractOf(pages);
    expect(abs?.text).toContain("rhizome");
    expect(abs?.text).not.toContain("quillwort");
    // An abstract at the page's own edge, and a line that is not set apart from it, stay whole.
    expect(abstractOf(paper([...block("quillwort", 596, 4, { x: 100 })]))?.text).toContain("quillwort");
    expect(abstractOf(paper([...block("quillwort", 632, 4, { x: 100 })], { x: 180 }))?.text).toContain("quillwort");
  });
});

describe("ruling 43: the two fake rows of round 9", () => {
  it("takes an author line ('S.PrimdahIandM.Mogensen*') for no heading, with the lines of that cover up to ABSTRACT", () => {
    const second: PdfPageText = {
      page: 3,
      items: [
        ...block("quillwort", 780, 3),
        item("S.PrimdahIandM.Mogensen*", { y: 690, ...bold }),
        item("Quillwort National Laboratory, Department of Cells, Roskilde, Denmark", { y: 676 }),
        item("ABSTRACT", { y: 640, ...bold }),
        ...block("rhizome", 620, 4),
      ],
    };
    const pages = paper([], {}, []);
    const out = sections([pages[0], pages[1], second]);
    expect(out.map((s) => s.heading)).not.toContain("S.PrimdahIandM.Mogensen*");
    expect(out.map((s) => s.text).join(" ")).not.toContain("Quillwort National Laboratory");
    expect(out.filter((s) => s.canonical === "abstract")).toHaveLength(2);
  });

  it("keeps a real heading that is not an author line", () => {
    const real = paper([item("Quillwort and Rhizome", { y: 596, ...bold }), ...block("quillwort", 570, 4)]);
    expect(sections(real).map((s) => s.heading)).toContain("Quillwort and Rhizome");
  });

  it("ends the paper at another article's title, set over twice the body's size on a later page, with a list of authors under it", () => {
    const last: PdfPageText = {
      page: 3,
      items: [
        ...block("quillwort", 780, 3),
        item("A Different Article About Hazels", { y: 600, height: 24, fontName: "title" }),
        item("R. Lundin, D. Winningham, S. Barabash, A. Fedorov", { y: 570, fontName: "authors" }),
        ...block("hazelnut", 540, 5),
      ],
    };
    const pages = paper([], {}, []);
    const out = sections([pages[0], pages[1], last]);
    expect(out.map((s) => s.heading)).not.toContain("A Different Article About Hazels");
    expect(out.map((s) => s.text).join(" ")).not.toContain("hazelnut");
    // A large heading with no list of authors under it stays a heading.
    const kept: PdfPageText = { ...last, items: [...last.items.filter((x) => !x.str.startsWith("R. ")), item("Prose follows the title and is no list of names at all here", { y: 570 })] };
    expect(sections([pages[0], pages[1], kept]).map((s) => s.heading)).toContain("A Different Article About Hazels");
  });
});
