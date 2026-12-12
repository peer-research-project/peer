import { renderToStaticMarkup } from "react-dom/server";
import { describe, expect, it } from "vitest";
import { UNREADABLE_GLYPH } from "@/lib/text/unreadable";
import { readingQualityLine, readingQualityParts } from "./reading-quality";
import { ReadingQuality } from "@/components/reader/reading-quality";
import { buildReading } from "./reading";

const clean = { body: [{ paragraphs: ["A clean paragraph."] }] };
const messy = {
  textQuality: { ocrLayer: true, unmappedGlyphs: 12 },
  body: [
    {
      paragraphs: [`One ${UNREADABLE_GLYPH} and another ${UNREADABLE_GLYPH}.`],
      equations: [
        { page: 3, box: [1, 2, 3, 4] },
        { page: 3, box: [5, 6, 7, 8] },
        { page: 4, box: [1, 2, 3, 4] },
        { text: "an equation shown as text" },
      ],
    },
  ],
};

describe("the reading-quality line (E3)", () => {
  it("says nothing for a clean paper", () => {
    expect(readingQualityParts(clean)).toEqual([]);
    expect(readingQualityLine(clean)).toBe("");
    expect(readingQualityLine(null)).toBe("");
    expect(renderToStaticMarkup(<ReadingQuality reading={clean} />)).toBe("");
  });

  it("counts a scan, equations shown as pictures (page and box), and unreadable characters", () => {
    expect(readingQualityLine(messy)).toBe("Scanned copy · 3 equations shown as pictures · 12 characters unreadable");
  });

  it("counts the visible markers in the body when the extractor gave no number, and uses singular words for one", () => {
    expect(readingQualityLine({ body: [{ paragraphs: [`x ${UNREADABLE_GLYPH}`], equations: [{ page: 1, box: [0, 0, 1, 1] }] }] })).toBe(
      "1 equation shown as a picture · 1 character unreadable",
    );
  });

  it("is a scan with nothing else to count: just Scanned copy", () => {
    expect(readingQualityLine({ textQuality: { ocrLayer: true }, body: [] })).toBe("Scanned copy");
  });
});

describe("the scan notice (M7)", () => {
  it("is shown for a scan, in the words of the plan, and with no link until the Original pages view is on the page", () => {
    const html = renderToStaticMarkup(<ReadingQuality reading={messy} />);
    expect(html).toContain("Scanned copy: the text was read by old OCR software and may contain mistakes. Equations are shown as pictures.");
    expect(html).not.toContain("Original pages");
    expect(html).toContain("Scanned copy · 3 equations shown as pictures · 12 characters unreadable");
  });

  it("is not shown for clean text, even with unreadable characters (that is the quiet line's job)", () => {
    const html = renderToStaticMarkup(<ReadingQuality reading={{ textQuality: { unmappedGlyphs: 2 }, body: [] }} />);
    expect(html).not.toContain("old OCR software");
    expect(html).toContain("2 characters unreadable");
  });
});

describe("the reading carries the extractor's text quality", () => {
  it("copies it from the document, and has none for a clean one", () => {
    const paper = { id: "upload:0123456789abcdef", title: "T", authors: [], relevanceReason: "", venue: "", source: "other", summaryExperimentKeywords: [], isSaved: false } as never;
    const doc = (extra: object) => ({ status: "ok", attempts: [], doc: { sections: [{ id: "s0", heading: "Results", canonical: "results", text: "The rate rose with the current in every run." }], figureCaptions: [], source: "pdf", ...extra } }) as never;
    expect(buildReading(paper, doc({ textQuality: { ocrLayer: true } })).textQuality).toEqual({ ocrLayer: true });
    expect(buildReading(paper, doc({})).textQuality).toBeUndefined();
  });
});
