/**
 * The one visible mark for a character the PDF's text layer cannot give us.
 *
 * Some PDF fonts carry no Unicode map, so pdf.js can report only the raw code,
 * which is the wrong character (a degree sign read as ">=", a plus as "z").
 * Wrong text is worse than missing text (ruling 3), so a glyph the reader
 * cannot repair from a verified table or from the paper's own words becomes
 * this marker instead of a guess. It is plain Unicode (not a private-use code,
 * which would show as a box), it survives `cleanPaperText` and
 * `normalizeForMatch` unchanged, and it is not the `⟦@n⟧` code-block marker.
 */
export const UNREADABLE_GLYPH = "⟦?⟧";

/** How many unreadable-glyph marks `text` holds. */
export function countUnreadable(text: string): number {
  return text.split(UNREADABLE_GLYPH).length - 1;
}
