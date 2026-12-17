import { describe, expect, it } from "vitest";
import { UNREADABLE_GLYPH } from "@/lib/text/unreadable";
import { cffGlyphFacts, glyphFactsOf } from "./font-repair";
import { buildCff, unmappedFontPdf, type TestGlyph } from "./font-repair.test-helper";
import { isSpaceGlyphName, textOfGlyphName } from "./glyph-names";
import { extractPdfTextFromBytes, readPages } from "./pdf-text";

// Ruling 23 (round 5, A4 N2): a glyph pdf.js hands over as a SPACE although it has ink is put back, never dropped.
// Synthetic PDFs only (ruling 9). pdf.js drops a white-space glyph from the text it returns (it only moves along),
// so nothing of it is left in the text items; `readPageOps` finds it in the operator list and `FontRepair` puts it back.

const FF = String.fromCharCode(12); // the code of the bar and the infinity sign in the Elsevier math fonts
const frame = (body: Array<{ font: "A" | "B" | "H"; text: string; x: number; top: number; size?: number }>) => {
  const h = (text: string, top: number, size = 11) => ({ font: "H" as const, text, x: 72, top, size });
  return [
    h("Reading Papers With A Question In Mind", 80, 18),
    h("Abstract", 130, 14),
    h("We study how readers find the few sentences that answer their question.", 150),
    h("A map of the paper before reading shortens the search considerably.", 164),
    h("1 Introduction", 210),
    ...body,
    h("Every paper is a haystack and the reader is looking for a few needles in it.", 330),
    h("Without a map, the only strategy is to read everything from the first page.", 344),
  ];
};
const mark = (width: number, ink: boolean): TestGlyph[] => [{ code: 12, width, ink }];

async function read(pdf: Buffer) {
  const result = await extractPdfTextFromBytes(pdf);
  expect(result.ok).toBe(true);
  return { doc: result.doc!, text: result.doc!.sections.map((s) => s.text).join("\n") };
}

describe("glyphs handed over as spaces (ruling 23)", () => {
  // "is proportional to |h|." with the bars in the math font (DMathTwelve code 12, width 219: the vertical bar).
  const barRuns = frame([
    { font: "H", text: "The step rate is proportional to", x: 72, top: 240 },
    { font: "A", text: FF, x: 232, top: 240 },
    { font: "H", text: "h", x: 235, top: 240 },
    { font: "A", text: FF, x: 242, top: 240 },
    { font: "H", text: "for small values.", x: 250, top: 240 },
  ]);

  it("the absolute-value bars come back (table entry, font with no Unicode map)", async () => {
    const { doc, text } = await read(unmappedFontPdf({ name: "DMathTwelve", glyphs: mark(219, true) }, null, barRuns));
    expect(text).toMatch(/proportional to \|\s?h\s?\| for small values/);
    expect(doc.textQuality?.unmappedGlyphs).toBeUndefined();
  });

  it("the infinity sign of the same family comes back at its own width", async () => {
    const runs = frame([
      { font: "H", text: "The final speed v", x: 72, top: 240 },
      { font: "A", text: FF, x: 150, top: 240, size: 7 },
      { font: "H", text: "is reached late.", x: 160, top: 240 },
    ]);
    const { text } = await read(unmappedFontPdf({ name: "DMathFive", glyphs: mark(1000, true) }, null, runs));
    expect(text).toContain("∞");
    expect(text).not.toContain(UNREADABLE_GLYPH);
  });

  it("a glyph with ink and no verified reading becomes the marker, counted, not a space", async () => {
    const { doc, text } = await read(unmappedFontPdf({ name: "SomeOtherFont", glyphs: mark(500, true) }, null, barRuns));
    expect(text).toContain(`${UNREADABLE_GLYPH}`);
    expect(text).not.toMatch(/proportional to\s+h\s+for/);
    expect(doc.textQuality?.unmappedGlyphs).toBeGreaterThanOrEqual(2);
  });

  it("negative: a real space glyph (no outline) at the same code stays a space", async () => {
    const { doc, text } = await read(unmappedFontPdf({ name: "DMathTwelve", glyphs: mark(219, false) }, null, barRuns));
    expect(text).not.toContain("|");
    expect(text).not.toContain(UNREADABLE_GLYPH);
    expect(text).toMatch(/proportional to\s+h\s+for small values/);
    expect(doc.textQuality).toBeUndefined();
  });

  it("a mark standing inside a line of text is written into that line, not put on a row of its own", async () => {
    const runs = frame([
      { font: "H", text: "The unit cell parameter is 8.08 A and the phase is stable.", x: 72, top: 240 },
      { font: "A", text: FF, x: 160, top: 238 },
    ]);
    const { text } = await read(unmappedFontPdf({ name: "SomeOtherFont", glyphs: mark(333, true) }, null, runs));
    // One marker, inside the sentence (placed by word), and the sentence is otherwise as printed.
    expect(text.match(/\uFFFD/g)).toHaveLength(1);
    expect(text.replace("\uFFFD", "")).toContain("The unit cell parameter is 8.08 A and the phase is stable.");
    expect(text).not.toMatch(/\n\s*\uFFFD\s*\n/);
  });

  it("a glyph with no text beside it on its line (a piece of a tall bracket) stays dropped, as before", async () => {
    const runs = frame([
      { font: "H", text: "Some prose that stands on its own line of the introduction here.", x: 72, top: 240 },
      { font: "A", text: FF, x: 300, top: 280 },
    ]);
    const { doc, text } = await read(unmappedFontPdf({ name: "SomeOtherFont", glyphs: mark(333, true) }, null, runs));
    expect(text).not.toContain(UNREADABLE_GLYPH);
    expect(doc.textQuality).toBeUndefined();
  });

  it("the name and the outline of a glyph are read from the CFF program (standard and font-own names)", () => {
    const cff = buildCff("X", [
      { code: 12, width: 219, ink: true, name: "bar" }, // a standard string
      { code: 13, width: 500, name: "space" }, // a standard string, no outline
      { code: 14, width: 1000, ink: true, name: "infinity" }, // a name of the font's own
      { code: 15, width: 300, ink: true }, // "C15"
    ]);
    expect(cffGlyphFacts(cff, 1)).toEqual({ name: "bar", outlineBytes: 12 });
    expect(cffGlyphFacts(cff, 2)?.name).toBe("space");
    expect(cffGlyphFacts(cff, 2)!.outlineBytes).toBeLessThan(4);
    expect(cffGlyphFacts(cff, 3)?.name).toBe("infinity");
    expect(cffGlyphFacts(cff, 4)?.name).toBe("C15");
    expect(cffGlyphFacts(cff, 9)).toBeNull();
    expect(glyphFactsOf(cff, "\ue000")).toBeNull(); // bare CFF, no cmap: not read
    expect(glyphFactsOf(undefined, "\ue000")).toBeNull();
  });

  it("standard glyph names read back as their character; space names and unknown names do not", () => {
    expect(textOfGlyphName("bar")).toBe("|");
    expect(textOfGlyphName("infinity")).toBe("∞");
    expect(textOfGlyphName("uni2223")).toBe("\u2223");
    expect(textOfGlyphName("u1D6FC")).toBe("\u{1D6FC}");
    expect(textOfGlyphName("bar.alt")).toBe("|");
    expect(textOfGlyphName("p12")).toBeNull();
    expect(textOfGlyphName("mu")).toBeNull(); // ambiguous: left out on purpose
    expect(textOfGlyphName("toString")).toBeNull();
    for (const name of ["space", "nbspace", "thinspace", "uni00A0", "uni2009", ".notdef"]) expect(isSpaceGlyphName(name)).toBe(true);
    for (const name of ["bar", "infinity", "p12", "uni2223"]) expect(isSpaceGlyphName(name)).toBe(false);
  });
});

