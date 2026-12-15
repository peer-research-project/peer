import { describe, expect, it } from "vitest";
import { UNREADABLE_GLYPH } from "@/lib/text/unreadable";
import { cleanPaperText } from "@/lib/text/clean";
import { FontRepair } from "./font-repair";
import { markControlGlyphs } from "./control-glyphs";
import { unmappedFontPdf, type TestGlyph } from "./font-repair.test-helper";
import { extractPdfTextFromBytes } from "./pdf-text";

// Ruling 16 (round 4): a control character in PDF text is never silently deleted. Synthetic PDFs only (ruling 9).
// The font has ordinary glyph names ("uni..."), so the font repair leaves it alone and pdf.js hands the raw code over,
// the way a typesetter's font with no Unicode map does ("\u001crst" for "first").

const code = (c: string) => ({ code: c.charCodeAt(0), width: 500 });
const FONT: TestGlyph[] = [
  ...[..."abcdefghilmnoprstuvwxyz"].map(code),
  { code: 32, width: 250 },
  { code: 46, width: 270 },
  { code: 49, width: 500 },
  { code: 0x00, width: 500 },
  { code: 0x0e, width: 500 },
  { code: 0x1b, width: 500 },
  { code: 0x1c, width: 500 },
  { code: 0x1d, width: 500 },
  { code: 0x1e, width: 500 },
  { code: 0x02, width: 500 },
];

const h = (text: string, top: number, size = 11) => ({ font: "H" as const, text, x: 72, top, size });
function paper(body: string[]) {
  return unmappedFontPdf(
    { name: "CMR10", glyphs: FONT, namePrefix: "uni" },
    null,
    [
      h("Reading Papers With A Question In Mind", 80, 18),
      h("Abstract", 130, 14),
      h("We study how readers find the few sentences that answer their question.", 150),
      h("A map of the paper before reading shortens the search considerably.", 164),
      h("1 Introduction", 210),
      ...body.map((text, i) => ({ font: "A" as const, text, x: 72, top: 240 + i * 14 })),
      h("Every paper is a haystack and the reader is looking for a few needles in it.", 400),
      h("Without a map, the only strategy is to read everything from the first page.", 414),
    ],
  );
}
async function read(pdf: Buffer): Promise<string> {
  const result = await extractPdfTextFromBytes(pdf);
  expect(result.ok).toBe(true);
  return result.doc!.sections.map((s) => `${s.heading}\n${s.text}`).join("\n");
}

describe("control characters in PDF text (ruling 16)", () => {
  it("a ligature code between letters is read as the ligature the paper's own words vote for", async () => {
    // T1 puts fi at 0x1C, fl at 0x1D, ff at 0x1B; OT1 ffi at 0x0E. The paper spells the same words out elsewhere.
    const text = await read(
      paper([
        "the \x1Crst \x1Cnal and speci\x1Cc cases",
        "an in\x1Duence and a \x1Dow of di\x1Berent e\x1Bects",
        "an o\x0Ece and an e\x0Ecient step",
      ]),
    );
    expect(text).toContain("the first final and specific cases");
    expect(text).toContain("influence");
    expect(text).toContain("flow");
    expect(text).toContain("different effects");
    expect(text).toContain("office");
    expect(text).toContain("efficient");
    expect(text).not.toContain(UNREADABLE_GLYPH);
  });

  it("a ti ligature code below 0x0B (Calibri sets it at 0x02) is read as ti, but the minus code 0x00 never is (ruling 31)", async () => {
    const text = await read(paper(["a posi\x02ve and a nega\x02ve ar\x02cle", "a prac\x02cal and an ac\x02ve step", "the cax\x00co and the nax\x00mn"]));
    expect(text).toContain("a positive and a negative article");
    expect(text).toContain(`cax${UNREADABLE_GLYPH}co`);
  });

  it("a ti ligature code is read as ti when the common words vote for it and the paper prints no ti word plainly (ruling 31)", async () => {
    const text = await read(paper(["the posi\x02ve and nega\x02ve ar\x02cle", "a prac\x02cal and an ac\x02ve step"]));
    expect(text).toContain("the positive and negative article");
    expect(text).toContain("a practical and an active step");
    expect(text).not.toContain(UNREADABLE_GLYPH);
  });

  it("a ti code with one word to vote with stays the marker (ruling 31)", async () => {
    const text = await read(paper(["a single posi\x1Eve word and nothing else"]));
    expect(text).toContain(`posi${UNREADABLE_GLYPH}ve`);
  });

  it("a code both fi and ti fit stays the marker, never a guess (ruling 31)", async () => {
    const text = await read(paper(["the \x1Ene and the \x1Ele and the \x1Ere", "the fine file fire and the tine tile tire"]));
    expect(text).not.toContain("the fine and");
    expect(text).not.toContain("the tine and");
    expect(text).toContain(`${UNREADABLE_GLYPH}ne`);
  });

  it("a lone control code between digits is the marker, not nothing", async () => {
    const text = await read(paper(["a value of 1\x001 and a second one"]));
    expect(text).toContain(`1${UNREADABLE_GLYPH}1`);
    expect(text).not.toContain("11 ");
  });

  it("a ligature code the paper's words do not settle is the marker, never a guess and never nothing", async () => {
    const text = await read(paper(["a stray x\x1Cy word and another u\x1Cv one"]));
    expect(text).toContain(`x${UNREADABLE_GLYPH}y`);
    expect(text).toContain(`u${UNREADABLE_GLYPH}v`);
  });
});

describe("markControlGlyphs", () => {
  const items = (...strs: string[]) => [strs.map((str) => ({ str, fontName: "f1" }))];

  it("reads every control character as the marker or a ligature code, and tab and line feed stay", () => {
    const repair = new FontRepair();
    const out = markControlGlyphs(items("a\u0000b", "1\u00011", "x\u007fy", "x\u0085y", "a\tb\nc", "q\u000cr"), repair)[0]!.map((i) => i.str);
    expect(out[0]).toBe(`a${UNREADABLE_GLYPH}b`);
    expect(out[1]).toBe(`1${UNREADABLE_GLYPH}1`);
    expect(out[2]).toBe(`x${UNREADABLE_GLYPH}y`);
    expect(out[3]).toBe(`x${UNREADABLE_GLYPH}y`);
    expect(out[4]).toBe("a\tb\nc");
    // 0x0C between letters is a ligature code: a private-use code, for the vote to settle.
    expect(out[5]).toMatch(/^q[\uE000-\uF8FF]r$/);
    expect(repair.privateChars.size).toBe(1);
  });

  it("gives each font's code its own private-use character and never one the document already uses", () => {
    const repair = new FontRepair();
    const pages = [
      [
        { str: "a\u001cb\uF8FE", fontName: "f1" },
        { str: "a\u001cb", fontName: "f2" },
        { str: "a\u001db", fontName: "f1" },
      ],
    ];
    const out = markControlGlyphs(pages, repair)[0]!.map((i) => i.str);
    const chars = [out[0]![1]!, out[1]![1]!, out[2]![1]!];
    expect(new Set(chars).size).toBe(3);
    expect(chars).not.toContain("\uF8FE");
  });

  it("returns the same items for text with no control character", () => {
    const pages = items("plain text", "1 + 1 = 2");
    expect(markControlGlyphs(pages, new FontRepair())).toBe(pages);
  });

  it("cleanPaperText still removes control characters from other text (not PDF)", () => {
    expect(cleanPaperText("di\u001braction")).toBe("diraction");
  });
});
