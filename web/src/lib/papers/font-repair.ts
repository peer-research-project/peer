// 2-B8 (ruling 6, M2): characters of fonts that carry no Unicode map.
//
// An embedded Type1 font with no /ToUnicode and glyph names that are only the code ("C174", "p35", "H11021")
// gives pdf.js nothing to read but the code, so it prints the code as a character (ASCII as itself, above 127
// through a Mac Roman table): a degree sign comes out as ">=", a plus as "z", the fi ligature as "Æ". The page
// shows the right shape; the text layer has the wrong letter. No engine has the true character; only the glyph's
// shape does. Four layers, each falling to the next, all deterministic (no model, no network, no dependency):
//
//   L0  find the fonts: parse the font program pdf.js built (its glyph names survive in the CFF charset) and call
//       a font "unmapped" when at least half its glyph names are code-like AND pdf.js's text for the glyphs it
//       drew is only the code's own fallback (a font that has a /ToUnicode map breaks that pattern).
//   L1  repair what was verified: `font-repair-table.json`, keyed (font base name, original char code, width) ->
//       characters, used only in unmapped fonts. Every entry was checked against a render of the page.
//   L2  codes above 127 of a font that is clearly text become a private-use code, so `ligatures.ts` can learn
//       fi / fl from the paper's own words; what is not learned is turned into the marker at the end.
//   L3  every other glyph of an unmapped font becomes `UNREADABLE_GLYPH`, never the guess. ASCII of a font that is
//       clearly text (a same-font run of five letters or more) is trusted: there the code is the letter.
//
// The key is the glyph's own code from pdf.js's operator list (`originalCharCode`), not the printed character.

import { UNREADABLE_GLYPH } from "@/lib/text/unreadable";
import TABLE from "./font-repair-table.json";
import { CFF_STANDARD_STRINGS, isSpaceGlyphName, textOfGlyphName } from "./glyph-names";

/** A glyph pdf.js drew: the font's own code, the width the PDF gave it (1/1000 em) and the text pdf.js reports. */
export interface DrawnGlyph {
  code: number;
  width: number;
  unicode: string;
}

/**
 * A glyph pdf.js read as white space although it is not the font's space (ruling 23): pdf.js drops such a glyph from
 * the text it returns and only moves along, so nothing of it is left in the text items. Where it was drawn is kept
 * here (page coordinates, as the text items have them) so the glyph can be put back where it stood.
 */
export interface StrayGlyph {
  font: string;
  glyph: DrawnGlyph;
  /** pdf.js's own character for the glyph in the font program it built (a private-use code). */
  fontChar: string;
  x: number;
  y: number;
  /** The glyph's height on the page (the font size as drawn) and its width. */
  height: number;
  width: number;
}

/** What `readPageGlyphs` finds on a page: for each pdf.js font id, the glyphs drawn in it. */
export type PageGlyphs = Map<string, DrawnGlyph[]>;

/** The page-level facts that come out of the same operator list (item 6 reads them too). */
export interface PageOps {
  glyphs: PageGlyphs;
  /** Glyphs drawn with a white-space text and a code other than 32, with where they stand; `notePage` judges them. */
  strays: StrayGlyph[];
  /** Text is drawn with text render mode 3 (invisible) on this page: the mark of an OCR text layer. */
  invisibleText: boolean;
  /** One picture covers (at least 80 percent of) the page: the scan the invisible text sits over. */
  fullPageImage: boolean;
}

/** The pdf.js operator numbers this module reads (`OPS` of the resolved pdf.js has them all). */
export interface OpNumbers {
  setFont: number;
  save?: number;
  restore?: number;
  transform?: number;
  setTextRenderingMode?: number;
  paintImageXObject?: number;
  paintInlineImageXObject?: number;
  paintImageXObjectRepeat?: number;
  paintFormXObjectBegin?: number;
  paintFormXObjectEnd?: number;
  beginText?: number;
  setCharSpacing?: number;
  setWordSpacing?: number;
  setHScale?: number;
  setLeading?: number;
  setTextRise?: number;
  moveText?: number;
  setLeadingMoveText?: number;
  setTextMatrix?: number;
  nextLine?: number;
  showText?: number;
  showSpacedText?: number;
  nextLineShowText?: number;
  nextLineSetSpacingShowText?: number;
}

/** A picture counts as the page's scan when its drawn area is at least this share of the page. */
const FULL_PAGE_SHARE = 0.8;

type Matrix = [number, number, number, number, number, number];
/** `m` applied after `ctm` (PDF: the new CTM is m x CTM). */
function multiply(m: Matrix, ctm: Matrix): Matrix {
  return [
    m[0] * ctm[0] + m[1] * ctm[2],
    m[0] * ctm[1] + m[1] * ctm[3],
    m[2] * ctm[0] + m[3] * ctm[2],
    m[2] * ctm[1] + m[3] * ctm[3],
    m[4] * ctm[0] + m[5] * ctm[2] + ctm[4],
    m[4] * ctm[1] + m[5] * ctm[3] + ctm[5],
  ];
}
// pdf.js hands the text matrix over as a Float32Array and the CTM as a plain array: both are read.
const isMatrix = (v: unknown): v is Matrix =>
  (Array.isArray(v) || (ArrayBuffer.isView(v) && !(v instanceof DataView))) &&
  (v as ArrayLike<unknown>).length >= 6 &&
  Array.from(v as ArrayLike<unknown>).slice(0, 6).every((n) => typeof n === "number");

// ---- L0: the font program's glyph names ------------------------------------------------------------------

/** A name that is only a code: one or two letters and digits ("C174", "p35", "H11021", "g12"). */
const CODE_LIKE_NAME = /^[A-Za-z]{1,2}\d{1,6}$/;
/** The share of a font's glyph names that must be code-like for it to count as nameless. */
const CODE_LIKE_SHARE = 0.5;

