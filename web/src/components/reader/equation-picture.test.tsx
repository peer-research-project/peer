// PDF garbled text, G3 item 4 — a PDF equation with a place on its page is shown as the picture cut from the page;
// the PDF's text is never the equation. (No browser in this repo's tests: the view is presentational and tested as
// markup, and the helpers are pure.)
import { renderToStaticMarkup } from "react-dom/server";
import { describe, expect, it, vi } from "vitest";
import type { ReadingEquation } from "@/lib/papers/reading";
import { Equation, PictureEquationView } from "./math";
import { equationName, fetchEquationPicture, textLayerGarbled, textLayerLabel } from "./equation-picture";

const URL_ = "/api/papers/upload%3Aabc/equation-image?page=4&box=72,500,300,560&v=1";
const picture: ReadingEquation = { text: "J=AJ exp -", number: "(3)", page: 4, box: [72, 500, 300, 560], imageUrl: URL_, after: 0 };
const view = (equation: ReadingEquation, failed = false) =>
  renderToStaticMarkup(<PictureEquationView equation={equation} failed={failed} status="" copying={false} onFail={() => {}} onCopyText={() => {}} onCopyImage={() => {}} />);

describe("a PDF equation with a picture", () => {
  it("shows the picture as the equation, lazily, with its name as the alt text", () => {
    const html = renderToStaticMarkup(<Equation equation={picture} />);
    expect(html).toContain(`<img`);
    expect(html).toContain(`src="${URL_.replace(/&/g, "&amp;")}"`);
    expect(html).toContain('loading="lazy"');
    expect(html).toContain('alt="Equation (3), page 4"');
    expect(html).toContain("Copy image");
    // The text is not drawn as the equation: it is only inside the collapsed layer.
    expect(html).not.toContain("reader-equation-formula");
    expect(html).not.toContain("<code class=\"reader-equation-plain\"></code>");
  });

  it("keeps the text in a collapsed 'Text layer (may be wrong)' for copy and search", () => {
    const html = view(picture);
    expect(html).toContain("<details");
    expect(html).not.toContain("<details open");
    expect(html).toContain("Text layer (may be wrong)");
    expect(html).toContain("J=AJ exp -");
    expect(html).toContain("Copy text");
  });

  it("labels the text of an OCR layer as OCR", () => {
    expect(view({ ...picture, ocrText: true })).toContain("Text layer (OCR, may be wrong)");
  });

  it.each([
    ["a control character", "J = A\u001d exp"],
    ["the unreadable marker", "J = A \u27e6?\u27e7 exp"],
    ["a replacement character", "J = \ufffd"],
  ])("hides a text with %s: it is not offered, even collapsed", (_n, text) => {
    const html = view({ ...picture, text });
    expect(html).toContain("<img");
    expect(html).not.toContain("<details");
    expect(html).not.toContain("Copy text");
    expect(html).not.toContain(text);
  });

  it("says 'picture not available' when the picture does not load, and never shows the garbled text as the equation", () => {
    const html = view({ ...picture, text: "J = A\u001d exp \u27e6?\u27e7" }, true);
    expect(html).toContain("Equation (3), page 4: picture not available");
    expect(html).not.toContain("<img");
    expect(html).not.toContain("Copy image");
    expect(html).not.toContain("\u001d");
    expect(html).not.toContain("<details");
  });

  it("names an equation with no number by its page only", () => {
    expect(equationName({ page: 7 })).toBe("Equation, page 7");
    expect(equationName({ number: "(12)", page: 7 })).toBe("Equation (12), page 7");
  });
});

describe("equations that are not pictures", () => {
  it("draws TeX from an HTML paper as before, even if it somehow carried a picture route", () => {
    const html = renderToStaticMarkup(<Equation equation={{ latex: String.raw`\frac{1}{2}`, imageUrl: URL_, after: 0 }} />);
    expect(html).toContain('class="katex"');
    expect(html).not.toContain("<img");
  });

  it("keeps a PDF equation with no place as it was: its printed line", () => {
    const html = renderToStaticMarkup(<Equation equation={{ text: "L = a + b", number: "(1)", after: 0 }} />);
    expect(html).toContain("reader-equation-plain");
    expect(html).toContain("L = a + b");
    expect(html).not.toContain("<img");
  });
});

describe("helpers", () => {
  it("textLayerGarbled / textLayerLabel", () => {
    expect(textLayerGarbled("a = b")).toBe(false);
    expect(textLayerGarbled("a\u001eb")).toBe(true);
    expect(textLayerGarbled(undefined)).toBe(false);
    expect(textLayerLabel({ text: "a = b" })).toBe("Text layer (may be wrong)");
    expect(textLayerLabel({ text: "a\u001eb" })).toBeNull();
    expect(textLayerLabel({})).toBeNull();
  });

  it("fetchEquationPicture returns the PNG the route answered, and refuses anything else", async () => {
    const ok = vi.fn(async () => new Response(new Blob([new Uint8Array([1, 2, 3])], { type: "image/png" }), { status: 200 })) as unknown as typeof fetch;
    const blob = await fetchEquationPicture(URL_, ok);
    expect(blob.type).toBe("image/png");
    expect(ok).toHaveBeenCalledWith(URL_, { credentials: "same-origin" });
    const gone = (async () => new Response("{}", { status: 404 })) as unknown as typeof fetch;
    await expect(fetchEquationPicture(URL_, gone)).rejects.toThrow(/not available/);
    const html = (async () => new Response("<p>", { status: 200, headers: { "Content-Type": "text/html" } })) as unknown as typeof fetch;
    await expect(fetchEquationPicture(URL_, html)).rejects.toThrow(/PNG/);
  });
});
