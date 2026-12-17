import { renderToStaticMarkup } from "react-dom/server";
import { describe, expect, it } from "vitest";
import { UNREADABLE_GLYPH } from "@/lib/text/unreadable";
import { readingQualityLine, readingQualityParts, scanNotice, SCAN_NOTICE_BASE } from "./reading-quality";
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
    // Ruling 17 (round 4): `messy` holds an equation with no box, so "Equations are shown as pictures" is no longer
    // true of it; the notice says some could not be cut out (no "see Original pages" until that view is on the page).
    expect(html).toContain("Scanned copy: the text was read by old OCR software and may contain mistakes. Some equations could not be cut out of the page.");
    expect(html).not.toContain("Equations are shown as pictures");
    expect(html).not.toContain("Original pages");
    expect(html).toContain("Scanned copy · 3 equations shown as pictures · 12 characters unreadable");
  });

  const scan = (equations?: object[]) => ({ textQuality: { ocrLayer: true }, body: [{ paragraphs: ["x"], ...(equations ? { equations } : {}) }] });
  const placed = { page: 1, box: [0, 0, 1, 1] };

  it("says equations are shown as pictures only when every equation has a picture (ruling 17)", () => {
    const notice = scanNotice(scan([placed, placed]));
    expect(notice).toContain("Equations are shown as pictures.");
    expect(notice).not.toContain("could not be cut out");
  });

  it("says some could not be cut out when any has no picture, pointing to Original pages only where offered (ruling 17)", () => {
    expect(scanNotice(scan([placed, { text: "x" }]))).toBe(`${SCAN_NOTICE_BASE} Some equations could not be cut out of the page.`);
    expect(scanNotice(scan([{ text: "x" }]), true)).toBe(`${SCAN_NOTICE_BASE} Some equations could not be cut out of the page; see Original pages.`);
    expect(scanNotice(scan([placed, { text: "x" }]))).not.toContain("shown as pictures");
  });

  it("says nothing about equations when the paper has none (ruling 17)", () => {
    expect(scanNotice(scan())).toBe(SCAN_NOTICE_BASE);
    expect(scanNotice(scan([]))).toBe(SCAN_NOTICE_BASE);
  });

  it("the quiet line counts only equations that really have a picture (ruling 17)", () => {
    expect(readingQualityParts(scan([placed, { text: "x" }, { page: 2 }]))).toEqual(["Scanned copy", "1 equation shown as a picture"]);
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