const u16 = (b: Uint8Array, o: number) => ((b[o] ?? 0) << 8) | (b[o + 1] ?? 0);
const u32 = (b: Uint8Array, o: number) => u16(b, o) * 65536 + u16(b, o + 2);

/** An INDEX of the CFF format: where its items start (absolute offsets) and where it ends. */
function readIndex(b: Uint8Array, at: number): { starts: number[]; end: number } {
  const count = u16(b, at);
  if (count === 0) return { starts: [], end: at + 2 };
  const offSize = b[at + 2] ?? 1;
  const read = (i: number) => {
    let v = 0;
    for (let k = 0; k < offSize; k++) v = v * 256 + (b[at + 3 + i * offSize + k] ?? 0);
    return v;
  };
  const base = at + 3 + (count + 1) * offSize - 1;
  const starts: number[] = [];
  for (let i = 0; i <= count; i++) starts.push(base + read(i));
  return { starts, end: base + read(count) };
}

/** The CFF table of an OpenType file, or the bytes themselves when they are bare CFF. */
function cffOf(data: Uint8Array): Uint8Array | null {
  if (data.length < 12) return null;
  const tag = String.fromCharCode(data[0] ?? 0, data[1] ?? 0, data[2] ?? 0, data[3] ?? 0);
  if (tag === "OTTO") {
    const tables = u16(data, 4);
    for (let i = 0; i < tables; i++) {
      const rec = 12 + i * 16;
      const name = String.fromCharCode(data[rec] ?? 0, data[rec + 1] ?? 0, data[rec + 2] ?? 0, data[rec + 3] ?? 0);
      if (name === "CFF ") return data.subarray(u32(data, rec + 8), u32(data, rec + 8) + u32(data, rec + 12));
    }
    return null;
  }
  return data[0] === 1 ? data : null;
}

/** The Top DICT's operators as operator -> numbers (charset 15, CharStrings 17, ROS 12 30). */
function topDict(b: Uint8Array, from: number, to: number): Map<number, number[]> {
  const out = new Map<number, number[]>();
  let operands: number[] = [];
  let i = from;
  while (i < to) {
    const b0 = b[i] ?? 0;
    if (b0 <= 21) {
      let op = b0;
      i++;
      if (b0 === 12) op = 1200 + (b[i++] ?? 0);
      out.set(op, operands);
      operands = [];
    } else if (b0 === 28) {
      let v = u16(b, i + 1);
      if (v > 32767) v -= 65536;
      operands.push(v);
      i += 3;
    } else if (b0 === 29) {
      let v = u32(b, i + 1);
      if (v > 2147483647) v -= 4294967296;
      operands.push(v);
      i += 5;
    } else if (b0 === 30) {
      i++;
      while (i < to) {
        const n = b[i++] ?? 0;
        if ((n & 0x0f) === 0x0f || n >> 4 === 0x0f) break;
      }
      operands.push(0);
    } else if (b0 >= 32 && b0 <= 246) {
      operands.push(b0 - 139);
      i++;
    } else if (b0 >= 247 && b0 <= 250) {
      operands.push((b0 - 247) * 256 + (b[i + 1] ?? 0) + 108);
      i += 2;
    } else if (b0 >= 251 && b0 <= 254) {
      operands.push(-(b0 - 251) * 256 - (b[i + 1] ?? 0) - 108);
      i += 2;
    } else {
      i++;
    }
  }
  return out;
}

/**
 * How many of a CFF font program's glyph names are code-like, out of the glyphs that have a name of their own
 * (a standard name such as "one" or "plus" is a real name and counts as ordinary). null when the data is not a
 * name-keyed CFF font (a TrueType font, a CID-keyed one, or something unreadable): such a font is never flagged.
 */
export function codeLikeGlyphNames(data: Uint8Array | undefined): { names: number; codeLike: number } | null {
  try {
    if (!data) return null;
    const cff = cffOf(data);
    if (!cff || cff.length < 8) return null;
    const hdrSize = cff[2] ?? 4;
    const nameIdx = readIndex(cff, hdrSize);
    const topIdx = readIndex(cff, nameIdx.end);
    const strIdx = readIndex(cff, topIdx.end);
    if (topIdx.starts.length < 2) return null;
    const top = topDict(cff, topIdx.starts[0] as number, topIdx.starts[1] as number);
    if (top.has(1230)) return null; // ROS: CID-keyed, no glyph names
    const charStrings = top.get(17)?.[0];
    const charsetAt = top.get(15)?.[0] ?? 0;
    if (!charStrings || charsetAt <= 2) return null; // predefined charsets: standard names only
    const glyphs = readIndex(cff, charStrings).starts.length - 1;
    const sids: number[] = [];
    const format = cff[charsetAt] ?? 0;
    let p = charsetAt + 1;
    if (format === 0) {
      for (let g = 1; g < glyphs; g++, p += 2) sids.push(u16(cff, p));
    } else if (format === 1 || format === 2) {
      while (sids.length < glyphs - 1 && p < cff.length) {
        const first = u16(cff, p);
        const left = format === 1 ? (cff[p + 2] ?? 0) : u16(cff, p + 2);
        p += format === 1 ? 3 : 4;
        for (let k = 0; k <= left && sids.length < glyphs - 1; k++) sids.push(first + k);
      }
    } else return null;
    let names = 0;
    let codeLike = 0;
    for (const sid of sids) {
      if (sid < 391) continue; // a standard string: a real glyph name
      const from = strIdx.starts[sid - 391];
      const to = strIdx.starts[sid - 390];
      if (from === undefined || to === undefined) continue;
      names++;
      let text = "";
      for (let k = from; k < to; k++) text += String.fromCharCode(cff[k] ?? 0);
      if (CODE_LIKE_NAME.test(text)) codeLike++;
    }
    // Glyphs with a standard name are ordinary names too.
    const ordinary = sids.filter((s) => s < 391).length;
    return { names: names + ordinary, codeLike };
  } catch {
    return null;
  }
}

