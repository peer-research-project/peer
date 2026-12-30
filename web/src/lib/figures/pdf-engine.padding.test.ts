// What the 10 pt of padding round a figure may not show: a slice of the text or of the page rule beside it; and the one line it is widened for, the figure's own
// rotated axis title. The clip is read from the size of the cut (2.8 px a point). Every PDF is invented and built here.
import { describe, expect, it } from "vitest";
import { figurePdf, type FigurePage, type Shape, type TextRun } from "./figure-pdf.test-helper";
import { extractPdfFigures } from "./pdf-engine";

const SCALE = 2.8;
const PAGE_HEIGHT = 792;
/** [100, 150, 300, 350] with a typed caption outside the padding: the clip is [90, 140, 310, 360] with nothing beside the picture. */
const RASTER: Shape = { kind: "image", x: 100, top: 150, w: 200, h: 200 };
const CAPTION: TextRun = ["Figure 1. An invented raster.", 100, 362 + 1.0744 * 9, 9];
/** Over 60 characters: body text. */
const BODY = "Invented body text set beside the picture, line after line of it, all prose.";

async function clipOf(page: FigurePage, left = 0) {
  const { figures } = await extractPdfFigures(figurePdf([{ ...page, text: [CAPTION, ...(page.text ?? [])], shapes: [RASTER, ...(page.shapes ?? [])] }]), { maxPages: 24, maxFigures: 12, measureOnly: true });
  expect(figures).toHaveLength(1);
  expect(figures[0].box).toEqual([100 - left, 150, 300 - left, 350]);
  return { width: figures[0].width / SCALE, height: figures[0].height / SCALE };
}
/** The cut's edges are rounded outward to whole pixels: up to two more than the clip. */
const near = (actual: number, expected: number) => expect(actual - expected, `${actual} for ${expected}`).toSatisfy((over: number) => over > -0.01 && over < 0.75);

/** 9 pt text reading upwards: its box is [x − 9.67, x + 2.69] across, and starts at `bottom` from the page's top. */
const rotated = (text: string, x: number, bottom: number) => `BT /F1 9 Tf 0 1 -1 0 ${x} ${PAGE_HEIGHT - bottom} Tm (${text}) Tj ET`;
/** Boxes [80.64, 93] and [307, 319.36]: the padding holds 3 pt of either, under half. */
const LEFT_TITLE = rotated("Invented voltage", 90.31, 300);
const RIGHT_TITLE = rotated("Invented voltage", 316.67, 300);

describe("the padding shows no slice of what stands beside a figure", () => {
  it("keeps its 10 pt with nothing there", async () => {
    const clip = await clipOf({});
    near(clip.width, 220);
    near(clip.height, 220);
  });

  it("ends 1.5 pt short of body text beside the picture", async () => {
    near((await clipOf({ text: [[BODY, 306, 200, 9], [BODY, 306, 213, 9]] })).width, 304.5 - 90);
  });

  it("ends short of body text even where it would show most of a line", async () => {
    // The line's box is [138, 146.2], 6 pt text over the picture: 6.2 of its 8.2 pt are inside the padding.
    near((await clipOf({ text: [[BODY, 100, 138 + 1.0744 * 6, 6]] })).height, 360 - 146.7);
  });

  it("ends short of a short line it would show less than half of", async () => {
    near((await clipOf({ text: [["Invented label", 307, 200, 9]] })).width, 305.5 - 90);
  });

  it("keeps a label that stands mostly inside it", async () => {
    // 5.6 pt wide from x 307: 3 of them are inside the padding.
    near((await clipOf({ text: [["ab", 307, 200, 5]] })).width, 220);
  });

  it("ends a point under a rule that runs past it, and keeps a shorter one, the figure's own", async () => {
    const rule = (x1: number, x2: number): Shape => ({ kind: "line", x1, top1: 143, x2, top2: 143 });
    near((await clipOf({ shapes: [rule(50, 560)] })).height, 360 - 144);
    near((await clipOf({ shapes: [rule(120, 280)] })).height, 220);
  });
});

describe("a rotated axis title the padding would slice is shown whole", () => {
  it("at the left and at the right", async () => {
    near((await clipOf({ drawingOps: [LEFT_TITLE] })).width, 310 - 79.64);
    near((await clipOf({ drawingOps: [RIGHT_TITLE] })).width, 320.36 - 90);
    near((await clipOf({ drawingOps: [LEFT_TITLE, RIGHT_TITLE] })).width, 320.36 - 79.64);
  });

  it("and stays whole beside a short line the wider clip slices", async () => {
    near((await clipOf({ text: [["Invented label", 30, 200, 9]], drawingOps: [LEFT_TITLE] })).width, 310 - 79.64);
  });

  it("never past the page's edge", async () => {
    // The page starts at x 81, inside the title's box; the box is told from the page's own edge.
    near((await clipOf({ cropBox: [81, 0, 612, 792], drawingOps: [LEFT_TITLE] }, 81)).width, 310 - 81);
  });

  it("not across body text, nor across a rule down the page: it is a slice there, as before", async () => {
    near((await clipOf({ text: [[BODY, 318, 340, 9]], drawingOps: [RIGHT_TITLE] })).width, 305.5 - 90);
    near((await clipOf({ shapes: [{ kind: "line", x1: 318, top1: 60, x2: 318, top2: 700 }], drawingOps: [RIGHT_TITLE] })).width, 305.5 - 90);
  });

  it("not for a line that runs past the figure's height, a mark of two letters, or body text set on its side", async () => {
    near((await clipOf({ drawingOps: [rotated("Invented voltage", 316.67, 380)] })).width, 305.5 - 90);
    near((await clipOf({ drawingOps: [rotated("ab", 316.67, 300).replace("Tf", "Tf 200 Tz")] })).width, 305.5 - 90);
    near((await clipOf({ drawingOps: [rotated("Invented notice in the margin of the page, set on its side, xx", 316.67, 345)] })).width, 305.5 - 90);
  });
});
