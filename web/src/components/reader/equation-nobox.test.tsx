// Ruling 19 (round 4): a PDF equation with no box never draws its text as the equation. Garbled text is hidden
// entirely; clean text sits in a collapsed "Text layer (may be wrong)". HTML/TeX equations are unchanged.
import { renderToStaticMarkup } from "react-dom/server";
import { describe, expect, it } from "vitest";
import type { ReadingEquation } from "@/lib/papers/reading";
import { Equation, PictureEquationView } from "./math";
import { isTextOnlyEquation } from "./equation-picture";

const nobox = (text: string | undefined, extra: Partial<ReadingEquation> = {}): ReadingEquation => ({ text, number: "(7)", after: 0, ...extra });
const draw = (equation: ReadingEquation) => renderToStaticMarkup(<Equation equation={equation} />);

describe("a PDF equation with no box (ruling 19)", () => {
  it.each([
    ["a control character", "J = A\u001d exp"],
    ["a replacement character", "J = \ufffd exp"],
  ])("with %s: says picture not available and draws none of the text", (_n, text) => {
    const html = draw(nobox(text));
    expect(html).toContain("Equation (7): picture not available");
    expect(html).not.toContain("reader-equation-formula");
    expect(html).not.toContain("reader-equation-plain");
    expect(html).not.toContain("<details");
    expect(html).not.toContain("Copy image");
    expect(html).not.toContain("exp");
  });

  it("an OCR layer's text is never the equation: the line, and the text only collapsed as OCR", () => {
    const html = draw(nobox("J = A exp", { ocrText: true }));
    expect(html).toContain("Equation (7): picture not available");
    expect(html).not.toContain("reader-equation-formula");
    expect(html).toContain("<details");
    expect(html).not.toContain("<details open");
    expect(html).toContain("Text layer (OCR, may be wrong)");
  });

  it("clean text: kept, but only as the collapsed text layer (may be wrong), never as the equation", () => {
    const html = draw(nobox("J = A exp"));
    expect(html).toContain("Equation (7): picture not available");
    expect(html).toContain("Text layer (may be wrong)");
    expect(html).toContain("J = A exp");
    expect(html).not.toContain("reader-equation-formula");
    expect(html).not.toContain("<details open");
  });

  it("no text at all: still the line, nothing drawn", () => {
    const html = draw(nobox(undefined, { number: undefined }));
    expect(html).toContain("Equation: picture not available");
  });

  it("points to Original pages when the paper offers them, and not otherwise", () => {
    const eq = nobox("J = A\u001d");
    const view = (originalPages: boolean) =>
      renderToStaticMarkup(<PictureEquationView equation={eq} failed status="" copying={false} onFail={() => {}} onCopyText={() => {}} onCopyImage={() => {}} originalPages={originalPages} />);
    expect(view(true)).toContain('href="#original-pages"');
    expect(view(true)).toContain("Original pages");
    expect(view(false)).not.toContain("Original pages");
  });

  it("HTML and TeX equations are unchanged: TeX is drawn, TeX-like text is drawn", () => {
    expect(isTextOnlyEquation({ latex: String.raw`\frac{1}{2}` })).toBe(false);
    expect(isTextOnlyEquation({ text: String.raw`\alpha + \beta` })).toBe(false);
    // Ruling 25 (round 5, A4 N6): a leading "$" in a PDF's text is no longer taken for TeX (it used to be: `$x=1$` was false here).
    expect(isTextOnlyEquation({ text: "x", imageUrl: "/u" })).toBe(false);
    expect(isTextOnlyEquation({ text: "J = A" })).toBe(true);
    const html = draw({ latex: String.raw`x = \frac{1}{2}`, number: "(1)", after: 0 });
    expect(html).toContain("reader-equation-formula");
    expect(html).not.toContain("picture not available");
  });
});

// Ruling 25 (round 5, A4 N6): a no-box PDF equation whose text starts with "$" is the honest no-box view, never KaTeX.
describe("a no-box PDF equation whose text starts with a dollar sign (ruling 25)", () => {
  it.each(["$x=1$", "  $$J = A exp$$", "$12.50 per sample"])("%s: picture not available, text only collapsed, nothing drawn as the equation", (text) => {
    expect(isTextOnlyEquation({ text })).toBe(true);
    const html = draw(nobox(text));
    expect(html).toContain("Equation (7): picture not available");
    expect(html).not.toContain("reader-equation-formula");
    expect(html).not.toContain("katex");
    expect(html).toContain("Text layer (may be wrong)");
  });

  it("an HTML paper's TeX is unchanged: latex with a dollar sign inside is still drawn", () => {
    expect(isTextOnlyEquation({ latex: "$x=1$", text: "$x=1$" })).toBe(false);
    const html = draw({ latex: "x = \\frac{1}{2}", number: "(1)", after: 0 });
    expect(html).toContain("reader-equation-formula");
  });
});