/** What a font program says about one glyph: its name, and how many bytes its outline is (a space has almost none). */
export interface GlyphFacts {
  name: string | null;
  outlineBytes: number;
}

/** The glyph id a character of the font's cmap (format 4 or 6) maps to, or 0. */
function gidOf(data: Uint8Array, code: number): number {
  if (data.length < 12) return 0;
  const tables = u16(data, 4);
  for (let i = 0; i < tables; i++) {
    const rec = 12 + i * 16;
    if (String.fromCharCode(data[rec] ?? 0, data[rec + 1] ?? 0, data[rec + 2] ?? 0, data[rec + 3] ?? 0) !== "cmap") continue;
    const cmap = u32(data, rec + 8);
    const subtables = u16(data, cmap + 2);
    for (let t = 0; t < subtables; t++) {
      const at = cmap + u32(data, cmap + 4 + t * 8 + 4);
      const format = u16(data, at);
      if (format === 6) {
        const first = u16(data, at + 6);
        const count = u16(data, at + 8);
        if (code >= first && code < first + count) return u16(data, at + 10 + (code - first) * 2);
      } else if (format === 4) {
        const segs = u16(data, at + 6) / 2;
        const ends = at + 14;
        const starts = ends + segs * 2 + 2;
        const deltas = starts + segs * 2;
        const ranges = deltas + segs * 2;
        for (let k = 0; k < segs; k++) {
          if (code > u16(data, ends + k * 2)) continue;
          if (code < u16(data, starts + k * 2)) break;
          const range = u16(data, ranges + k * 2);
          if (range === 0) return (code + u16(data, deltas + k * 2)) & 0xffff;
          const gid = u16(data, ranges + k * 2 + range + (code - u16(data, starts + k * 2)) * 2);
          return gid === 0 ? 0 : (gid + u16(data, deltas + k * 2)) & 0xffff;
        }
      }
    }
  }
  return 0;
}

/**
 * The name and the outline size of the glyph pdf.js drew with `fontChar` (its own code for the glyph in the font
 * program it built), read from the CFF program. null when the font is not a name-keyed CFF font or the glyph is not
 * found: a font this module cannot read is left as pdf.js gave it.
 */
export function glyphFactsOf(data: Uint8Array | undefined, fontChar: string): GlyphFacts | null {
  try {
    if (!data || fontChar === "") return null;
    const cff = cffOf(data);
    if (!cff || data[0] === 1) return null;
    const gid = gidOf(data, fontChar.codePointAt(0) ?? 0);
    return gid === 0 ? null : cffGlyphFacts(cff, gid);
  } catch {
    return null;
  }
}

/** The name and the outline size of glyph number `gid` (0 is .notdef) of a name-keyed CFF program. */
export function cffGlyphFacts(cff: Uint8Array, gid: number): GlyphFacts | null {
  try {
    if (cff.length < 8 || gid < 1) return null;
    const hdrSize = cff[2] ?? 4;
    const nameIdx = readIndex(cff, hdrSize);
    const topIdx = readIndex(cff, nameIdx.end);
    const strIdx = readIndex(cff, topIdx.end);
    if (topIdx.starts.length < 2) return null;
    const top = topDict(cff, topIdx.starts[0] as number, topIdx.starts[1] as number);
    if (top.has(1230)) return null;
    const charStrings = top.get(17)?.[0];
    const charsetAt = top.get(15)?.[0] ?? 0;
    if (!charStrings || charsetAt <= 2) return null;
    const outlines = readIndex(cff, charStrings).starts;
    const from = outlines[gid];
    const to = outlines[gid + 1];
    if (from === undefined || to === undefined) return null;
    // The charset gives each glyph its string id. The format leaves .notdef out (glyph 1 is the first entry), but
    // the programs pdf.js rebuilds list it first (a first entry of 0): then glyph n is entry n.
    const format = cff[charsetAt] ?? 0;
    const firstEntry = format === 0 ? u16(cff, charsetAt + 1) : format === 1 || format === 2 ? u16(cff, charsetAt + 1) : -1;
    if (firstEntry < 0) return null;
    const entry = firstEntry === 0 ? gid : gid - 1;
    let p = charsetAt + 1;
    let sid = -1;
    if (format === 0) {
      sid = u16(cff, p + entry * 2);
    } else {
      let seen = 0;
      while (p < cff.length && sid < 0) {
        const first = u16(cff, p);
        const left = format === 1 ? (cff[p + 2] ?? 0) : u16(cff, p + 2);
        p += format === 1 ? 3 : 4;
        if (entry < seen + left + 1) sid = first + (entry - seen);
        seen += left + 1;
      }
    }
    let name: string | null = null;
    if (sid >= 0 && sid < CFF_STANDARD_STRINGS.length) name = CFF_STANDARD_STRINGS[sid] ?? null;
    else if (sid >= CFF_STANDARD_STRINGS.length) {
      const a = strIdx.starts[sid - CFF_STANDARD_STRINGS.length];
      const b = strIdx.starts[sid - CFF_STANDARD_STRINGS.length + 1];
      if (a !== undefined && b !== undefined) {
        name = "";
        for (let k = a; k < b; k++) name += String.fromCharCode(cff[k] ?? 0);
      }
    }
    return { name, outlineBytes: to - from };
  } catch {
    return null;
  }
}

/** Whether a font program's glyph names are mostly codes. */
export function hasCodeOnlyGlyphNames(data: Uint8Array | undefined): boolean {
  const facts = codeLikeGlyphNames(data);
  return facts !== null && facts.names > 0 && facts.codeLike / facts.names >= CODE_LIKE_SHARE;
}

// ---- reading the glyphs a page draws ----------------------------------------------------------------------