describe("a restored glyph joins the row of its neighbour and never changes a display's band (ruling 26)", () => {
  const bars = (denominator: string, barX = 305) =>
    frame([
      { font: "H", text: "Hence the step rate follows from the relation", x: 72, top: 226 },
      { font: "H", text: "a b c d", x: 200, top: 244 },
      { font: "H", text: "x =", x: 150, top: 256 },
      { font: "H", text: "(8)", x: 480, top: 256 },
      { font: "H", text: denominator, x: 190, top: 268 },
      { font: "A", text: FF, x: barX, top: 266 },
    ]);

  it("a bar set a little off its neighbour's baseline takes that baseline and height", async () => {
    const pdf = unmappedFontPdf({ name: "DMathTwelve", glyphs: mark(219, true) }, null, bars("p q r s t u v w x y z"));
    const page = (await readPages(pdf))[0];
    const bar = page.items.find((i) => i.str === "|");
    const mate = page.items.find((i) => i.str.startsWith("p q r"));
    expect(bar).toBeDefined();
    expect(mate).toBeDefined();
    expect(bar!.y).toBe(mate!.y);
    expect(bar!.height).toBeLessThanOrEqual(mate!.height);
  });

  it("a denominator row of single letters is not a line of prose because a bar made it longer; the equation keeps its box", async () => {
    const { doc, text } = await read(unmappedFontPdf({ name: "DMathTwelve", glyphs: mark(219, true) }, null, bars("p q r s t u v w x y z a b c d e f g h", 372)));
    const eq = doc.equations?.find((e) => e.number === "(8)");
    expect(eq?.box).toBeDefined();
    // The page is 842 high: the box reaches the denominator row (top 268) and the numerator row above (top 244).
    expect(eq!.box![1]).toBeLessThan(842 - 268);
    expect(eq!.box![3]).toBeGreaterThan(842 - 244);
    expect(text).not.toContain("p q r s t u");
    // 19 letters are under the length (20) that makes a row of letters prose; the bar is the 20th character.
  });
});
