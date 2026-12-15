import { describe, expect, it } from "vitest";
import { buildOutline, type PdfPageText, type PdfTextItem } from "./pdf-outline";

// Round 9 (C-9a, ruling 38): synthetic rows only (a book about quillwort cells; no sentence of any real paper).

function item(str: string, at: Partial<PdfTextItem> = {}): PdfTextItem {
  return { str, height: 11, width: str.length * 4.6, fontName: "body", x: 100, y: 500, ...at };
}
const PROSE = [
  "The cells were cycled between the limits that the supplier gave for them",
  "and the capacity that was measured at each rate is shown in the table",
  "where the first column holds the rate and the second holds the capacity",
  "of the film that was made on the same day as the one that was tested.",
];
// The words differ per page and per block (digits do not count), so nothing reads as a running head.
const TAGS = ["alder", "birch", "cedar", "dogwood", "elm", "fir", "gorse", "hazel", "iris", "juniper"];
const block = (top: number, n = 0): PdfTextItem[] => PROSE.map((t, i) => item(`${t} ${TAGS[(n * 3 + Math.round(top / 40)) % TAGS.length]}${TAGS[(i + n) % TAGS.length]}`, { y: top - i * 12 }));
const headings = (pages: PdfPageText[]) => (buildOutline(pages).sections ?? []).map((s) => s.heading);

// A born-digital paper (one shared face) of three pages. Page 1: prose, a gap, `label` (own row), a gap, prose.
function build(label: string, at: Partial<PdfTextItem> = {}, below = 24): PdfPageText[] {
  return [1, 2, 3].map((n) => {
    const items = [...block(780, n), ...block(700, n)];
    if (n === 1) {
      items.push(item(label, { y: 636, height: 8, ...at }), ...block(636 - below, n));
    } else items.push(...block(636, n), ...block(576, n));
    return { page: n, items };
  });
}

describe("ruling 38: a part name set alone in small capitals keeps its heading row", () => {
  it("takes INTRODUCTION set at 0.73 of the body, in the body's face, alone between its gaps", () => {
    expect(headings(build("INTRODUCTION"))).toContain("INTRODUCTION");
  });

  it("takes the other part names the same way", () => {
    expect(headings(build("RESULTS AND DISCUSSION"))).toContain("RESULTS AND DISCUSSION");
    expect(headings(build("CONCLUSIONS"))).toContain("CONCLUSIONS");
  });

  it("refuses a name set below 0.65 of the body, a word that is not a part name, lower case, and a name with a line close under it", () => {
    expect(headings(build("INTRODUCTION", { height: 6 }))).not.toContain("INTRODUCTION");
    expect(headings(build("QUILLWORTS"))).not.toContain("QUILLWORTS");
    expect(headings(build("Introduction"))).not.toContain("Introduction");
    // A born-digital paper reads only the part names this way: capitals set at 0.82 of the body, alone, stay as they were.
    expect(headings(build("QUILLWORTS", { height: 9 }))).not.toContain("QUILLWORTS");
    expect(headings(build("INTRODUCTION", {}, 12))).not.toContain("INTRODUCTION");
  });
});