/** Mac Roman, codes 128-255: what pdf.js prints for a code above 127 when it knows nothing else. */
const MAC_ROMAN_HIGH =
  "ÄÅÇÉÑÖÜáàâäãåçéèêëíìîïñóòôöõúùûü†°¢£§•¶ß®©™´¨≠ÆØ∞±≤≥¥µ∂∑∏π∫ªºΩæø¿¡¬√ƒ≈∆«»… ÀÃÕŒœ–—“”‘’÷◊ÿŸ⁄€‹›ﬁﬂ‡·‚„‰ÂÊÁËÈÍÎÏÌÓÔÒÚÛÙıˆ˜¯˘˙˚¸˝˛ˇ";

/** Whether `unicode` is only what pdf.js falls back to for `code` when the font gives it no better. */
function isFallbackText(code: number, unicode: string): boolean {
  if (unicode.length === 0) return true;
  if (code < 128) return unicode === String.fromCharCode(code);
  if (code > 255) return false;
  return unicode.normalize("NFKC") === (MAC_ROMAN_HIGH[code - 128] ?? "").normalize("NFKC");
}

/** What a glyph object of pdf.js's operator list looks like (the part this module reads). */
interface RawGlyph {
  originalCharCode?: unknown;
  unicode?: unknown;
  width?: unknown;
  isSpace?: unknown;
  fontChar?: unknown;
}

function asGlyph(value: unknown): DrawnGlyph | null {
  if (!value || typeof value !== "object") return null;
  const g = value as RawGlyph;
  if (typeof g.originalCharCode !== "number" || typeof g.unicode !== "string") return null;
  return { code: g.originalCharCode, width: typeof g.width === "number" ? g.width : 0, unicode: g.unicode };
}

interface PdfjsPage {
  view?: number[];
  getOperatorList(): Promise<{ fnArray: number[]; argsArray: unknown[] }>;
  commonObjs: { get(id: string): unknown };
}

/**
 * One page's operator list, read: the glyphs drawn in each font (by pdf.js's own font id). pdf.js has already
 * decoded each string of text into glyph objects with the code, the width and the Unicode it reports; reading
 * them costs the one `getOperatorList` call (6-70 ms a page).
 */
export async function readPageOps(page: PdfjsPage, ops: OpNumbers): Promise<PageOps | null> {
  let list: { fnArray: number[]; argsArray: unknown[] };
  try {
    list = await page.getOperatorList();
  } catch {
    return null;
  }
  const glyphs: PageGlyphs = new Map();
  const strays: StrayGlyph[] = [];
  let font = "";
  const view = page.view ?? [0, 0, 0, 0];
  const pageArea = Math.abs((view[2] ?? 0) - (view[0] ?? 0)) * Math.abs((view[3] ?? 0) - (view[1] ?? 0));
  let ctm: Matrix = [1, 0, 0, 1, 0, 0];
  const saved: Matrix[] = [];
  let invisibleText = false;
  let fullPageImage = false;
  // The text state the glyph positions need (PDF 9.3, 9.4): where the next glyph is drawn is the text matrix, which
  // moves with every glyph and is reset by the positioning operators.
  let tm: Matrix = [1, 0, 0, 1, 0, 0];
  let tlm: Matrix = [1, 0, 0, 1, 0, 0];
  let size = 1;
  let charSpacing = 0;
  let wordSpacing = 0;
  let hScale = 1;
  let leading = 0;
  const num = (v: unknown) => (typeof v === "number" ? v : 0);
  const moveLine = (tx: number, ty: number) => {
    tlm = multiply([1, 0, 0, 1, tx, ty], tlm);
    tm = tlm;
  };
  /** Read one string of glyphs (pdf.js: glyph objects, and numbers that move along by 1/1000 of the font size). */
  const showGlyphs = (parts: unknown[]) => {
    for (const part of parts) {
      if (typeof part === "number") {
        tm = multiply([1, 0, 0, 1, (-part / 1000) * size * hScale, 0], tm);
        continue;
      }
      const glyph = asGlyph(part);
      if (!glyph) continue;
      const seen = glyphs.get(font);
      if (seen) seen.push(glyph);
      else glyphs.set(font, [glyph]);
      const fontChar = (part as RawGlyph).fontChar;
      if (glyph.code !== 32 && glyph.width > 0 && typeof fontChar === "string" && fontChar !== "" && /^\s+$/.test(glyph.unicode)) {
        const at = multiply(tm, ctm);
        strays.push({
          font,
          glyph,
          fontChar,
          x: at[4],
          y: at[5],
          height: Math.abs(size) * Math.hypot(at[2], at[3]),
          width: (glyph.width / 1000) * Math.abs(size) * hScale * Math.hypot(at[0], at[1]),
        });
      }
      const advance = ((glyph.width / 1000) * size + charSpacing + (glyph.code === 32 ? wordSpacing : 0)) * hScale;
      tm = multiply([1, 0, 0, 1, advance, 0], tm);
    }
  };
  for (let i = 0; i < list.fnArray.length; i++) {
    const args = list.argsArray[i];
    const fn = list.fnArray[i];
    if (fn === ops.save) saved.push(ctm);
    else if (fn === ops.restore) ctm = saved.pop() ?? ctm;
    else if (fn === ops.transform && isMatrix(args)) ctm = multiply(args, ctm);
    else if (fn === ops.paintFormXObjectBegin && Array.isArray(args)) {
      saved.push(ctm);
      if (isMatrix(args[0])) ctm = multiply(args[0], ctm);
    } else if (fn === ops.paintFormXObjectEnd) ctm = saved.pop() ?? ctm;
    else if (fn === ops.setTextRenderingMode && Array.isArray(args) && args[0] === 3) invisibleText = true;
    else if (
      (fn === ops.paintImageXObject || fn === ops.paintInlineImageXObject || fn === ops.paintImageXObjectRepeat) &&
      pageArea > 0 &&
      Math.abs(ctm[0] * ctm[3] - ctm[1] * ctm[2]) >= FULL_PAGE_SHARE * pageArea
    ) {
      fullPageImage = true;
    }
    if (fn === ops.beginText) {
      tm = [1, 0, 0, 1, 0, 0];
      tlm = tm;
    } else if (fn === ops.setTextMatrix && (isMatrix(args) || (Array.isArray(args) && isMatrix(args[0])))) {
      // pdf.js gives the six numbers as the one argument (a Float32Array) or as six.
      const m = (isMatrix(args) ? args : (args as unknown[])[0]) as ArrayLike<number>;
      tm = [m[0] as number, m[1] as number, m[2] as number, m[3] as number, m[4] as number, m[5] as number];
      tlm = tm;
    } else if (fn === ops.moveText && Array.isArray(args)) moveLine(num(args[0]), num(args[1]));
    else if (fn === ops.setLeadingMoveText && Array.isArray(args)) {
      leading = -num(args[1]);
      moveLine(num(args[0]), num(args[1]));
    } else if (fn === ops.nextLine) moveLine(0, -leading);
    else if (fn === ops.setLeading && Array.isArray(args)) leading = num(args[0]);
    else if (fn === ops.setCharSpacing && Array.isArray(args)) charSpacing = num(args[0]);
    else if (fn === ops.setWordSpacing && Array.isArray(args)) wordSpacing = num(args[0]);
    else if (fn === ops.setHScale && Array.isArray(args)) hScale = num(args[0]) / 100;
    if (fn === ops.setFont) {
      font = Array.isArray(args) ? String(args[0]) : "";
      if (Array.isArray(args)) size = num(args[1]);
      continue;
    }
    if (!font || !Array.isArray(args)) continue;
    if (fn === ops.nextLineShowText || fn === ops.nextLineSetSpacingShowText) {
      if (fn === ops.nextLineSetSpacingShowText) {
        wordSpacing = num(args[0]);
        charSpacing = num(args[1]);
      }
      moveLine(0, -leading);
    }
    const shown = fn === ops.nextLineSetSpacingShowText ? args[2] : args[0];
    if (fn === ops.showText || fn === ops.showSpacedText || fn === ops.nextLineShowText || fn === ops.nextLineSetSpacingShowText) {
      if (Array.isArray(shown)) showGlyphs(shown as unknown[]);
    }
  }
  return { glyphs, strays, invisibleText, fullPageImage };
}

