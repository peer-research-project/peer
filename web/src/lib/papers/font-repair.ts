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

/** A glyph pdf.js drew: the font's own code, the width the PDF gave it (1/1000 em) and the text pdf.js reports. */
export interface DrawnGlyph {
  code: number;
  width: number;
  unicode: string;
}

/** What `readPageGlyphs` finds on a page: for each pdf.js font id, the glyphs drawn in it. */
export type PageGlyphs = Map<string, DrawnGlyph[]>;

/** The page-level facts that come out of the same operator list (item 6 reads them too). */
export interface PageOps {
  glyphs: PageGlyphs;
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
const isMatrix = (v: unknown): v is Matrix => Array.isArray(v) && v.length >= 6 && v.slice(0, 6).every((n) => typeof n === "number");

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
  let font = "";
  const view = page.view ?? [0, 0, 0, 0];
  const pageArea = Math.abs((view[2] ?? 0) - (view[0] ?? 0)) * Math.abs((view[3] ?? 0) - (view[1] ?? 0));
  let ctm: Matrix = [1, 0, 0, 1, 0, 0];
  const saved: Matrix[] = [];
  let invisibleText = false;
  let fullPageImage = false;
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
    if (fn === ops.setFont) {
      font = Array.isArray(args) ? String(args[0]) : "";
      continue;
    }
    if (!font || !Array.isArray(args) || !Array.isArray(args[0])) continue;
    for (const part of args[0] as unknown[]) {
      const glyph = asGlyph(part);
      if (!glyph) continue;
      const seen = glyphs.get(font);
      if (seen) seen.push(glyph);
      else glyphs.set(font, [glyph]);
    }
  }
  return { glyphs, invisibleText, fullPageImage };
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
}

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
  /** Per font base: whether it has shown a same-font run of letters (so is text) on any item. */
  private readonly textBases = new Set<string>();
  /** Private-use codes handed out for unmapped text-font codes above 127, and what each one is. */
  private readonly privateUse = new Map<string, string>();
  /** The private-use characters handed out (see `sweepUnlearned`). */
  readonly privateChars = new Set<string>();
  /** Glyphs replaced by the marker, for the document's `textQuality.unmappedGlyphs`. */
  marked = 0;
  /** Whether any font of the document was found unmapped (so the rewrite has anything to do). */
  anyUnmapped = false;

  /** Note a page: read each font of its glyphs once, and tally how its glyphs print. */
  notePage(commonObjs: { get(id: string): unknown }, glyphs: PageGlyphs | null, textFontIds: Iterable<string> = []): void {
    this.perPage.push(glyphs ?? new Map());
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
    if (!this.anyUnmapped) return pages.map((items) => [...items]);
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
  private privateCode(base: string, code: number, used: Set<string>): string {
    const key = `${base}\t${code}`;
    const known = this.privateUse.get(key);
    if (known) return known;
    let unit = 0xf8fe - this.privateUse.size;
    while (unit > 0xe000 && used.has(String.fromCharCode(unit))) unit--;
    const char = unit > 0xe000 ? String.fromCharCode(unit) : null;
    if (char === null) return this.mark();
    this.privateUse.set(key, char);
    this.privateChars.add(char);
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
    return ligature ? this.privateCode(`control\t${fontName}`, code, used) : this.mark();
  }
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
