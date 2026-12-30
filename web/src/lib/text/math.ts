// Mathematics inside the paper's text.
//
// The extractors flatten a formula's MathML into a jumble — "Q K T d k" —
// because a formula has no words to keep. LaTeXML writes the TeX beside every
// formula, and TeX is what a renderer wants; so the extractor keeps it,
// marked, and the reading page draws it.
//
// The marks are the mathematical white brackets, U+27E6 and U+27E7: printable,
// so a paragraph that reaches a place with no renderer still reads as text
// with a formula in it rather than as text with holes; and in no paper's prose
// otherwise, so nothing real is mistaken for a formula.
//
//   inline    ⟦h_{t}⟧            the TeX, between the brackets, in the text
//   display   ⟦#3⟧               a paragraph of its own — the third equation
//                                the document lifted, whose TeX is kept beside
//                                the sections rather than in them
//
// Built from code points, not typed: an escape written into a source file
// through a tool has arrived as the control character it names before now.

export const MATH_OPEN = String.fromCodePoint(0x27e6);
export const MATH_CLOSE = String.fromCodePoint(0x27e7);

/** TeX that will sit inside the text: any close bracket it carries is dropped,
 *  since one would end the formula early. TeX has no use for the character. */
export function inlineMath(latex: string): string {
  const tex = latex.replace(/\s+/g, " ").trim().split(MATH_CLOSE).join("");
  return tex ? `${MATH_OPEN}${tex}${MATH_CLOSE}` : "";
}

/** The paragraph that stands where the k-th lifted equation was. */
export function blockMarker(index: number): string {
  return `${MATH_OPEN}#${index}${MATH_CLOSE}`;
}

/** The index a marker paragraph names, or null for any other paragraph. */
export function parseBlockMarker(paragraph: string): number | null {
  const m = new RegExp(`^${MATH_OPEN}#(\\d+)${MATH_CLOSE}$`).exec(paragraph.trim());
  return m ? Number(m[1]) : null;
}

/**
 * Round 9 (C-9d, ruling 41): is the text between two single dollar signs TeX,
 * or the stretch between two prices ("US$ 5 ... US$ 9", "$5 and US$")? One
 * letter or Greek letter, or a TeX mark (a backslash, a caret, an underscore,
 * a brace), is TeX; a space at either edge never is, since TeX written in
 * dollars sits tight against them. A bare "=", "+", "-", "*" or "/" counts only
 * when the body has no space at all: a sentence between two prices has spaces.
 */
export function isDollarTex(body: string): boolean {
  if (body !== body.trim() || body === "") return false;
  return /^[A-Za-zα-ωΑ-Ω]$/.test(body) || /[\\^_{}]/.test(body) || (/[=+*/-]|[α-ωΑ-Ω]/.test(body) && !/\s/.test(body));
}

/**
 * Round 10 (C-10c, ruling 45): a "$...$" pair whose outer sides are both glued to
 * a word character (a letter or digit right before the opening sign and right
 * after the closing one, as in "NiC2O4$xH2O/MnC2O4$xH2O") is never a TeX pair
 * in extracted text; both signs stay as the text layer has them.
 */
export function isGluedDollarPair(text: string, start: number, length: number): boolean {
  return /[A-Za-z0-9]/.test(text[start - 1] ?? "") && /[A-Za-z0-9]/.test(text[start + length] ?? "");
}

export type MathRun = { kind: "text"; value: string } | { kind: "math"; value: string };

/** A paragraph as its prose and its formulas, in order. Text with no
 *  brackets comes back as one run, so the common case costs one comparison. */
export function splitMath(text: string): MathRun[] {
  return splitMathAt(text).map(({ kind, value }) => ({ kind, value }));
}

/** The same, each run with the place in `text` where it begins (a formula's: where its mark opens). */
export function splitMathAt(text: string): Array<MathRun & { at: number }> {
  if (!text.includes(MATH_OPEN) && !text.includes("$") && !text.includes("\\(") && !text.includes("\\[")) return [{ kind: "text", value: text, at: 0 }];
  const runs: Array<MathRun & { at: number }> = [];
  let at = 0;
  const delimiters = /⟦([^⟧]*)⟧|\\\(([\s\S]*?)\\\)|\\\[([\s\S]*?)\\\]|(?<!\\)\$\$([^$\n]+)\$\$|(?<!\\)\$([^$\n]+)\$/g;
  for (const match of text.matchAll(delimiters)) {
    const tex = match[1] ?? match[2] ?? match[3] ?? match[4] ?? match[5];
    // Single dollar signs also denote money. Only interpret an unambiguous
    // mathematical expression, and never swallow prose between prices.
    if (match[5] !== undefined && (!isDollarTex(tex) || isGluedDollarPair(text, match.index, match[0].length))) continue;
    const open = match.index;
    if (open > at) runs.push({ kind: "text", value: text.slice(at, open), at });
    // A display marker inside a line — a block that was never lifted out —
    // reads as nothing rather than as "#3".
    if (!/^#\d+$/.test(tex)) runs.push({ kind: "math", value: tex, at: open });
    at = open + match[0].length;
  }
  if (at < text.length) runs.push({ kind: "text", value: text.slice(at), at });
  return runs;
}

/** The text with every formula's TeX shown plainly — for a search index, a
 *  word count, a place that cannot draw. */
export function plainMath(text: string): string {
  return splitMath(text)
    .map((run) => run.value)
    .join("");
}
