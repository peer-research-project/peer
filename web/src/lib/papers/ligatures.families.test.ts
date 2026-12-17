import { describe, expect, it } from "vitest";
import { learnLigatures, restoreLigatures } from "./ligatures";
import { unmappedFontPdf, type TestGlyph } from "./font-repair.test-helper";
import { extractPdfTextFromBytes } from "./pdf-text";

// Ruling 23 (round 5, A4 N5): a heading's ligature code must read like the body's. A heading set in a bold face has its
// own private-use character for the code (one per font), and often one word ("diffraction"), too few for the vote.
// The same ligature code in another font of the family settles it, but only when every word then reads as a word.

const BODY = "\uE0A1"; // the body font's code for "ff"
const HEAD = "\uE0A2"; // the heading font's code for the same code number
const OTHER = "\uE0A3"; // a third font's code

const PAPER = [
  `The di${BODY}erent e${BODY}ects of the test and the o${BODY}ice di${BODY}erence.`,
  `2.1 X-ray di${HEAD}raction`,
  "A different effect, the office, the difference, and a diffraction pattern, printed plainly.",
];
const FAMILIES = new Map([
  [BODY, "control\t27"],
  [HEAD, "control\t27"],
  [OTHER, "control\t27"],
]);

describe("ligature codes of one family (ruling 23)", () => {
  it("without the family, the heading's single word cannot settle its code (as before)", () => {
    const learned = learnLigatures(PAPER);
    expect(learned.get(BODY)).toBe("ff");
    expect(learned.has(HEAD)).toBe(false);
  });

  it("with the family, the heading's code takes the body's settled reading when its word reads right", () => {
    const learned = learnLigatures(PAPER, FAMILIES);
    expect(learned.get(HEAD)).toBe("ff");
    const doc = restoreLigatures({ title: null, sections: [{ heading: PAPER[1], text: PAPER[0] }], figureCaptions: [] }, FAMILIES);
    expect(doc.sections[0]?.heading).toBe("2.1 X-ray diffraction");
  });

  it("a sibling's reading is not borrowed when a word would not read right with it", () => {
    const texts = [...PAPER, `a stray x${OTHER}y word`];
    const learned = learnLigatures(texts, FAMILIES);
    expect(learned.has(OTHER)).toBe(false);
    // …and it is not borrowed by a code that is in no family.
    expect(learnLigatures(PAPER, new Map([[BODY, "control\t27"]])).has(HEAD)).toBe(false);
  });

  it("a family whose settled characters disagree lends nothing", () => {
    const FI = "\uE0B1";
    const texts = [`the di${BODY}erent e${BODY}ects, the ${FI}rst ${FI}nal`, `2 di${HEAD}raction`, "different effects first final diffraction"];
    const families = new Map([
      [BODY, "control\t27"],
      [FI, "control\t27"],
      [HEAD, "control\t27"],
    ]);
    expect(learnLigatures(texts, families).has(HEAD)).toBe(false);
  });
});

// The same, through a real PDF: a body font and a bold heading font that set the ligature at the same T1 code.
const code = (c: string) => ({ code: c.charCodeAt(0), width: 500 });
const FONT: TestGlyph[] = [
  ...[..."abcdefghilmnoprstuvwxyz"].map(code),
  { code: 32, width: 250 },
  { code: 45, width: 300 },
  { code: 46, width: 270 },
  { code: 49, width: 500 },
  { code: 50, width: 500 },
  { code: 0x1b, width: 500 },
];

describe("a heading in its own font, through a PDF (ruling 23)", () => {
  const h = (text: string, top: number, size = 11) => ({ font: "H" as const, text, x: 72, top, size });
  const pdf = (heading: string) =>
    unmappedFontPdf({ name: "CMR10", glyphs: FONT, namePrefix: "uni" }, { name: "CMBX12", glyphs: FONT, namePrefix: "uni" }, [
      h("Reading Papers With A Question In Mind", 80, 18),
      h("Abstract", 130, 14),
      h("We study how readers find the few sentences that answer their question.", 150),
      h("Plain words: different effects, a diffraction pattern, the office and the difference.", 164),
      h("1 Introduction", 210),
      { font: "A", text: "a di\x1Berent e\x1Bect and the o\x1Bice and di\x1Berence", x: 72, top: 240 },
      { font: "B", text: heading, x: 72, top: 290, size: 14 },
      { font: "A", text: "The pattern was recorded for every sample in the series.", x: 72, top: 320 },
      h("Every paper is a haystack and the reader is looking for a few needles in it.", 400),
      h("Without a map, the only strategy is to read everything from the first page.", 414),
    ]);

  it("the heading reads diffraction like the body does", async () => {
    const result = await extractPdfTextFromBytes(pdf("2.1 powder di\x1Braction"));
    expect(result.ok).toBe(true);
    const text = result.doc!.sections.map((s) => `${s.heading}\n${s.text}`).join("\n");
    expect(text).toContain("different effect and the office and difference");
    expect(text).toContain("2.1 powder diffraction");
    expect(text).not.toContain("\uFFFD");
  });

  it("a heading word that would not read right with the body's ligature stays marked", async () => {
    const result = await extractPdfTextFromBytes(pdf("2.1 powder stuvy\x1Bwxyz"));
    expect(result.ok).toBe(true);
    const text = result.doc!.sections.map((s) => `${s.heading}\n${s.text}`).join("\n");
    expect(text).toContain("stuvy\uFFFDwxyz");
    expect(text).not.toContain("stuvyffwxyz");
  });
});