// ---- the font table (L1) ---------------------------------------------------------------------------------

/** One verified entry: the glyph's width (1/1000 em) and what it really is. */
interface TableEntry {
  w: number;
  c: string;
  /** For a glyph whose shape serves two letters (the v-shaped nu): this text when it does not stand between letters. */
  or?: string;
}
const WIDTH_TOLERANCE = 6;
const FONT_TABLE = TABLE as unknown as { fonts: Record<string, Record<string, TableEntry[]>> };

/** A font's name without its subset prefix ("ABCDEF+AdvP497E2" -> "AdvP497E2"). */
export function fontBaseName(name: string): string {
  return name.replace(/^[A-Z]{6}\+/, "");
}

/** The verified text for a glyph of an unmapped font, or null when the table does not hold it. */
export function tableLookup(base: string, code: number, width: number): TableEntry | null {
  const entries = FONT_TABLE.fonts[base]?.[String(code)];
  if (!entries) return null;
  for (const entry of entries) if (Math.abs(entry.w - width) <= WIDTH_TOLERANCE) return entry;
  return null;
}

// ---- deciding and rewriting ------------------------------------------------------------------------------

/** pdf.js's id of a font object and what is known about it across the pages read. */
interface FontMeta {
  base: string;
  namesCodeOnly: boolean;
  /** Glyph tallies over the pages read: how many were not a space, and how many printed only the code's fallback. */
  glyphs: number;
  fallback: number;
  /** The font program pdf.js built (read for the names and outlines of glyphs it handed over as spaces). */
  data?: Uint8Array;
}

/** A glyph pdf.js handed over as a space that has an outline of its own: what it needs to be put back (ruling 23). */
interface StrayPlan {
  font: string;
  code: number;
  width: number;
  /** The glyph's name in the font program, when the program has one. */
  name: string | null;
  x: number;
  y: number;
  height: number;
  advance: number;
}

/** A glyph whose outline is at least this many bytes has ink: a space is a width and an end mark. */
const INK_BYTES = 10;

/** Share of a font's drawn glyphs that must print only the fallback for it to count as unmapped. */
const FALLBACK_SHARE = 0.9;
/** A same-font run of this many ASCII letters marks a font as text (`textLike`). */
const TEXT_RUN = 5;
const LETTER_RUN = new RegExp(`[A-Za-z]{${TEXT_RUN}}`);
/** The ASCII a text font's code is trusted for: in a font that shows words, the code of a printable ASCII glyph is that character. */
const TRUSTED_ASCII = /^[ -~]$/;

/** A text item as `readPdf` holds it before it is rewritten. */
export interface RepairItem {
  str: string;
  fontName: string;
  x: number;
  y: number;
  height: number;
  width: number;
}

/**
 * Collects, page by page, what the repair needs; then `repair` rewrites the items of the unmapped fonts. One per
 * document read.
 */
export class FontRepair {
  private readonly metas = new Map<string, FontMeta>();
  private readonly perPage: PageGlyphs[] = [];
  /** Per page: the glyphs pdf.js read as spaces that are not (see `StrayPlan`). */
  private readonly strayPages: StrayPlan[][] = [];
  /** Per font base: whether it has shown a same-font run of letters (so is text) on any item. */
  private readonly textBases = new Set<string>();
  /** Private-use codes handed out for unmapped text-font codes above 127, and what each one is. */
  private readonly privateUse = new Map<string, string>();
  /** The private-use characters handed out (see `sweepUnlearned`). */
  readonly privateChars = new Set<string>();
  /**
   * For the private-use characters handed out for a ligature code (ruling 16): which family each belongs to, "the
   * control code 0x1B", whatever the font. A typesetter's fonts of one family (body, bold heading, italic) set the same
   * ligature at the same code, but each font has its own character here, so a heading's character may have only one
   * word to vote with; `learnLigatures` lets a character borrow the settled reading of a sibling (ruling 23).
   */
  private readonly families = new Map<string, string>();
  /** Glyphs replaced by the marker, for the document's `textQuality.unmappedGlyphs`. */
  marked = 0;
  /** Whether any font of the document was found unmapped (so the rewrite has anything to do). */
  anyUnmapped = false;

