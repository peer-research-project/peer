// PDF garbled text, E1 — "Original pages": a control beside "Book view" that shows the PDF's pages as lazy
// images with their numbers; absent where the reading has no PDF pages. (No browser here: the control is tested
// as markup, the open panel directly.)
import { renderToStaticMarkup } from "react-dom/server";
import { describe, expect, it } from "vitest";
import { ORIGINAL_PAGES_ID, OriginalPages, OriginalPagesPanel, pageImageUrl } from "./original-pages";

describe("Original pages", () => {
  it("is a button labelled 'Original pages' for a reading built from a PDF, with the panel closed", () => {
    const html = renderToStaticMarkup(<OriginalPages reading={{ originalPages: { paperId: "upload:abc", pageCount: 3 } }} />);
    expect(html).toContain("Original pages");
    expect(html).toContain(`aria-controls="${ORIGINAL_PAGES_ID}"`);
    expect(html).toContain('aria-expanded="false"');
    expect(html).not.toContain("<img");
  });

  it.each([
    ["no PDF pages (an HTML paper or no full text)", { originalPages: undefined }],
    ["a PDF with no pages", { originalPages: { paperId: "upload:abc", pageCount: 0 } }],
    ["no reading yet", null],
  ])("draws nothing for %s", (_n, reading) => {
    expect(renderToStaticMarkup(<OriginalPages reading={reading} />)).toBe("");
  });

  it("the open panel holds one lazy image per page, in order, each with its number and the upload's route", () => {
    const html = renderToStaticMarkup(<OriginalPagesPanel paperId="upload:abc" pageCount={3} onClose={() => {}} />);
    expect(html).toContain(`id="${ORIGINAL_PAGES_ID}"`);
    expect(html.match(/<img /g)).toHaveLength(3);
    expect(html.match(/loading="lazy"/g)).toHaveLength(3);
    for (const n of [1, 2, 3]) {
      expect(html).toContain(`src="/api/papers/upload%3Aabc/page-image?page=${n}"`);
      expect(html).toContain(`Page ${n}</figcaption>`);
    }
    expect(html.indexOf("page=1")).toBeLessThan(html.indexOf("page=2"));
    expect(html).toContain("Close");
  });

  it("builds the route address with the id encoded", () => {
    expect(pageImageUrl("arxiv:2610.00001", 12)).toBe("/api/papers/arxiv%3A2610.00001/page-image?page=12");
  });
});
