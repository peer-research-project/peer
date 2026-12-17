// M7 / E3: what the reader is told about how well a PDF's text could be read. Two small texts: the scan notice (only
// for a scan's OCR layer) and one quiet line of counts (only when there is something to count). Nothing is said for a
// clean paper. The counts come from contracts C1 (`textQuality`), C2 (an equation carries `page` and `box` when the
// page shows it as a picture) and C3 (`UNREADABLE_GLYPH`, the marker where a character could not be read).
import { UNREADABLE_GLYPH } from "@/lib/text/unreadable";

export const SCAN_NOTICE_BASE = "Scanned copy: the text was read by old OCR software and may contain mistakes.";
export const ORIGINAL_PAGES_LINK = "Original pages";
/** The anchor G3's "Original pages" control carries. The link is drawn only where this id exists on the page. */
export const ORIGINAL_PAGES_ANCHOR = "original-pages";

/** The slice of a reading these two texts read. */
export interface QualityInput {
  textQuality?: { ocrLayer?: boolean; unmappedGlyphs?: number };
  body: { paragraphs: string[]; equations?: object[] }[];
}

function pictured(equation: object): boolean {
  const e = equation as { page?: unknown; box?: unknown };
  return typeof e.page === "number" && Array.isArray(e.box) && e.box.length === 4;
}

/** Ruling 17 (round 4): the scan notice says what is true of THIS reading's equations. "Equations are shown as
 *  pictures" only when every equation has a picture box; some without one: it says so, and points to "Original pages"
 *  only where the paper offers them (`linkable`); a paper with no equations says nothing about them. */
export function scanNotice(reading: QualityInput | null | undefined, linkable = false): string {
  const equations = (reading?.body ?? []).flatMap((section) => section.equations ?? []);
  if (equations.length === 0) return SCAN_NOTICE_BASE;
  if (equations.every(pictured)) return `${SCAN_NOTICE_BASE} Equations are shown as pictures.`;
  return `${SCAN_NOTICE_BASE} Some equations could not be cut out of the page${linkable ? `; see ${ORIGINAL_PAGES_LINK}` : ""}.`;
}

/** The parts of the quiet line, in order; empty for a clean paper. */
export function readingQualityParts(reading: QualityInput | null | undefined): string[] {
  if (!reading) return [];
  const parts: string[] = [];
  if (reading.textQuality?.ocrLayer) parts.push("Scanned copy");
  const equations = reading.body.reduce((sum, section) => sum + (section.equations ?? []).filter(pictured).length, 0);
  if (equations > 0) parts.push(`${equations} ${equations === 1 ? "equation" : "equations"} shown as ${equations === 1 ? "a picture" : "pictures"}`);
  const marked = reading.body.reduce(
    (sum, section) => sum + section.paragraphs.reduce((n, paragraph) => n + paragraph.split(UNREADABLE_GLYPH).length - 1, 0),
    0,
  );
  const unreadable = Math.max(reading.textQuality?.unmappedGlyphs ?? 0, marked);
  if (unreadable > 0) parts.push(`${unreadable} ${unreadable === 1 ? "character" : "characters"} unreadable`);
  return parts;
}

/** "Scanned copy · 3 equations shown as pictures · 12 characters unreadable", or "" when there is nothing to say. */
export function readingQualityLine(reading: QualityInput | null | undefined): string {
  return readingQualityParts(reading).join(" · ");
}

export function isScannedCopy(reading: QualityInput | null | undefined): boolean {
  return reading?.textQuality?.ocrLayer === true;
}
