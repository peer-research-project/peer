import { describe, expect, it } from "vitest";
import { joinProse, type PdfLine } from "./pdf-outline";

// Round 8 (C-8b, ruling 34): a page whose left edge is a minority's (a box at another origin holds a tenth of its lines or more) made every line
// of the main run an "indent", so the paragraph fell into single lines and a word broken at a line's end ("gener-" / "ally") stayed split.
// Synthetic rows only (a study of quillwort cells; no sentence of any real paper).

function line(text: string, y: number, x: number, at: Partial<PdfLine> = {}): PdfLine {
  return { page: 1, text, x, y, size: 10, font: "body", ...at };
}
const RUN = [
  "Quillwort cells of the first kind are generally found where the water is",
  "still and they grow slowly, so a count that was taken after one night is",
  "a poor guide to the count after one week. The cells of the second kind",
  "grow far more quickly and are found in the open stream, where the coun-",
  "ters were set. In the stream a cell was gener-",
  "ally larger than the same cell in the pool, and the rate of its growth",
  "did not change from one season to the next in any of the samples that",
  "were taken during the whole of the study, which ran for two full years.",
];
const BOX = ["Counters were set out", "in a row along the bank", "and read each morning", "by the same observer", "with the same lens", "on the same day"];
const rows = (): PdfLine[] => [
  ...RUN.map((t, i) => line(t, 700 - i * 10, i === 0 ? 47 : 35)),
  ...Array.from({ length: 4 }, (_, k) => BOX.map((t, i) => line(`${t} ${k}`, 560 - (k * 6 + i) * 10, 4))).flat(),
];

describe("joinProse: a hyphen before a chain of hyphenated parts is kept unless the joined word is the document's own (ruling 34)", () => {
  const two = (a: string, b: string, more: string[] = []) => joinProse([line(a, 700, 35), line(b, 690, 35), ...more.map((t, i) => line(t, 680 - i * 10, 35))]);
  it("keeps the hyphen of a suspended chain", () => {
    expect(two("The quillwort was sorted by ultrafiltration-", "nanofiltration-electrodialysis-reverse steps in turn.")).toBe("The quillwort was sorted by ultrafiltration-nanofiltration-electrodialysis-reverse steps in turn.");
  });
  it("keeps the hyphen after a single letter (a symbol, not a word's first piece)", () => {
    expect(two("The pulse (90°-τ-180°-τ-", "acquisition) was used.")).toBe("The pulse (90°-τ-180°-τ-acquisition) was used.");
  });
  it("still joins a broken word whose whole form the document holds", () => {
    expect(two("The quillwort showed a dis-", "tribution-dependent growth rate.", ["A distribution of cells was found."])).toContain("a distribution-dependent growth");
  });
});

describe("joinProse: a minority's left edge does not cut a run of lines into one-line paragraphs (ruling 34)", () => {
  it("keeps the run whole and joins the word broken at a line's end", () => {
    const paragraphs = joinProse(rows()).split("\n\n");
    expect(paragraphs[0]).toContain("a cell was generally larger than");
    expect(paragraphs[0].split(" ").length).toBeGreaterThan(70);
  });

  it("keeps a lead-in, its numbered items, a symbol key and a short label as paragraphs of their own (not glued by the exemption)", () => {
    const lines = [
      line("Two kinds of quillwort cell can be told apart by the dye they take up:", 700, 35),
      line("(1) the first kind takes up the dye within one hour of the dip;", 690, 35),
      line("(2) the second kind takes it up only after a night in the dark.", 680, 35),
      line("Rate k in Eq. (2) rate of growth of the first", 670, 35),
      line("kind of cell in the open stream", 660, 35),
      line("Size s in Eq. (4) mean width of a cell in the pool", 650, 35),
      line("Very Very", 640, 35),
      line("low high", 630, 35),
      ...BOX.map((t, i) => line(t, 600 - i * 10, 4)),
    ];
    expect(joinProse(lines).split("\n\n").slice(0, 6)).toEqual([
      "Two kinds of quillwort cell can be told apart by the dye they take up:",
      "(1) the first kind takes up the dye within one hour of the dip;",
      "(2) the second kind takes it up only after a night in the dark.",
      "Rate k in Eq. (2) rate of growth of the first kind of cell in the open stream",
      "Size s in Eq. (4) mean width of a cell in the pool",
      "Very Very",
    ]);
  });

  it("keeps a smaller-print footnote line, and a line a column away, apart from the prose line above it", () => {
    const page = (noteSize: number, noteX: number): string[] =>
      joinProse([
        ...BOX.map((t, i) => line(t, 800 - i * 10, 4)),
        ...BOX.map((t, i) => line(t, 730 - i * 10, 4)),
        line("the second kind had not yet moved into the open water, and the number of", 590, 300),
        line("can be found under the address printed in the note at the foot of the page.", 580, noteX, { size: noteSize }),
        line("cells in each sample was then written down on the sheet for that day.", 570, 300),
      ]).split("\n\n");
    // the note is smaller print than the prose: its own paragraph
    expect(page(8, 70).some((p) => p.includes("the number of can be found"))).toBe(false);
    // smaller print only a few points left of the prose line (no column away): the size alone keeps it apart
    expect(page(8, 290).some((p) => p.includes("the number of can be found"))).toBe(false);
    // same print but a column to the left of the prose line above it: still its own paragraph
    expect(page(10, 70).some((p) => p.includes("the number of can be found"))).toBe(false);
  });

  it("still breaks at an indent when the page's edge is the run's own", () => {
    const out = joinProse([
      line("The first paragraph runs for two lines and", 700, 35),
      line("ends here.", 690, 35),
      line("The second paragraph opens with an indent and", 680, 47),
      line("ends on this line.", 670, 35),
    ]).split("\n\n");
    expect(out).toEqual(["The first paragraph runs for two lines and ends here.", "The second paragraph opens with an indent and ends on this line."]);
  });

  it("keeps list items apart even when the edge is a minority's", () => {
    const items = [line("1. first item", 700, 35), line("2. second item", 690, 35), line("3. third item", 680, 35)];
    const out = joinProse([...items, ...BOX.map((t, i) => line(t, 660 - i * 10, 4)), ...BOX.map((t, i) => line(t, 590 - i * 10, 4)), ...BOX.map((t, i) => line(t, 520 - i * 10, 4))]).split("\n\n");
    expect(out.slice(0, 3)).toEqual(["1. first item", "2. second item", "3. third item"]);
  });
});
