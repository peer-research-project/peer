// Helpers for a PDF equation shown as a picture cut from its page (PDF garbled text, G3). Pure, so they are
// tested without a browser. The picture is the equation; the PDF's text is a guess at it, offered only as a
// collapsed "Text layer (may be wrong)" and only when it shows no sign of being garbled.
import type { ReadingEquation } from "@/lib/papers/reading";
import { UNREADABLE_GLYPH } from "@/lib/text/unreadable";

/** C3: the visible marker for a character that could not be read. */
const UNREADABLE_MARKER = UNREADABLE_GLYPH;

/** Whether a PDF equation's text carries a sign that the font could not be read: a control character (a math
 *  font's big brackets arrive as U+001D..001F), the replacement character, or the visible unreadable-glyph
 *  marker. Such text is hidden, never shown as the equation. */
export function textLayerGarbled(text: string | undefined): boolean {
  if (!text) return false;
  return /[\u0000-\u0008\u000b\u000c\u000e-\u001f\u007f-\u009f\ufffd]/.test(text) || text.includes(UNREADABLE_MARKER);
}

/** "Equation (3), page 4" / "Equation, page 4" — what names the equation when its picture is not there. */
export function equationName(equation: Pick<ReadingEquation, "number" | "page">): string {
  const number = equation.number?.trim();
  return `Equation${number ? ` ${number}` : ""}${equation.page ? `, page ${equation.page}` : ""}`;
}

/** Ruling 25 (round 5, A4 N6): a "$" at the start of a PDF's text is never a TeX mark — the PDF's text layer holds
 *  characters, not TeX (a dollar amount, a "$"-shaped glyph read from a font). Only a backslash command marks text
 *  as TeX here; an HTML paper's TeX arrives in `latex`. */
export const TEX_TEXT = /\\[a-zA-Z]+/;

/** Ruling 19 (round 4): a PDF equation with no picture — no TeX (an HTML or TeX paper's equations always carry it,
 *  or text that is TeX), no picture route (no box) — only text, or nothing, from the PDF's own text layer. Its text
 *  is never drawn as the equation. */
export function isTextOnlyEquation(equation: Pick<ReadingEquation, "latex" | "text" | "imageUrl">): boolean {
  if (equation.latex || equation.imageUrl) return false;
  return !(equation.text && TEX_TEXT.test(equation.text));
}

/** What the text layer of a picture-shown equation is called, or null when it is hidden. */
export function textLayerLabel(equation: Pick<ReadingEquation, "text" | "ocrText">): string | null {
  if (!equation.text || textLayerGarbled(equation.text)) return null;
  return equation.ocrText ? "Text layer (OCR, may be wrong)" : "Text layer (may be wrong)";
}

/** The picture's bytes as a PNG blob, for the clipboard; throws for anything that is not a PNG answer. */
export async function fetchEquationPicture(url: string, fetchImpl: typeof fetch = fetch): Promise<Blob> {
  const res = await fetchImpl(url, { credentials: "same-origin" });
  if (!res.ok) throw new Error(`Picture not available (${res.status})`);
  const blob = await res.blob();
  if (blob.type !== "image/png") throw new Error("Not a PNG");
  return blob;
}
