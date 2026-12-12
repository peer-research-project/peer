// G3 item 1 — a box or a whole page of a PDF as a picture (the equation picture and the Original pages view).
// Every PDF is invented (figure-pdf.test-helper); no paper is read.
import { describe, expect, it } from "vitest";
import { figurePdf, pngInfo } from "./figure-pdf.test-helper";
import { renderPdfPage, renderPdfRegion, REGION_TRIM_PADDING } from "./pdf-engine";

// US Letter, 612 x 792. A black-outlined rectangle 100 x 50 whose top edge is 200 pt from the page top.
const PDF = figurePdf([{ shapes: [{ kind: "rect", x: 100, top: 200, w: 100, h: 50, fill: [0, 0, 0] }] }, {}]);
// The same rectangle in PDF user space (y up): from 792-250 to 792-200.
const RECT_BOX: [number, number, number, number] = [100, 542, 200, 592];

describe("renderPdfRegion", () => {
  it("draws a box as a PNG and trims the blank margin around the ink", async () => {
    const loose: [number, number, number, number] = [60, 500, 260, 640]; // 200 x 140 pt holding a 100 x 50 mark
    const out = await renderPdfRegion(PDF, 1, loose, { scale: 2 });
    expect(out).not.toBeNull();
    const info = pngInfo(Buffer.from(out!.png));
    expect(info.width).toBe(out!.width);
    // Trimmed to the mark plus the padding on each side, at 2 px/pt — not the 400 x 280 the box would give.
    const expectedW = (100 + 2 * REGION_TRIM_PADDING) * 2;
    const expectedH = (50 + 2 * REGION_TRIM_PADDING) * 2;
    expect(Math.abs(out!.width - expectedW)).toBeLessThanOrEqual(6);
    expect(Math.abs(out!.height - expectedH)).toBeLessThanOrEqual(6);
  });

  it("keeps the whole box when trim is off", async () => {
    const out = await renderPdfRegion(PDF, 1, [60, 500, 260, 640], { scale: 2, trim: false });
    expect(out!.width).toBe(400);
    expect(out!.height).toBe(280);
  });

  it("reads the box in PDF user space (y up): the mark's mirror image on the page holds nothing", async () => {
    // The same numbers measured from the top land on blank paper.
    expect(await renderPdfRegion(PDF, 1, [100, 200, 200, 250])).toBeNull();
    expect(await renderPdfRegion(PDF, 1, RECT_BOX)).not.toBeNull();
  });

  it("is null for a blank page, a missing page, a bad box, a box larger than a page and a half, and non-PDF bytes", async () => {
    expect(await renderPdfRegion(PDF, 2, RECT_BOX)).toBeNull();
    expect(await renderPdfRegion(PDF, 3, RECT_BOX)).toBeNull();
    expect(await renderPdfRegion(PDF, 0, RECT_BOX)).toBeNull();
    expect(await renderPdfRegion(PDF, 1, [Number.NaN, 0, 10, 10])).toBeNull();
    expect(await renderPdfRegion(PDF, 1, [0, 0, 10] as unknown as [number, number, number, number])).toBeNull();
    expect(await renderPdfRegion(PDF, 1, [-5000, -5000, 5000, 5000])).toBeNull();
    expect(await renderPdfRegion(new Uint8Array([1, 2, 3]), 1, RECT_BOX)).toBeNull();
  });
});

describe("renderPdfPage", () => {
  it("draws the whole page at the asked scale", async () => {
    const out = await renderPdfPage(PDF, 1, { scale: 1 });
    expect(out).not.toBeNull();
    expect(out!.width).toBe(612);
    expect(out!.height).toBe(792);
  });
  it("is null for a page that is not there", async () => {
    expect(await renderPdfPage(PDF, 5)).toBeNull();
  });
});
