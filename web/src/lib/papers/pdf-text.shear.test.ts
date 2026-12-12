import { describe, expect, it } from "vitest";
import { minimalPdf } from "./minimal-pdf.test-helper";
import { readPages } from "./pdf-text";

// 1-B2-04: the sideways-text filter must drop a ROTATED item (an arXiv stamp
// down the margin) but keep a merely SHEARED one (synthesized italic).
describe("readPages — sheared versus rotated items (1-B2-04)", () => {
  it("keeps a sheared item and drops a rotated one", async () => {
    const bytes = minimalPdf([
      [
        ["Plain line of text", 72, 100, 11],
        ["3.2.", 72, 130, 11, false, [1, 0, 0.35, 1]],
        ["arXiv:2401.12345v2 sideways", 30, 400, 20, false, [0, 1, -1, 0]],
      ],
    ]);
    const [page] = await readPages(bytes);
    const texts = page.items.map((i) => i.str.trim()).filter(Boolean);
    expect(texts).toContain("Plain line of text");
    expect(texts).toContain("3.2.");
    expect(texts.some((t) => t.includes("arXiv"))).toBe(false);
  });
});
