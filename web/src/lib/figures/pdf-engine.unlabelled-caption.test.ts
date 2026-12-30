// A picture with no "Figure N" caption used to take the nearest line of text as its caption, whatever the line was: a sentence of the abstract wrapped
// around a graphical abstract, a download notice, a lone asterisk. The nearest line is a caption only when the page prints a figure label with it; any
// other picture has none, and its clip still stops short of that line. Every PDF is invented and built here.
import { describe, expect, it } from "vitest";
import { figurePdf, type Shape, type TextRun } from "./figure-pdf.test-helper";
import { FIGURE_EXTRACTION_REVISION } from "./figure-revision";
import { extractPdfFigures } from "./pdf-engine";

const SCALE = 2.8;
/** [100, 150, 300, 350], and lines of 9 pt text whose boxes start `gap` under it (12.4 pt tall). */
const RASTER: Shape = { kind: "image", x: 100, top: 150, w: 200, h: 200 };
const under = (text: string, gap: number, x = 100): TextRun => [text, x, 350 + gap + 1.0744 * 9, 9];

async function onlyFigure(text: TextRun[]) {
  const { figures } = await extractPdfFigures(figurePdf([{ text, shapes: [RASTER] }]), { maxPages: 24, maxFigures: 12, measureOnly: true });
  expect(figures).toHaveLength(1);
  expect(figures[0].box).toEqual([100, 150, 300, 350]);
  return figures[0];
}

describe("a picture whose nearest line carries no figure label has no caption", () => {
  it.each([
    "invented words of an abstract that wraps around the picture and goes on",
    "*",
    "Downloaded from an invented library on a day that never was",
    "figure at 3 volts in the invented cell",
    "Table salt was added to the invented bath",
    "Figure inspired by an invented device",
  ])("%s", async (line) => {
    expect((await onlyFigure([under(line, 12)])).caption).toBe("");
  });

  it("still ends the clip short of that line, even where the padding would show most of it", async () => {
    // 2 pt under the picture the 10 pt padding would hold 8 of the line's 12.4 pt; the clip ends at 351.5 instead.
    const figure = await onlyFigure([under("An invented line that is not a caption.", 2)]);
    expect(figure.caption).toBe("");
    expect(Math.abs(figure.height - (351.5 - 140) * SCALE)).toBeLessThanOrEqual(1);
  });

  it("takes no label from another block of the page", async () => {
    const figure = await onlyFigure([["Scheme 1", 100, 700, 9], under("An invented line that is not a caption.", 12)]);
    expect(figure.caption).toBe("");
  });
});

describe("a line with a printed label the typed pattern does not read stays the caption", () => {
  it.each([
    "Figure S1. An invented device.",
    "F I G U R E 1 An invented device.",
    "Scheme IV. An invented reaction.",
    "Fig. A-1. An invented appendix.",
    "Abb. 2. Ein erfundenes Bild.",
    "Supplementary Figure 3b. An invented map.",
  ])("%s", async (line) => {
    expect((await onlyFigure([under(line, 12)])).caption).toBe(line);
  });

  it("reads a label that stands alone on the row, to the left of the words", async () => {
    // The gap makes them two lines of one block: the label hangs in the margin, the words stand under the picture.
    const words = under("Illustration of an invented device.", 12);
    expect((await onlyFigure([under("Scheme 1", 12, 50), words])).caption).toBe("Illustration of an invented device.");
    expect((await onlyFigure([under("See note", 12, 50), words])).caption).toBe("");
  });
});

it("regenerates every kept cut: the revision moved with the rule", () => {
  expect(Number(FIGURE_EXTRACTION_REVISION)).toBeGreaterThanOrEqual(12);
});
