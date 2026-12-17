/**
 * The one visible mark for a character the PDF's text layer cannot give us.
 *
 * Some PDF fonts carry no Unicode map, so pdf.js can report only the raw code,
 * which is the wrong character (a degree sign read as ">=", a plus as "z").
 * Wrong text is worse than missing text (ruling 3), so a glyph the reader
 * cannot repair from a verified table or from the paper's own words becomes
 * this marker instead of a guess. It is U+FFFD, the Unicode replacement
 * character: it means "a character that could not be read", renders in every
 * font, survives `cleanPaperText` and `normalizeForMatch` unchanged, and is not
 * one of Peer's math marks (`⟦…⟧` in `lib/text/math.ts` is inline TeX and `⟦#n⟧`
 * a lifted equation; a marker spelled with those brackets would be drawn as math).
 * The one place U+FFFD is read as something else is clean.ts's mojibake repair
 * of the three-character sequence `â€` + U+FFFD (a mis-decoded closing quote).
 */
export const UNREADABLE_GLYPH = "\uFFFD";

/** How many unreadable-glyph marks `text` holds. */
export function countUnreadable(text: string): number {
  return text.split(UNREADABLE_GLYPH).length - 1;
}
