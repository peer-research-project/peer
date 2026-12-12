import { describe, expect, it } from "vitest";
import { UNREADABLE_GLYPH } from "@/lib/text/unreadable";
import { codeLikeGlyphNames, readPageOps, tableLookup } from "./font-repair";
import { buildCff, unmappedFontPdf, type TestGlyph } from "./font-repair.test-helper";
import { extractPdfTextFromBytes, readPages } from "./pdf-text";
import { minimalPdf, prose } from "./minimal-pdf.test-helper";

// M2 — fonts with no Unicode map (B8's four layers). Synthetic PDFs only (ruling 9).

const TEXT_FONT: TestGlyph[] = [
  ...[..."abcdefghilmnoprstuvwx"].map((c) => ({ code: c.charCodeAt(0), width: 500 })),
  { code: 32, width: 250 },
  { code: 46, width: 270 },
  { code: 174, width: 552 }, // fi in the table (AdvP497E2)
  { code: 177, width: 500 }, // en dash in the table
  { code: 200, width: 500 }, // not in the table
];
const SYMBOL_FONT: TestGlyph[] = [
  { code: 122, width: 1000 }, // plus in the table (AdvP40798)
  { code: 120, width: 1000 }, // not in the table
  { code: 97, width: 1000 }, // an ASCII letter in a symbol font
];
const latin = (...codes: number[]) => String.fromCharCode(...codes);

async function read(pdf: Buffer) {
  const result = await extractPdfTextFromBytes(pdf);
  expect(result.ok).toBe(true);
  const doc = result.doc!;
  return { doc, text: doc.sections.map((s) => `${s.heading}\n${s.text}`).join("\n") };
}

// A paper's frame in the ordinary font, so the outline finds named parts; `body` runs sit inside the introduction.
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