  /** Note a page: read each font of its glyphs once, and tally how its glyphs print. */
  notePage(
    commonObjs: { get(id: string): unknown },
    glyphs: PageGlyphs | null,
    textFontIds: Iterable<string> = [],
    strays: StrayGlyph[] = [],
  ): void {
    this.perPage.push(glyphs ?? new Map());
    this.strayPages.push([]);
    // A font the page's text uses that its glyphs never showed (or whose list could not be read) is taken as an
    // ordinary one: it is not read again on every page.
    for (const id of textFontIds) if (!this.metas.has(id) && !glyphs?.has(id)) this.metas.set(id, { base: "", namesCodeOnly: false, glyphs: 0, fallback: 0 });
    if (!glyphs) return;
    for (const [id, drawn] of glyphs) {
      let meta = this.metas.get(id);
      if (!meta) {
        let font: { name?: unknown; data?: unknown } | null = null;
        try {
          font = commonObjs.get(id) as { name?: unknown; data?: unknown } | null;
        } catch {
          font = null;
        }
        const data = font?.data instanceof Uint8Array ? font.data : undefined;
        meta = {
          base: typeof font?.name === "string" ? fontBaseName(font.name) : "",
          namesCodeOnly: hasCodeOnlyGlyphNames(data),
          glyphs: 0,
          fallback: 0,
          data,
        };
        this.metas.set(id, meta);
      }
      if (!meta.namesCodeOnly) continue;
      for (const g of drawn) {
        if (g.code === 32 || /^\s*$/.test(g.unicode)) continue;
        meta.glyphs++;
        if (isFallbackText(g.code, g.unicode)) meta.fallback++;
      }
    }
    this.noteStrays(strays);
  }

  /** Judge the glyphs read as spaces: those with an outline (and not named as a space) are kept to be put back. */
  private noteStrays(strays: StrayGlyph[]): void {
    const plans = this.strayPages[this.strayPages.length - 1] as StrayPlan[];
    for (const stray of strays) {
      const meta = this.metas.get(stray.font);
      const facts = meta ? glyphFactsOf(meta.data, stray.fontChar) : null;
      // A font this module cannot read, an outline with no ink, a glyph named as a space: pdf.js's space stands.
      if (!meta || !facts || facts.outlineBytes < INK_BYTES) continue;
      if (facts.name !== null && isSpaceGlyphName(facts.name)) continue;
      plans.push({
        font: stray.font,
        code: stray.glyph.code,
        width: stray.glyph.width,
        name: facts.name,
        x: stray.x,
        y: stray.y,
        height: stray.height,
        advance: stray.width,
      });
      // In a font with code-only names such a glyph printed the code's own fallback, as every glyph of an unmapped font.
      if (meta.namesCodeOnly) {
        meta.glyphs++;
        if (isFallbackText(stray.glyph.code, stray.glyph.unicode)) meta.fallback++;
      }
    }
  }

  /**
   * Whether a page whose text uses the fonts `ids` has to have its operator list read: a font not seen yet may be an
   * unmapped one, and one whose glyph names are code-only may be. A page whose fonts are all known to have real glyph
   * names cannot hold an unmapped glyph, so its operator list (the costly part on a figure-heavy page) is skipped.
   */
  needsOps(ids: Iterable<string>): boolean {
    for (const id of ids) {
      const meta = this.metas.get(id);
      if (!meta || meta.namesCodeOnly) return true;
    }
    return false;
  }

  /** Whether the font object `id` is an unmapped one. */
  isUnmapped(id: string): boolean {
    const meta = this.metas.get(id);
    return !!meta && meta.namesCodeOnly && meta.glyphs > 0 && meta.fallback / meta.glyphs >= FALLBACK_SHARE;
  }

  /** For review tools and tests: the unmapped fonts found, each with the glyphs drawn in it (code, width, text, count). */
  describe(): Array<{ base: string; id: string; glyphs: Array<{ code: number; width: number; unicode: string; count: number }> }> {
    const out = new Map<string, { base: string; id: string; glyphs: Map<string, { code: number; width: number; unicode: string; count: number }> }>();
    this.perPage.forEach((page) => {
      for (const [id, drawn] of page) {
        if (!this.isUnmapped(id)) continue;
        const entry = out.get(id) ?? { base: this.baseOf(id), id, glyphs: new Map() };
        out.set(id, entry);
        for (const g of drawn) {
          const key = `${g.code}|${g.width}`;
          const had = entry.glyphs.get(key);
          if (had) had.count++;
          else entry.glyphs.set(key, { ...g, count: 1 });
        }
      }
    });
    return [...out.values()].map((e) => ({ base: e.base, id: e.id, glyphs: [...e.glyphs.values()].sort((a, b) => a.code - b.code) }));
  }

  baseOf(id: string): string {
    return this.metas.get(id)?.base ?? "";
  }

  /** Decide, for every unmapped font base, whether the paper shows it to be a text font (the five-letter run). */
  private decideTextFonts(pages: ReadonlyArray<ReadonlyArray<RepairItem>>): void {
    for (const items of pages) {
      for (const item of items) {
        if (!this.isUnmapped(item.fontName)) continue;
        if (LETTER_RUN.test(item.str)) this.textBases.add(this.baseOf(item.fontName));
      }
    }
  }

