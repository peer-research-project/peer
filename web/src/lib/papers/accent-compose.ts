// 1-B1-02: a letter and its accent that a PDF set as two text items.
//
// Typesetters of older journals draw "ü" as the letter, then a spacing diaeresis kerned back over it. pdf.js hands
// over ["Du", "¨sseldorf"]: the accent is a spacing mark (U+00A8) that opens the NEXT item. Nothing joined them, so
// the reader saw "Du¨sseldorf". Here the accent is put back on the letter it sits over, but only when the geometry
// says so and only when the two make one ordinary precomposed letter (NFC): a macron over "t", which has no such
// letter, stays as it was, visible and honest.

/** The spacing accents a typesetter draws over a letter, and the combining mark each stands for. */
const COMBINING: Record<string, string> = {
  "\u00A8": "\u0308", // diaeresis
  "\u00B4": "\u0301", // acute
  "\u0060": "\u0300", // grave
  "\u02C6": "\u0302", // circumflex
  "\u02DC": "\u0303", // tilde
  "\u02C7": "\u030C", // caron
};

/** A short word that really follows a space after a name ("Adrià de Besòs"): its space is the paper's and stays. */
const PARTICLES = new Set(
  "a al and at by da das de del den der des di do dos du e el et for from i in la las le les los o of on the to u van von with y".split(" "),
);

interface AccentItem {
  str: string;
  x: number;
  y: number;
  width: number;
  height: number;
}

/**
 * The items with each qualifying spacing accent folded into the letter before it. An accent qualifies when it opens
 * an item, the previous item is on the same line (within 0.3 of the height), ends in a letter, and the accent's x
 * lies between 1.2 heights before and 0.3 heights after the previous item's end. One space right after the accent
 * is dropped when a lowercase letter follows ("¨ ttingen" has a spurious gap), unless the word after it is a
 * short particle ("Adrià de Besòs": that space is real). The same objects come back for items
 * that did not change.
 */
export function composeAccents<T extends AccentItem>(items: T[]): T[] {
  if (!items.some((item) => item.str[0] !== undefined && item.str[0] in COMBINING)) return items;
  const out: T[] = [];
  for (const item of items) {
    const accent = item.str[0];
    const mark = accent === undefined ? undefined : COMBINING[accent];
    const prev = out[out.length - 1];
    if (mark === undefined || !prev) {
      out.push(item);
      continue;
    }
    const h = Math.max(prev.height, item.height, 1);
    const prevEnd = prev.x + prev.width;
    const last = prev.str.at(-1);
    const composed = last === undefined || !/\p{L}/u.test(last) ? "" : (last + mark).normalize("NFC");
    // The accent is kerned BACK over the letter it follows: it starts clearly left of that letter's end (about 0.4
    // heights on the real papers) and on the same baseline. An accent that starts at the item's end or later, or sits
    // raised (a superscript mark, an accent meant for the NEXT letter), is not this layout and is left alone.
    const near = Math.abs(prev.y - item.y) <= 0.2 * h && item.x >= prevEnd - 1.2 * h && item.x <= prevEnd - 0.15 * h;
    if (!near || [...composed].length !== 1) {
      out.push(item);
      continue;
    }
    let rest = item.str.slice(1);
    if (rest.startsWith(" ") && /^\p{Ll}/u.test(rest.slice(1))) {
      const fragment = /^\p{L}+/u.exec(rest.slice(1))?.[0] ?? "";
      if (!PARTICLES.has(fragment)) rest = rest.slice(1);
    }
    out[out.length - 1] = { ...prev, str: prev.str.slice(0, -1) + composed };
    if (rest !== "") out.push({ ...item, str: rest });
  }
  return out;
}