describe("font repair — unmapped fonts (M2)", () => {
  const pdf = (runs: Parameters<typeof unmappedFontPdf>[2]) =>
    unmappedFontPdf({ name: "AdvP497E2", glyphs: TEXT_FONT }, { name: "AdvP40798", glyphs: SYMBOL_FONT }, runs);

  it("L0: the font program's glyph names are read and a code-only font is flagged", async () => {
    const cff = buildCff("AdvP497E2", TEXT_FONT);
    const facts = codeLikeGlyphNames(cff);
    expect(facts).not.toBeNull();
    expect(facts!.codeLike).toBe(TEXT_FONT.length);
    // Names that say what a glyph is are not code-like.
    expect(codeLikeGlyphNames(buildCff("Ordinary", TEXT_FONT, "uni"))?.codeLike).toBe(0);
    expect(codeLikeGlyphNames(new Uint8Array([1, 2, 3]))).toBeNull();
  });

  it("L1: a verified (font, code, width) is repaired; L3: an unlisted glyph of a symbol font is the marker", async () => {
    const pages = await readPages(
      pdf([
        { font: "A", text: `tables${latin(174)}ne ${latin(177)} ablet`, x: 72, top: 100 },
        { font: "B", text: `ab${latin(122)}`, x: 72, top: 130 },
        { font: "B", text: "x", x: 120, top: 130 },
      ]),
    );
    const text = pages[0]!.items.map((i) => i.str).join("|");
    expect(text).toContain("tablesfine");
    expect(text).toContain("–");
    expect(text).not.toContain("Æ");
    expect(text).not.toContain("±");
    // The symbol font: code 122 is the verified plus; its letter a and the unlisted x are marked, never guessed.
    expect(text).toContain(`${UNREADABLE_GLYPH}${UNREADABLE_GLYPH}+`);
    expect(text).not.toMatch(/\bz\b/);
    expect(text).toContain(`|${UNREADABLE_GLYPH}`);
  });

  it("L3: a code above 127 that is not in the table is marked once the paper's words cannot settle it", async () => {
    const { doc, text } = await read(
      pdf(frame([{ font: "A", text: `tables ${latin(200)} ablet`, x: 72, top: 240 }])),
    );
    expect(text).toContain(UNREADABLE_GLYPH);
    expect(text).not.toMatch(/[\uE000-\uF8FF]/);
    expect(doc.textQuality?.unmappedGlyphs).toBeGreaterThanOrEqual(1);
  });

  it("L2: an unlisted code above 127 of a text font is learned from the paper's own words (fi), not guessed", async () => {
    const letters = [..."abcdefghijklmnopqrstuvwxyz "].map((c) => ({ code: c.charCodeAt(0), width: 500 }));
    const unlisted = unmappedFontPdf(
      { name: "UnlistedText", glyphs: [...letters, { code: 174, width: 600 }, { code: 175, width: 600 }] },
      null,
      frame([
        { font: "A", text: `the ${latin(174)}lm and the ${latin(174)}nite tables`, x: 72, top: 240 },
        { font: "A", text: `a ${latin(175)}xx word`, x: 72, top: 260 },
      ]),
    );
    const { doc, text } = await read(unlisted);
    expect(text).toContain("the film and the finite tables");
    // The second code has no word to vote with: the marker, never the Mac Roman letter.
    expect(text).toContain(`a ${UNREADABLE_GLYPH}xx word`);
    expect(text).not.toMatch(/[\uE000-\uF8FF]/);
    expect(doc.textQuality?.unmappedGlyphs).toBe(1);
  });

  it("negative: a real ±, z and Æ in an ordinary font are untouched", async () => {
    const result = await extractPdfTextFromBytes(
      minimalPdf([
        [
          ["Reading Papers With A Question In Mind", 72, 80, 18],
          ["Abstract", 72, 130, 14],
          ...prose(["We study how readers find the few sentences that answer their question."], 150),
          ["1 Introduction", 72, 210, 11],
          ...prose(["A value of 5 \u00b1 0.2 near zone z and the \u00c6sir were noted here today."], 240),
          ...prose(["Without a map, the only strategy is to read everything from the first page."], 330),
        ],
      ]),
    );
    expect(result.ok).toBe(true);
    const text = result.doc!.sections.map((s) => s.text).join(" ");
    expect(text).toContain("±");
    expect(text).toContain("Æ");
    expect(text).toContain(" z ");
    expect(text).not.toContain(UNREADABLE_GLYPH);
    expect(result.doc!.textQuality?.unmappedGlyphs).toBeUndefined();
  });

  it("table: an entry applies only at its width (a different glyph of the same code is not repaired)", () => {
    expect(tableLookup("AdvP497E2", 174, 552)?.c).toBe("fi");
    expect(tableLookup("AdvP497E2", 174, 900)).toBeNull();
    expect(tableLookup("TimesNewRoman", 174, 552)).toBeNull();
  });

  it("contract: pdf.js still exposes the glyph objects and the font program this module reads", async () => {
    const { getDocumentProxy, getResolvedPDFJS } = await import("unpdf");
    const doc = await getDocumentProxy(
      new Uint8Array(pdf([{ font: "A", text: `ab${latin(174)}`, x: 72, top: 100 }])),
      { fontExtraProperties: true } as Parameters<typeof getDocumentProxy>[1],
    );
    const page = await doc.getPage(1);
    const OPS = (await getResolvedPDFJS()).OPS;
    const ops = await readPageOps(page as never, { setFont: OPS.setFont });
    expect(ops).not.toBeNull();
    const drawn = [...ops!.glyphs.values()].flat();
    const fi = drawn.find((g) => g.code === 174);
    expect(fi).toBeDefined();
    expect(fi!.width).toBe(552);
    // With no map, pdf.js prints the code's own fallback character.
    expect(fi!.unicode).toBe("Æ");
    const id = [...ops!.glyphs.keys()][0]!;
    const font = page.commonObjs.get(id) as { name?: string; data?: Uint8Array };
    expect(font.name).toContain("AdvP497E2");
    expect(font.data).toBeInstanceOf(Uint8Array);
    expect(codeLikeGlyphNames(font.data)?.codeLike).toBeGreaterThan(0);
    // The reading itself still hands pages back with the repaired text.
    const pages = await readPages(pdf([{ font: "A", text: `ab${latin(174)}`, x: 72, top: 100 }]));
    expect(pages[0]!.items.map((i) => i.str).join("")).toContain("fi");
  });
});