  /**
   * Rewrite `pages` (their items, in place of the originals): the glyphs of every unmapped font become verified
   * text, a private-use code for the ligature learner, or the marker. Returns the pages, the same objects when no
   * font is unmapped.
   */
  repair<T extends RepairItem>(pages: ReadonlyArray<ReadonlyArray<T>>): T[][] {
    for (const id of this.metas.keys()) if (this.isUnmapped(id)) this.anyUnmapped = true;
    const rewritten = this.anyUnmapped ? this.rewriteUnmapped(pages) : pages.map((items) => [...items]);
    return rewritten.map((items, p) => this.putBackStrays(items, this.strayPages[p] ?? []));
  }

  private rewriteUnmapped<T extends RepairItem>(pages: ReadonlyArray<ReadonlyArray<T>>): T[][] {
    this.decideTextFonts(pages);
    const used = new Set<string>();
    for (const items of pages) for (const item of items) for (const ch of item.str) used.add(ch);
    return pages.map((items, p) => {
      const glyphs = this.perPage[p] ?? new Map();
      const rewritten = items.map((item) => {
        if (!this.isUnmapped(item.fontName)) return item;
        const str = this.rewrite(item.str, item.fontName, glyphs.get(item.fontName) ?? [], used);
        return str === item.str ? item : { ...item, str };
      });
      return resolveAmbiguous(rewritten);
    });
  }

  /**
   * Ruling 23: the glyphs pdf.js read as spaces although they have an outline come back as items of their own, where
   * they stood on the page. Their text is the glyph's standard name's character, else the verified table's (unmapped
   * fonts only), else the marker: never the silent space that turned "proportional to |eta|" into "proportional to eta".
   */
  private putBackStrays<T extends RepairItem>(items: T[], plans: StrayPlan[]): T[] {
    if (plans.length === 0) return items;
    const out = [...items];
    for (const plan of plans) {
      const str = this.strayText(plan);
      const height = Math.max(plan.height, 1);
      // Where it goes. A mark that stands inside the x-range of a letter's item, a little above or below its baseline
      // (the ring of an angstrom sign), is written into that item's text, after the word it stands over (the place is
      // found by its share of the item's width; items are text of one piece, so it is placed by word, not by letter).
      // A glyph in the line (a times sign, a bar) stands in a gap after an item of the same baseline: it becomes an item
      // after that one, on its own baseline (the outline orders a line by x).
      let host = -1;
      let nearest = Number.POSITIVE_INFINITY;
      for (let i = 0; i < out.length; i++) {
        const item = out[i] as T;
        const dy = Math.abs(item.y - plan.y);
        if (
          dy <= 0.5 * height &&
          dy <= nearest &&
          plan.x >= item.x - 0.1 * height &&
          plan.x <= item.x + item.width - 0.15 * height &&
          item.str.trim() !== ""
        ) {
          nearest = dy;
          host = i;
        }
      }
      if (host >= 0) {
        const item = out[host] as T;
        out[host] = { ...item, str: insertAtWord(item.str, (plan.x - item.x) / Math.max(item.width, 1e-6), str) };
        continue;
      }
      let at = -1;
      let mate = -1;
      for (let i = 0; i < out.length; i++) {
        const item = out[i] as T;
        if (Math.abs(item.y - plan.y) > 0.35 * height || item.str.trim() === "") continue;
        const near = item.x <= plan.x + 0.05 * height && plan.x <= item.x + item.width + 3 * height;
        if (near) at = i;
        if (!near && !(item.x > plan.x && item.x <= plan.x + plan.advance + 3 * height)) continue;
        // The neighbour whose baseline is nearest (a script beside it is not the line's own), the taller one on a tie.
        const m = mate >= 0 ? (out[mate] as T) : null;
        const better =
          m === null ||
          Math.abs(item.y - plan.y) < Math.abs(m.y - plan.y) - 0.05 ||
          (Math.abs(Math.abs(item.y - plan.y) - Math.abs(m.y - plan.y)) <= 0.05 && item.height > m.height);
        if (better) mate = i;
      }
      // A glyph with no text beside it on its line (a piece of a tall bracket or radical in a display) stays dropped,
      // as pdf.js had it: set on a row of its own it would split the equation it belongs to.
      if (mate < 0) continue;
      // Ruling 26: it joins its neighbour's row, on the neighbour's own baseline and height. A glyph set a hair off the
      // baseline (a bracket piece, a bar) is not allowed to open a row of its own, or to chain two rows (a prose line of
      // the other column and an equation's) into one, so the band of the display around it would be cut.
      const mateItem = out[mate] as T;
      const item = { str, fontName: plan.font, x: plan.x, y: mateItem.y, height: Math.min(plan.height, mateItem.height), width: plan.advance } as RepairItem as T;
      out.splice(at + 1, 0, item);
    }
    return out;
  }

  private strayText(plan: StrayPlan): string {
    const named = plan.name !== null ? textOfGlyphName(plan.name) : null;
    if (named !== null && named.trim() !== "") return named;
    if (this.isUnmapped(plan.font)) {
      const verified = tableLookup(this.baseOf(plan.font), plan.code, plan.width);
      if (verified !== null && verified.or === undefined && verified.c.trim() !== "") return verified.c;
    }
    return this.mark();
  }

  private rewrite(str: string, id: string, drawn: DrawnGlyph[], used: Set<string>): string {
    const base = this.baseOf(id);
    const textLike = this.textBases.has(base);
    // The text pdf.js reported for each glyph (it also reports it NFKC-folded) -> the glyph; a text that two
    // different codes print is ambiguous and is not guessed.
    const index = new Map<string, DrawnGlyph | null>();
    for (const g of drawn) {
      for (const key of new Set([g.unicode, g.unicode.normalize("NFKC")])) {
        if (key === "") continue;
        const had = index.get(key);
        if (had === undefined) index.set(key, g);
        else if (had !== null && (had.code !== g.code || Math.abs(had.width - g.width) > WIDTH_TOLERANCE)) index.set(key, null);
      }
    }
    const keys = [...index.keys()].sort((a, b) => b.length - a.length);
    let out = "";
    for (let i = 0; i < str.length; ) {
      const ch = str[i] as string;
      if (/[ \t\n\r\u00a0]/.test(ch)) {
        out += ch;
        i++;
        continue;
      }
      const key = keys.find((k) => str.startsWith(k, i));
      if (key === undefined) {
        out += this.mark();
        i++;
        continue;
      }
      i += key.length;
      const glyph = index.get(key) as DrawnGlyph | null;
      if (!glyph) {
        out += this.mark();
        continue;
      }
      out += this.glyphText(base, glyph, textLike, used);
    }
    return out;
  }

