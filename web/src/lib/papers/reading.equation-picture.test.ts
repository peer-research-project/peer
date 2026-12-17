// PDF garbled text, G3 item 3 (continued) — the reading hands each PDF equation that has a page and box the route
// of its picture, and marks an OCR layer's equations; an HTML paper's equations are left as they are.
import { describe, expect, it } from "vitest";
import { blockMarker } from "@/lib/text/math";
import type { Paper } from "@/types";
import type { ExtractedDocument } from "./html-text";
import type { FullTextResult } from "./full-text";
import normalPaperJson from "./__fixtures__/abstract-normal-W7204479535.paper.json";
import { buildReading, pdfEquationUrl, placeEquationPictures, type ReadingSection } from "./reading";

const section = (equations: ReadingSection["equations"]): ReadingSection => ({ id: "s1", heading: "H", canonical: "introduction", paragraphs: ["p"], equations } as ReadingSection);

describe("pdfEquationUrl", () => {
  it("names the equation-image route with the page and the rounded box, and encodes the id", () => {
    const url = pdfEquationUrl("upload:abc", 4, [72.123456, 500, 300.5, 560]);
    expect(url).toMatch(/^\/api\/papers\/upload%3Aabc\/equation-image\?page=4&box=72\.12,500,300\.5,560&v=/);
  });
});

describe("placeEquationPictures", () => {
  it("gives a PDF equation with a place its picture route, and leaves one without alone", () => {
    const out = placeEquationPictures(
      [section([{ text: "J=A", page: 4, box: [1, 2, 30, 40], after: 0 }, { text: "x", after: 0 }])],
      { paperId: "arxiv:2610.00001" },
      false,
    );
    expect(out[0].equations![0].imageUrl).toContain("/api/papers/arxiv%3A2610.00001/equation-image?page=4&box=1,2,30,40");
    expect(out[0].equations![1].imageUrl).toBeUndefined();
    expect(out[0].equations![0].ocrText).toBeUndefined();
  });

  it("marks every equation of an OCR layer, placed or not", () => {
    const out = placeEquationPictures([section([{ text: "x", after: 0 }])], { paperId: "upload:abc" }, true);
    expect(out[0].equations![0].ocrText).toBe(true);
    expect(out[0].equations![0].imageUrl).toBeUndefined();
  });

  it("is a no-op for a source that is not a PDF", () => {
    const sections = [section([{ latex: "a+b", page: 4, box: [1, 2, 30, 40], after: 0 }])];
    expect(placeEquationPictures(sections, null, true)).toBe(sections);
  });
});

describe("buildReading — the equations of a PDF", () => {
  const paper = { ...(normalPaperJson as unknown as Paper), id: "upload:0123456789abcdef" } as Paper;
  const readingOf = (source: "pdf" | "ar5iv", textQuality?: ExtractedDocument["textQuality"], forPaper: Paper = paper) => {
    const doc: ExtractedDocument = {
      sections: [{ id: "s0", heading: "1 Results", canonical: "results", text: `The rate follows an Arrhenius law here.\n\n${blockMarker(0)}\n\nWhere the barrier is set by the surface energy.` }],
      figureCaptions: [],
      equations: [{ text: "J=AJ exp -", number: "(3)", page: 4, box: [72, 500, 300, 560] }],
      source,
      pageCount: 6,
      ...(textQuality ? { textQuality } : {}),
    };
    const fullText = { status: "ok", doc, sourceLink: { url: "https://x/y.pdf", kind: "pdf", label: "upload", rank: 0 }, attempts: [] } as unknown as FullTextResult;
    return buildReading(forPaper, fullText, new Date("2026-09-06T12:00:00.000Z"));
  };

  it("hands a placed PDF equation its picture route, keeping page, box and number", () => {
    const equation = readingOf("pdf").body[0].equations![0];
    expect(equation).toMatchObject({ number: "(3)", page: 4, box: [72, 500, 300, 560] });
    expect(equation.imageUrl).toContain("/api/papers/upload%3A0123456789abcdef/equation-image?page=4&box=72,500,300,560");
    expect(equation.ocrText).toBeUndefined();
  });

  it("marks the equations of an OCR layer", () => {
    expect(readingOf("pdf", { ocrLayer: true }).body[0].equations![0].ocrText).toBe(true);
  });

  it("offers no picture route for a source that is not a PDF", () => {
    expect(readingOf("ar5iv").body[0].equations![0].imageUrl).toBeUndefined();
  });

  it("E1: says which PDF's pages the reader can draw, and how many; nothing for a source that is not a PDF", () => {
    expect(readingOf("pdf").originalPages).toEqual({ paperId: "upload:0123456789abcdef", pageCount: 6 });
    expect(readingOf("ar5iv").originalPages).toBeUndefined();
  });

  it("ruling 14: a public paper's reading has no originalPages, even from a PDF; an upload-sourced supplement has", () => {
    const publicPaper = { ...paper, id: "arxiv:2610.00001" } as Paper;
    expect(readingOf("pdf", undefined, publicPaper).originalPages).toBeUndefined();
    expect(readingOf("pdf", undefined, { ...paper, id: "upload:ZZZ" } as Paper).originalPages).toBeUndefined();
    const doc: ExtractedDocument = { sections: [{ id: "s0", heading: "1 R", canonical: "results", text: "Some words to read here for sure." }], figureCaptions: [], source: "pdf", pageCount: 4 };
    const full = { status: "ok", doc, sourceLink: { url: "u", kind: "pdf", label: "upload", rank: 0 }, attempts: [] } as unknown as FullTextResult;
    const supplement = buildReading(publicPaper, full, new Date("2026-09-06T12:00:00.000Z"), { figuresFrom: "upload:0123456789abcdef" });
    expect(supplement.originalPages).toEqual({ paperId: "upload:0123456789abcdef", pageCount: 4 });
  });
});
