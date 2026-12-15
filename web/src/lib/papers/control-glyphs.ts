// Ruling 16: a control character in PDF text is a glyph pdf.js could not name, never nothing.
//
// A font with no Unicode map hands pdf.js the raw code, and codes below 32 come out as control characters: a LaTeX
// font's ligatures (T1 sets ff fi fl ffi ffl at 0x1B-0x1F, OT1 at 0x0B-0x0F; a word processor's font sets ti at 0x02) and its math symbols (minus at 0x00, a
// centred dot at 0x01, a degree sign at 0x0E ...). `cleanText` removes control characters, so "diffraction" came out
// "diraction" and "Na2/3-xCaxCoO2" came out "Na2/3xCaxCoO2": a word with a letter missing, which reads as another word.
//
// Here, before anything cleans the text:
//   - a ligature code inside a word (a letter next to it, the other side a letter, a space or the item's edge) becomes
//     a private-use code, the way `font-repair.ts` hands them out for unmapped codes above 127. The ligature learner
//     then lets the paper's own words vote which letters it stands for; a code the vote does not settle is swept to the
//     marker with the others.
//   - every other control character becomes the marker (`UNREADABLE_GLYPH`) at once.
// Tab, line feed and carriage return are white space, not glyphs, and stay.

import type { FontRepair } from "./font-repair";

/** Control characters that are glyphs: C0 except tab and line feed, DEL, and C1. A carriage return is read here too: only a ligature code ever sits inside a word. */
const GLYPH = /[\u0000-\u0008\u000B-\u001F\u007F-\u009F]/g;
/**
 * The codes a font may set a ligature at: OT1 0x0B-0x0F, T1 0x1B-0x1F, and (ruling 31) any other control code from 0x01
 * up, because word-processor fonts set "ti" at 0x02 (Calibri) or 0x16 (Myriad Pro) with no Unicode map. Code 0x00 is
 * not one: TeX math fonts set the minus there. A code that is not a ligature costs nothing: the vote settles it only
 * when at least two words read as words with the same letters in its place, and it is the marker otherwise, as before.
 */
const LIGATURE_CODE = /[\u0001-\u0008\u000B-\u001F]/;
const LETTER = /\p{L}/u;

interface Item {
  str: string;
  fontName: string;
}

/**
 * `pages` with every control character in an item's text read as a ligature code or the marker. Items without one
 * come back as the same objects. `repair` hands out the private-use codes and counts them for the end-of-document
 * sweep.
 */
export function markControlGlyphs<T extends Item>(pages: T[][], repair: FontRepair): T[][] {
  const has = (str: string) => new RegExp(GLYPH.source).test(str);
  if (!pages.some((items) => items.some((item) => has(item.str)))) return pages;
  const used = new Set<string>();
  for (const items of pages) for (const item of items) for (const ch of item.str) used.add(ch);
  return pages.map((items) =>
    items.map((item) => {
      if (!has(item.str)) return item;
      const str = item.str.replace(GLYPH, (ch, at: number, whole: string) => {
        const before = whole[at - 1];
        const after = whole[at + 1];
        const letterBefore = before !== undefined && LETTER.test(before);
        const letterAfter = after !== undefined && LETTER.test(after);
        // The far side of a ligature at a word's edge is a space or the item's edge.
        const open = (c: string | undefined) => c === undefined || /\s/.test(c);
        const inWord = (letterBefore && (letterAfter || open(after))) || (letterAfter && open(before));
        return repair.controlGlyph(item.fontName, ch.charCodeAt(0), LIGATURE_CODE.test(ch) && inWord, used);
      });
      return { ...item, str };
    }),
  );
}