  private glyphText(base: string, glyph: DrawnGlyph, textLike: boolean, used: Set<string>): string {
    // pdf.js printed something other than the code's own fallback: the font (or its encoding) told it what the glyph
    // is, so it is not one of the unmapped glyphs, and its text stands.
    if (!isFallbackText(glyph.code, glyph.unicode)) return glyph.unicode;
    const verified = tableLookup(base, glyph.code, glyph.width);
    if (verified !== null) return verified.or === undefined ? verified.c : `${PICK_OPEN}${verified.c}${PICK_SPLIT}${verified.or}${PICK_CLOSE}`;
    if (textLike && glyph.code >= 32 && glyph.code < 127 && TRUSTED_ASCII.test(String.fromCharCode(glyph.code))) {
      return String.fromCharCode(glyph.code);
    }
    if (textLike && glyph.code > 127 && glyph.code < 256) return this.privateCode(base, glyph.code, used);
    return this.mark();
  }

  private mark(): string {
    this.marked++;
    return UNREADABLE_GLYPH;
  }

  /** A private-use character standing for one unmapped code of one font, handed out from U+F8FE downward. */
  private privateCode(base: string, code: number, used: Set<string>, family?: string): string {
    const key = `${base}\t${code}`;
    const known = this.privateUse.get(key);
    if (known) return known;
    let unit = 0xf8fe - this.privateUse.size;
    while (unit > 0xe000 && used.has(String.fromCharCode(unit))) unit--;
    const char = unit > 0xe000 ? String.fromCharCode(unit) : null;
    if (char === null) return this.mark();
    this.privateUse.set(key, char);
    this.privateChars.add(char);
    if (family !== undefined) this.families.set(char, family);
    // Taken: the next code is handed out below it even when the size-based start would land here again.
    used.add(char);
    return char;
  }

  /**
   * Ruling 16: a control character in a PDF item's text. Between letters and one of the codes a typesetter's font
   * sets its ligatures at, it becomes a private-use code of its own (per font and code), so the ligature learner
   * lets the paper's own words vote which ligature it is; what the vote does not settle is swept to the marker later.
   * Anything else is a glyph pdf.js could not name, and is the marker now. Never deleted.
   */
  controlGlyph(fontName: string, code: number, ligature: boolean, used: Set<string>): string {
    return ligature ? this.privateCode(`control\t${fontName}`, code, used, `control\t${code}`) : this.mark();
  }

  /** The private-use characters handed out for ligature codes, each with its family (the same code in any font). */
  ligatureFamilies(): ReadonlyMap<string, string> {
    return this.families;
  }
}

/** `text` with `insert` after the word that `share` (0 to 1) of the way along it falls in, before that word's trailing punctuation. */
function insertAtWord(text: string, share: number, insert: string): string {
  const at = Math.min(text.length - 1, Math.max(0, Math.floor(share * text.length)));
  let end = at;
  while (end < text.length && !/\s/.test(text[end] as string)) end++;
  while (end > at && /[.,;:!?)\]]/.test(text[end - 1] as string)) end--;
  return text.slice(0, end) + insert + text.slice(end);
}

/** Internal markers (never leave `repair`) around a glyph with two readings: the first between letters, else the second. */
const PICK_OPEN = "\u0001";
const PICK_SPLIT = "\u0002";
const PICK_CLOSE = "\u0003";
const PICK = /\u0001([^\u0002]*)\u0002([^\u0003]*)\u0003/g;

/**
 * The glyph of the Elsevier math font whose shape serves both Latin v ("University") and Greek nu (a subscript) is
 * read by its neighbours: between two letters it is the word's v, anywhere else the nu. A neighbour in the next or
 * previous item counts when it sits on the same line, close by.
 */
function resolveAmbiguous<T extends RepairItem>(items: T[]): T[] {
  if (!items.some((item) => item.str.includes(PICK_OPEN))) return items;
  const letter = (ch: string | undefined) => ch !== undefined && /\p{L}/u.test(ch);
  const near = (a: RepairItem, b: RepairItem) => {
    const h = Math.max(a.height, b.height, 1);
    const gap = b.x - (a.x + a.width);
    return Math.abs(a.y - b.y) <= 0.35 * h && gap <= 0.5 * h && gap >= -0.5 * h;
  };
  return items.map((item, i) => {
    if (!item.str.includes(PICK_OPEN)) return item;
    const prev = items[i - 1];
    const next = items[i + 1];
    const str = item.str.replace(PICK, (_, first: string, second: string, at: number, whole: string) => {
      const before = at > 0 ? whole[at - 1] : prev && near(prev, item) ? prev.str.at(-1) : undefined;
      const afterAt = at + _.length;
      const after = afterAt < whole.length ? whole[afterAt] : next && near(item, next) ? next.str[0] : undefined;
      return letter(before) && letter(after) ? first : second;
    });
    return { ...item, str };
  });
}

/**
 * `text` with every private-use code `FontRepair` handed out that the paper's own words did not settle turned into
 * the marker. Run on the finished text, after the ligature learner has had its two passes.
 */
export function sweepUnlearned(text: string, chars: ReadonlySet<string>): { text: string; marked: number } {
  if (chars.size === 0 || text === "") return { text, marked: 0 };
  let marked = 0;
  let out = "";
  for (const ch of text) {
    if (chars.has(ch)) {
      out += UNREADABLE_GLYPH;
      marked++;
    } else out += ch;
  }
  return { text: marked > 0 ? out : text, marked };
}
