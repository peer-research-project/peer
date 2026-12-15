// Round 7 (ruling 30, item 3) — a box given in raw PDF user space lands on the right region when the visible page
// (CropBox) or the MediaBox is offset from the origin. Every PDF is invented.
import { describe, expect, it } from "vitest";
import { figurePdf, pngInfo, type FigurePage } from "./figure-pdf.test-helper";
import { cutPdfPage, renderPdfRegion, renderPdfPage } from "./pdf-engine";

// A black bar 120 x 30 at raw user-space x 300..420, y 500..530 — far from both origins.
const BAR = "0 g 300 500 120 30 re f";
const BAR_BOX: [number, number, number, number] = [290, 490, 430, 540];

/** The mean darkness of a PNG's pixels is not readable here; the trimmed size is the proof (ink 120 x 30 + padding). */
const sizeOf = (png: Uint8Array) => pngInfo(Buffer.from(png));

describe("renderPdfRegion on an offset page", () => {
  const offsets: Record<string, FigurePage> = {
    "a CropBox inside the MediaBox": { size: [612, 792], cropBox: [78, 88, 534, 704] },
    "a MediaBox whose origin is not 0, 0": { size: [440, 666], mediaBox: [78, 88, 518, 754] },
    "both, the CropBox inside an offset MediaBox": {
      size: [440, 666],
      mediaBox: [78, 88, 518, 754],
      cropBox: [100, 100, 500, 700],
    },
  };
  for (const [name, page] of Object.entries(offsets)) {
    it(`draws the region the box names on ${name}`, async () => {
      const pdf = figurePdf([{ ...page, drawingOps: [BAR] }]);
      const out = await renderPdfRegion(pdf, 1, BAR_BOX, { scale: 2 });
      expect(out).not.toBeNull();
      expect(sizeOf(out!.png).signature).toBe(true);
      // Trimmed to the bar plus the padding, so the box found it and nothing else of the page.
      expect(out!.width).toBeGreaterThan(120 * 2);
      expect(out!.width).toBeLessThan(150 * 2);
      expect(out!.height).toBeGreaterThan(30 * 2);
      expect(out!.height).toBeLessThan(60 * 2);
      // The same numbers moved by the page's offset name blank paper: raw user space, not page space.
      const [ox, oy] = (page.cropBox ?? page.mediaBox ?? [0, 0]).slice(0, 2);
      const shifted: [number, number, number, number] = [BAR_BOX[0] + ox, BAR_BOX[1] + oy, BAR_BOX[2] + ox, BAR_BOX[3] + oy];
      expect(await renderPdfRegion(pdf, 1, shifted)).toBeNull();
    });
  }

  it("draws the same region from the page's own file (the one cutPdfPage makes)", async () => {
    const pdf = figurePdf([{}, { size: [612, 792], cropBox: [78, 88, 534, 704], drawingOps: [BAR] }]);
    const whole = await renderPdfRegion(pdf, 2, BAR_BOX, { scale: 2 });
    const cut = await cutPdfPage(pdf, 2);
    expect(whole).not.toBeNull();
    expect(cut).not.toBeNull();
    const fromCut = await renderPdfRegion(cut!, 1, BAR_BOX, { scale: 2 });
    expect(fromCut).not.toBeNull();
    expect([fromCut!.width, fromCut!.height]).toEqual([whole!.width, whole!.height]);
  });

  it("is the visible page, offset or not, that renderPdfPage draws", async () => {
    const out = await renderPdfPage(figurePdf([{ size: [612, 792], cropBox: [78, 88, 534, 704] }]), 1, { scale: 1 });
    expect([out!.width, out!.height]).toEqual([456, 616]);
  });
});
