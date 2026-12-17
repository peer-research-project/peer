// A PDF's text layer, read as a paper: title, sections, figure captions.
//
// This is the part that used to live in `scripts/extract_pdf_text.py`, and
// with it the sentence the reading page had to print — "the PDF is there,
// but only a self-hosted Peer reads PDFs". The helper needed Python and
// PyMuPDF, a compiled extension; a deployed Peer has neither, so every
// PDF-only paper read as "abstract only" in production while reading fine on
// a developer's machine. It is plain TypeScript now, over the text layer
// pdf.js hands back, and the same code runs in both places — for a PDF link
// and, since P0-03, for an uploaded PDF too (the helper is deleted).
//
// What a PDF gives is words with a size, a font and a position — no
// structure. The structure is inferred here, and only from evidence the page
// carries:
//   a line      items sharing a baseline, left to right — within a column,
//               on a page set in two (the gutter between them is found, not
//               assumed), with a superscript on the line it belongs to
//   a heading   a line set larger than the body, or in the body's other
//               face, or numbered ("3.1 Encoder and Decoder Stacks") — and
//               short enough to be a heading rather than a sentence
//   a paragraph a break in the vertical rhythm, or an indent
//   a caption   a line that opens "Figure 3:" or "Table 2." — the label the
//               figure pool matches against
//   furniture   a line repeated at the same height on most pages: a running
//               head, a folio, a preprint stamp. Dropped.
// Nothing is guessed beyond that: a PDF with no text layer (a scan) yields
// nothing, and says so, rather than inventing sections.
import { blockMarker } from "@/lib/text/math";

import { bucketInheritor, canonicalizeHeading, dropStrayHeadings, headingNumber, STRONG_BUCKETS } from "./html-text";

/** One run of text from the PDF's text layer. */
export interface PdfTextItem {
  str: string;
  /** Font size in points, as the page sets it. */
  height: number;
  /** How wide the run is drawn — a gap to the next one is a space the PDF
   *  never stored. */
  width: number;
  fontName: string;
  x: number;
  /** Baseline, measured from the bottom of the page. */
  y: number;
}

export interface PdfPageText {
  page: number;
  items: PdfTextItem[];
  /** P12-64: the titles the PDF itself carries (its Info dictionary's, its XMP's), as `readPages` found them. Only
   *  on a paper's first page. A witness for `titleOf` to choose among the first page's lines by; never the title. */
  embeddedTitles?: string[];
}

export interface PdfLine {
  /** A line that stands alone — a lifted equation's marker — and is never
   *  joined to the prose around it. */
  block?: true;
  page: number;
  text: string;
  x: number;
  y: number;
  size: number;
  /** P12-64: the size most of the line's characters are set in (`characterSize`). `size` is the tallest run's, which
   *  one oversized letter (a drop cap) lifts for the whole line it stands on; this is not. Read by `titleOf` and by
   *  the first page's title skip only; a line built by hand without it is read at `size`. */
  titleSize?: number;
  font: string;
  /** How far the line's runs reach to the right of `x`. `foldStacks` compares the x-ranges of a
   *  fraction's rows by it (P9-13a). */
  reach?: number;
  /** The raised run or runs the line opens with, as P9-08's fold took them in from above the baseline,
   *  and the words after them: a fraction's numerator, ahead of the row it was set over (P9-13a). */
  head?: { text: string; rest: string; reach: number };
  /** The runs of a row that is a fragment of notation, left to right, and the ones of them the fold raised or lowered:
   *  what the display-equation writer reads a row's cells from (P9-15). Only such a row carries them. */
  runs?: readonly PdfTextItem[];
  raised?: ReadonlySet<PdfTextItem>;
  lowered?: ReadonlySet<PdfTextItem>;
  /** 1-B3-02 (G2): the row's last run (trimmed) and the gap before it in points, when the row has two or more runs.
   *  A display equation's number is a run of its own at the right margin; a citation inside a sentence is not. */
  tail?: { text: string; gap: number };
  /** The ink of the row, for the box of an equation (contract C2): the left edge of its first and the right edge of its
   *  last run that holds a character (`x` itself is the row's first run, a blank one included). */
  left?: number;
  right?: number;
  /** P12-70: set on a row that holds a drop cap: its largest runs hold one or two characters (`letters`) and every other
   *  run is set at less than 1 / `DROP_CAP_RATIO` of them. `rest` is the size of the largest of the other runs (the
   *  words beside the cap) and `textX` where they start; `joined` that `lineOf` wrote the letters and the word after them
   *  as one (the cap opens its row and the word continues it). A cap that spans several lines stands on the last of them, so
   *  its row is not the paragraph's first line (`placeDropCaps`). A row set larger as a whole (a title, a heading)
   *  carries none. */
  cap?: { rest: number; letters?: string; textX?: number; joined?: true };
}

export interface OutlineSection {
  heading?: string;
  canonical?: string;
  page?: number;
  text?: string;
  /** 2-B5-05 (G2): the heading ("Abstract") is the outline's, not the paper's: the cover held a summary the paper never
   *  labelled, and the outline promoted it. Absent otherwise. */
  unlabeled?: true;
  /** H-3 (round 4): an empty scan sub-heading kept as a group row (see `ExtractedSection.group`). */
  group?: true;
  /** P12-75: 1 for the heading of a part that holds only sub-headings and has no number ("Methods", then at once its first
   *  sub-heading: a row with no words); 2 for a sub-heading set smaller than it, which took its bucket. Absent otherwise. */
  level?: 1 | 2;
}

export interface OutlineCaption {
  ordinal?: number;
  label?: string;
  caption?: string;
  page?: number;
}

/** A display equation as the PDF printed it: the numbered line of symbols, and
 *  the number the paper gave it (P8-03: a PDF line is one only when numbered).
 *  No TeX — a PDF has none. */
export interface OutlineEquation {
  text: string;
  number?: string;
  /** Contract C2 (G2): the page the equation is printed on, as the extractor numbers its pages (1-based). */
  page?: number;
  /**
   * Contract C2 (G2): where it is printed, `[x0, y0, x1, y1]` in the PDF page's RAW user space exactly as pdf.js text
   * items report it (item `transform[4]` and `transform[5]`: y grows UP; NOT relative to the CropBox), with `x0 < x1`
   * and `y0 < y1`. The box spans the gap between the prose line above and the prose line below in the equation's
   * column and holds no prose line; it may be wider than the equation (a column's width, plus the number at the margin).
   */
  box?: [number, number, number, number];
}

export interface PdfOutline {
  title?: string | null;
  sections?: OutlineSection[];
  /** Ruling 32 (round 7): the reference list, kept apart from `sections` (it is not the paper's argument and no reader of
   *  the sections may see it): the heading as printed, the page it opens on, one string per entry. */
  references?: { heading: string; page?: number; entries: string[] };
  figureCaptions?: OutlineCaption[];
  equations?: OutlineEquation[];
  pageCount?: number;
  reason?: string | null;
}

/** Baselines this far apart (in points) are the same line. */
const LINE_TOLERANCE = 2.2;
/** A heading is at most this many characters — past it, it is a sentence. */
const HEADING_MAX = 90;
/** Text set this much larger than the body reads as a heading. */
const HEADING_SIZE_RATIO = 1.12;
/** C P12-74 (R1, R4): a numbered line is a heading, or ends a caption, only at this share of the body's size or more. */
const NUMBERED_SIZE_RATIO = 0.95;
/** Sections after one of these are the paper's apparatus, not its argument.
 *  Compared against what `canonicalizeHeading` returns. */
const TERMINAL = new Set(["references"]);
/**
 * The apparatus headings no bucket can name safely, matched on the
 * heading's own words (numbered or not).
 *
 * P0-01: `TERMINAL` used to hold "acknowledgements" and "appendix", which
 * `canonicalizeHeading` never returns — it files "Acknowledgements" under
 * `acknowledgments`, and strips "Appendix A Proofs" down to "proofs" →
 * `body` — so the thank-yous and the proofs were read as the paper's
 * argument. Ending at the `acknowledgments` bucket would be wrong too: it
 * also holds "Funding", "Data availability" and "Competing interests",
 * which some templates print on page 1, under the abstract.
 */
const APPARATUS_HEADING =
  /^(?:(?:[A-Z]|[IVX]+|\d+)(?:\.\d+)*\.?\s+)?(?:acknowledge?ments?|appendix|appendices|supplementary\s+(?:materials?|information))\b/i;

/** A section number in front of a heading's own words ("4.", "IV", "B.2"); case-sensitive, so the
 *  "A" of "A funding model" is not one more than the article it is. */
const SECTION_LEAD = /^(?:[A-Z]|[IVX]+|\d+)(?:\.\d+)*\.?\s+/;
/**
 * P7-18 (F2, §1h.39 b): the end matter a journal prints after the argument,
 * matched on the heading's own words (numbered or not, any case). What these
 * name is never the paper's argument, wherever the template puts it:
 * "ASSOCIATED CONTENT" and its "Supporting Information", "AUTHOR INFORMATION"
 * with the authors' affiliations under it, the author contributions. "Notes"
 * is not in the list: it is end matter only because it stands after one of
 * these, and everything after the first is out already.
 */
const END_MATTER_HEADING =
  /^(?:associated\s+content|author\s+(?:information|contributions?)\b|supporting\s+information(?:\s+(?:available|statement))?\s*[:.]?\s*$)/i;
/**
 * The end-matter headings some templates print on page 1, under the abstract
 * (P0-01's own comment names three of them). They end the argument only where
 * they stand after the body's last numbered section; elsewhere they are a
 * section like any other. "Funding" is the heading alone — "Funding models
 * for research" is a body section.
 */
const END_MATTER_AFTER_BODY =
  /^(?:funding(?:\s+(?:sources?|information|statement|support))?\s*[:.]?\s*$|conflicts?\s+of\s+interests?\b|declarations?\s+of\s+(?:competing\s+|conflicting\s+)?interests?\b|competing\s+(?:financial\s+)?interests?\b|data\s+availability\b)/i;

/**
 * P8-03 (BACKLOG-34, §1h.41 c): what a template prints in front of a heading's own words — a box,
 * a bullet, an asterisk ("■ ACKNOWLEDGMENTS", "• References") — is a run of characters that are
 * neither letters nor digits; a digit is a section number, which `SECTION_LEAD` strips after it
 * ("■ 5. Funding" still reads as numbered). Behind such a run an icon font's own letters can
 * stand, up to three, lower case, apart from the words: the "sı" of "*sı Supporting Information"
 * (the journal's Supporting Information icon, which the text layer gives as two letters). Without
 * a glyph in front, a heading that starts with a letter is read as it is.
 */
const GLYPH_LEAD = /^[^\p{L}\p{N}]+(?:\p{Ll}{1,3}\s+)?/u;

/** Whether this heading, by its own words, is the paper's apparatus or end matter wherever it
 *  stands (`afterBody` false) or once the body's last numbered section is behind it (true). A glyph
 *  in front of the words is not part of them: glyphs first, then the section number. */
function endsTheArgument(heading: string, canonical: string, afterBody = false): boolean {
  const text = heading.trim().replace(GLYPH_LEAD, "");
  if (TERMINAL.has(canonical) || APPARATUS_HEADING.test(text)) return true;
  const own = text.replace(SECTION_LEAD, "");
  return END_MATTER_HEADING.test(own) || (afterBody && END_MATTER_AFTER_BODY.test(own));
}
/** The first of these ends the cover and starts the paper. */
const FRONT_MATTER_END = new Set(["abstract", "introduction"]);

// ── What follows an end-matter heading (P12-51, O5) ─────────────────────────────────────────────────────
//
// The first end-matter heading closes the argument, and the outline no longer stops there. A journal prints
// Methods after its references, a second block of notes after that, and a paper that opens its end matter
// with a supporting-information line prints its acknowledgements and statements after the line. P12-62: the
// first end-matter heading is read as the later ones are (P7-18 had left it and its text out): a note opens
// its section and its text is read; the references, and an appendix, stay out. What follows is read by what
// each heading names:
//   a note      another end-matter part (acknowledgements, a statement, author contributions...): its own
//               section, in the apparatus bucket, and its text is read;
//   an argument a heading that names a part of the argument (methods above all): its own section, and its
//               sub-headings are read as the body's are;
//   out         the references: their text stays out, as it always did;
//   an appendix the bulky apparatus (an appendix, the supplementary material, a lettered "B Additional
//               results"): its text stays out as it did, and nothing after it is taken for a part of the
//               argument, whatever words its headings hold;
//   (nothing)   any other heading, which reads whatever its surroundings read (the sub-headings of an
//               argument part), and in the notes' company reads nothing (the authors' affiliation blocks, a
//               reference entry the page set as a heading).

/** The buckets that name a part of the argument. */
const ARGUMENT_PARTS = new Set(["introduction", "related_work", "methods", "results", "discussion", "conclusion", "limitations"]);
/** The apparatus too long to be a note: it stays out after the argument, as it did. */
const BULKY_END_MATTER = /^(?:appendix|appendices|supplementary\s+(?:materials?|information))\b/i;
/** A heading numbered by a letter or a numeral ("B Additional results", "C.1 Setup", "IV. Proofs"), once the
 *  argument is over, is a section of an appendix. */
const APPENDIX_NUMBER = /^(?:[A-Z]|[IVX]+)(?:\.\d+)*\.?\s+\S/;
/** A heading named only by its bucket's words is a short line: a reference entry the page set as a
 *  heading is longer than this, carries a comma after its authors or the year of its journal. */
const PLAIN_HEADING_WORDS = 8;
/** Round 9 (C-9c): a heading set this many times larger than a reference list found by its words alone is a title, not an entry of the list. */
const NEW_ARTICLE_SIZE = 1.4;
/**
 * Round 10 (C-10a, ruling 43): where an abstract ends. A section named Abstract holds the abstract and no more: the line
 * that ends it is the Introduction's (or the Experimental's) heading, however the print set it — a short line in a face of
 * its own, alone between a gap above (twice the line pitch or more) and prose in the abstract's face below, that reads
 * as the part's name (an OCR slip of a letter or two tolerated: "Infroduction"). Only the words of these two parts end it
 * (a structured abstract's own labels, "Methods" and "Results", are no end).
 */
const ABSTRACT_END_WORDS = ["introduction", "experimental"] as const;
/** The gap above such a line, in line pitches. */
const ABSTRACT_END_GAP = 2;
/** The most letters a line that ends an abstract has. */
const ABSTRACT_END_LETTERS = 16;

/** The fewest edits (insert, delete, change one letter) that turn one word into another. */
function editDistance(a: string, b: string): number {
  let row = Array.from({ length: b.length + 1 }, (_, j) => j);
  for (let i = 1; i <= a.length; i++) {
    const next = [i];
    for (let j = 1; j <= b.length; j++) next[j] = Math.min(row[j] + 1, next[j - 1] + 1, row[j - 1] + (a[i - 1] === b[j - 1] ? 0 : 1));
    row = next;
  }
  return row[b.length];
}

/** The part name a short line reads as, with its number ("1.", "I.") and an OCR slip of a letter or two forgiven; or null. */
function partNameOfLine(text: string): (typeof ABSTRACT_END_WORDS)[number] | null {
  const letters = text
    .trim()
    .replace(/^(?:\d{1,2}|[IVX]{1,4})\s*[.)]?\s*/, "")
    .replace(/[^\p{L}]/gu, "")
    .toLowerCase();
  if (letters.length < 10 || letters.length > ABSTRACT_END_LETTERS) return null;
  return ABSTRACT_END_WORDS.find((word) => editDistance(letters, word) <= (word.length > 10 ? 2 : 1)) ?? null;
}

/** The label a paper's keywords open with, on the line they start on (a manuscript's line number ahead of it is read past). */
const KEYWORDS_LINE = /^(?:\d{1,3}\s+)?key\s*-?\s*words?\s*[:.\u2014\u2013-]/i;
/** An abstract's lines keep one left edge; a line this many body sizes to the left of it is the paper's text, set across the page. */
const ABSTRACT_MEASURE = 4;

/**
 * Round 10 (C-10a, ruling 43): the line `line` — which the reading has not taken for a heading — ends the abstract held so far, when
 * it is (`heading`) the heading of the part that follows, however the print set it, or (`plain`) the first line of text that follows
 * the abstract with no heading of its own: the line after the keywords' paragraph, or the first line that goes back out to the page's
 * measure from the abstract's narrower one. `held` is the abstract's lines, `after` the line under `line`.
 */
function abstractEndOf(line: PdfLine, held: readonly PdfLine[], after: PdfLine | undefined, pitch: number, bodySize: number): "heading" | "plain" | null {
  const before = held.at(-1);
  if (line.block || !before || before.block || !(pitch > 0)) return null;
  const above = before.page === line.page ? before.y - line.y : Infinity;
  // The heading of the Introduction or the Experimental part: a short line of its words, alone between a gap above it (two line
  // pitches, or the top of a page) and prose below it, in a face of its own or in capitals.
  if (partNameOfLine(line.text) !== null && after && !after.block && after.page === line.page) {
    const below = line.y - after.y;
    const letters = line.text.replace(/[^\p{L}]/gu, "");
    const placed = above === Infinity || (above >= pitch * ABSTRACT_END_GAP && below > 0 && below < above);
    const ownFace = line.font !== before.font && line.font !== after.font;
    if (placed && (ownFace || letters === letters.toUpperCase())) return "heading";
  }
  // The keywords end the abstract: the line after their paragraph (their label's line and the lines it wraps onto) opens the paper's text.
  const keywords = held.findLastIndex((row) => !row.block && KEYWORDS_LINE.test(row.text.trim()));
  if (keywords >= 0 && (above === Infinity || above > pitch * 1.35)) return "plain";
  // The abstract is set in a narrower measure than the page's text: a line back out at the page's own edge, after a gap, is the text.
  const run = held.filter((row) => !row.block && row.page === line.page).slice(-8);
  if (run.length >= 4 && above !== Infinity && above >= pitch * 1.3) {
    const edges = run.map((row) => row.x).sort((x, y) => x - y);
    if (line.x < edges[Math.floor(edges.length / 2)] - bodySize * ABSTRACT_MEASURE) return "plain";
  }
  return null;
}

/**
 * Round 10 (C-10a, ruling 43): an author line of a paper printed beneath the one before it — initials and a surname, "and",
 * initials and a surname, and the star of the affiliation ("S.PrimdahIandM.Mogensen*"). Never a heading.
 */
const AUTHOR_LINE = /^(?:[A-Z]\.\s*)+[A-Z][A-Za-z'\u2019-]*?\s*and\s*(?:[A-Z]\.\s*)+[A-Z][A-Za-z'\u2019-]+\s*[*\u2020\u2021]+$/;
/** An author list of three names or more, comma-separated, each an initial or two and a surname. */
const AUTHOR_LIST = /^(?:[A-Z]\.\s*)+[A-Z][\p{L}'\u2019-]+(?:\s*,\s*(?:and\s+)?(?:[A-Z]\.\s*|[A-Z]\.-[A-Z]\.\s*)+[\p{L}'\u2019-]+){2,}/u;
/** The title at `i` is another article's: the lines of its size under it, then a list of authors in the body's size. */
function startsAnotherArticle(read: readonly PdfLine[], i: number): boolean {
  const title = read[i];
  let j = i + 1;
  while (j < read.length && read[j].page === title.page && read[j].size >= title.size * 0.9) j++;
  const authors = read[j];
  return authors !== undefined && authors.page === title.page && authors.size < title.size * 0.6 && AUTHOR_LIST.test(authors.text.trim());
}
/** A title this many times larger than the body's, in the middle of a later page, is another article's. */
const FOREIGN_TITLE_SIZE = 2;

/** Round 9 (C-9c): a bare bracketed number at the margin ("[3]"), the label of a display set in a scan. */
const BRACKET_LABEL = /^\[\s*\d{1,3}\s*[a-z]?\s*\]$/;
/** Round 9 (C-9c): a display's box goes out to the column's edge by at most this share of the column's width. */
const BAND_LABEL_REACH = 0.6;
const PRINT_YEAR = /\b(?:1[5-9]|20)\d\d\b/;

type TailPart = "note" | "argument" | "out" | "appendix" | null;

/** What a heading met once the argument is over stands for (see above); `ends` is `endsTheArgument` of it. */
function tailPartOf(heading: string, canonical: string, ends: boolean): TailPart {
  if (canonical === "references") return "out";
  const bare = heading.trim().replace(GLYPH_LEAD, "");
  const own = bare.replace(SECTION_LEAD, "");
  if (ends) return BULKY_END_MATTER.test(own) ? "appendix" : "note";
  if (APPENDIX_NUMBER.test(bare)) return "appendix";
  if (own.split(/\s+/).length > PLAIN_HEADING_WORDS || own.includes(",") || PRINT_YEAR.test(own)) return null;
  if (canonical === "acknowledgments") return "note";
  return ARGUMENT_PARTS.has(canonical) ? "argument" : null;
}

// Roman numerals only in caps: lower case ate the "c" of "Figure captions
// are elsewhere" and called it Figure C.
const CAPTION = /^(fig(?:ure)?|table|scheme|chart)\s*\.?\s*(\d{1,3}|[IVXL]{1,5})\b\s*[.:—–-]?\s*(.*)$/i;

/** `word` as a pattern for either case of each letter. The caption pattern below cannot take the `i`
 *  flag: it asks for a capital letter, and under `i` a small letter is one too. */
const anyCase = (word: string): string => [...word].map((c) => `[${c.toLowerCase()}${c.toUpperCase()}]`).join("");

/** A panel mark in a bracket, "(a)", "(B)", "(a,b)", "(a-c)", "(ii)": one or two letters, or a short list of them. */
const PANEL_MARK = String.raw`\(\s*\p{L}{1,2}(?:\s*[,\u2013-]\s*\p{L}{1,2})*\s*\)`;

/**
 * P12-46 (R6a): `CAPTION`, and a separator after the label's number. A caption's number is followed by
 * a full stop, a colon, a bar or a dash (the dashes are the hyphen, the Unicode hyphens and dashes
 * U+2010–2015, and the minus sign U+2212), with or without a space before it; or by a space and a
 * capital letter ("Table 1 Scores of …"); or by nothing, the label standing alone on its line with its
 * words on the next. A body line that opens with a citation does not have one: "Fig. 8) is consistent
 * with …", "Fig. 3, left, …", "Fig. 2; the …", "Figure 3 shows …" (a small letter after the space).
 * The groups are an optional "Extended Data" prefix, then `CAPTION`'s: label, number, words; the words are cut
 * from the line as they always were, except that a bar is cut with the full stop and the colon (P12-56, R15a):
 * Nature sets "Fig. 1 | Title", and the bar is the separator, not the first word of the title.
 *
 * P12-56 (R14a): "Extended Data Fig. 3 | Title" is a caption of its own numbering. The prefix is read before
 * "Fig." and "Figure" only (`captionOf` refuses it before "Table"); "Supplementary Fig. 3" and "Fig. S3" are
 * not a label this pattern knows: they are figures of another file, and a PDF that does not print one lists none.
 * `CAPTION` itself stays as it was: `headingOf` uses it to keep a line that opens with a figure's label
 * out of the headings, caption or not.
 *
 * P12-56 (R6b): a space and a bracket after the number is a caption when the bracket is a panel mark and
 * a capital letter, a separator or the end of the line follows it: "Fig. 1 (a) Title", "Figure 2 (A)
 * Overview". "Fig. 5 (left) shows ...", "Fig. 1 (a) shows ..." and "Fig. 2 (see below) ..." are still
 * citations. A citation that is a panel mark and a capital ("Fig. 1 (a) Observed ...") after a line
 * that does not end a sentence is refused by `opensMidSentence`, not by this pattern.
 */
const CAPTION_SEPARATED = new RegExp(
  `^(?:(${anyCase("extended")}\\s+${anyCase("data")})\\s+)?` +
    `(${anyCase("fig")}(?:${anyCase("ure")})?|${anyCase("table")}|${anyCase("scheme")}|${anyCase("chart")})` +
    String.raw`\s*\.?\s*(\d{1,3}|[IVXLivxl]{1,5})\b` +
    String.raw`(?=\s*(?:$|[.:|\u2010-\u2015\u2212-])|\s+\p{Lu}|\s+${PANEL_MARK}\s*(?:$|\p{Lu}|[.:|\u2010-\u2015\u2212-]))` +
    String.raw`\s*[.:|—–-]?\s*(.*)$`,
  "u",
);
const NUMBERED_HEADING = /^(\d+(?:\.\d+)*)\s*[.)]?\s+(\S.*)$/;
const FOLIO = /^(page\s*)?\d{1,4}$/i;
/** A line of the publication history a journal prints in a box on the first
 *  page: "Received: January 24, 2026", "Accepted 9 March 2026" — one of those
 *  words and a date. */
const PUBLICATION_DATE = new RegExp(
  "^(?:received|revised|accepted|published|available\\s+online|submitted)(?:\\s*:\\s*|\\s+)" +
    "(?:\\d|(?:jan|feb|mar|apr|may|jun|jul|aug|sep|oct|nov|dec)[a-z]*\\.?\\s*\\d)",
  "i",
);
/** A display equation is set apart like a heading and is not one: it carries
 *  operators, or the number the paper refers to it by. */
const MATHS = /[=+×÷√∑∫∂≈≤≥∈±⟨⟩]|\(\d+\)\s*$/;
/** What a display equation is made of: a numbered line needs one of these (no `g` flag: `test` on a
 *  global pattern keeps its place from one call to the next). */
const MATH_SYMBOL = /[=+×÷√∑∏∫∂≈≤≥∈∉±−·∞→←↔≡≠∇∆⊂⊆∪∩^_{}|]/;
/** An equation is one printed line; past this it is a paragraph with an
 *  equals sign in it. */
const EQUATION_MAX = 120;
/** 1-B3-02: an equation's number: "(3)", "(3a)", "( 1 )" (an OCR layer spaces it), "( l )" (the digit read as a letter l or I)
 *  and "(7a,b,c)" (one equation printed in parts). Captured without its brackets. */
const EQUATION_LABEL = /\(\s*((?:\d{1,3}(?:\.\d{1,3}){0,2}|[lI])\s*[a-z]?(?:\s*,\s*[a-z])*)\s*\)\s*$/;
/** Round 7 (ruling 30): a book numbers its equations by chapter, "(3.8)", "(3.10a)" or "(3.2.1)". A decimal is also a value, a
 *  percentage and a standard deviation in a table row, so such a label counts only as shown here: no leading zero, nothing after the
 *  number, and `equationOf` asks more of the row (a run of its own, few words before it). */
const CHAPTER_LABEL = /^\(\s*[1-9]\d{0,2}(?:\.\d{1,3}){1,2}\s*[a-z]?\s*\)$/;
/** The words before a bracketed number that make it a reference to an equation, a figure or a table. */
const CITES_ELSEWHERE = /\b(?:Eqs?|Equations?|Figs?|Figures?|Tables?|see|and)\.?\s*$/i;

/** A caption stops being a caption somewhere; past this it is the prose
 *  under the figure that never opened a gap. With a page's columns kept apart
 *  a caption runs to its end, and a plate's runs to 1,754 characters. */
const CAPTION_MAX = 2000;
/** The indent test reads a section's left edge as this quantile of its line
 *  starts. */
const LEFT_EDGE_QUANTILE = 0.1;
/** A line at least this share of the body size is full-size: it bounds the
 *  page's text. */
const FULL_SIZE_RATIO = 0.9;
/** A line set smaller than this share of the body size, above the page's
 *  first or below its last full-size line, is margin print. */
const MARGIN_PRINT_RATIO = 0.8;
/** A heading that wraps: the second line is set at the first's size, within
 *  this many points... */
const HEADING_WRAP_SIZE = 0.6;
/** ...and no further below it than this many of its own sizes. */
const HEADING_WRAP_LEADING = 1.5;

/** The 25th-percentile gap between consecutive same-page lines — the pitch
 *  of a block of text, as `joinProse` reads it. 0 when there is nothing to
 *  measure. */
export function linePitch(lines: PdfLine[]): number {
  const gaps: number[] = [];
  for (let i = 1; i < lines.length; i++) {
    if (lines[i - 1].page !== lines[i].page) continue;
    const gap = lines[i - 1].y - lines[i].y;
    if (gap > 0) gaps.push(gap);
  }
  if (gaps.length === 0) return 0;
  gaps.sort((a, b) => a - b);
  return gaps[Math.floor(gaps.length * 0.25)];
}

/** How far the gap under a caption's line may stand from the caption's own leading (or, where it has none to measure
 *  yet, from one line pitch), as a share of it, for the line below to be read as the caption's own next line (R7a). */
const TITLE_PITCH_TOLERANCE = 0.2;
/** A line is "smaller than the body" for a caption's face change past its first line when it is set this many points
 *  under the body's size or more: prose in the body's size is never smaller than itself (P12-82, R1-B). */
const TITLE_SMALLER_BY = 0.6;

/**
 * What `continuesCaption` is told of the caption it is extending (P12-82, R1-B): the face change, the leading and
 * the size are all read against what the caption has shown so far, not against the paper alone.
 */
export interface CaptionContext {
  /** The caption's lines so far, in order: the line that opens it first, `previous` last. */
  lines: readonly PdfLine[];
  /** The line after `next` on the page, if any: where the caption has one line so far, its leading is the gap under `next`. */
  after?: PdfLine;
}

/**
 * P12-46 (R7a), widened by P12-82 (R1-B): whether `next`, in another face than `previous`, is still the caption's next line.
 *
 * A caption changes face once, anywhere in it: a bold title, then text in the paper's face (the bold run is the longest
 * of the first line, so that line reads as bold and the regular line under it as another face). The change is let by
 * when the caption has not changed face yet, and
 *  - right after its first line (the line that opens with the label), at the caption's size (`continuesCaption` holds
 *    that); or
 *  - later (a title wrapped onto two lines, then the text face) only to a line set smaller than the body: prose
 *    resumes at the body's size, so a caption's second face must be smaller than that to be told from it.
 * Either way the gap must be the caption's OWN leading, within `TITLE_PITCH_TOLERANCE`. That is the gap between its
 * last two lines; with one line so far, the gap under `next` where the line after it goes on in `next`'s face and size
 * and within a line pitch and a half; and only with neither, the paper's pitch for the size (with no pitch to measure,
 * 0, the change is not let by). The page's pitch alone cut a caption set at 10.5 points of leading on a paper whose
 * 25th-percentile gap, figure text rows included, was 8.7. The prose that resumes under a figure sits further below or
 * at another leading, and stays out.
 * With no `context` the caption is taken not to have changed face yet and to have `previous` for its only line.
 */
function titleFaceChange(
  previous: PdfLine,
  next: PdfLine,
  gap: number,
  pitch: number,
  body: { size: number; font: string },
  context?: CaptionContext,
): boolean {
  const lines = context?.lines ?? [previous];
  if (lines.some((line, i) => i > 0 && line.font !== lines[i - 1].font)) return false;
  if (!captionOf(previous) && !(next.size <= body.size - TITLE_SMALLER_BY)) return false;
  const after = context?.after;
  const measured = after && after.page === next.page && after.font === next.font && Math.abs(after.size - next.size) <= 0.6 ? next.y - after.y : 0;
  let leading: number;
  if (lines.length >= 2) leading = lines[lines.length - 2].y - previous.y;
  else if (measured > 0 && (pitch <= 0 || measured <= pitch * 1.5)) leading = measured;
  else leading = pitch > 0 ? (body.size > 0 ? pitch * (next.size / body.size) : pitch) : 0;
  if (leading <= 0) return false;
  return Math.abs(gap - leading) <= leading * TITLE_PITCH_TOLERANCE;
}

/**
 * Whether `next` is the next printed line of the caption `previous` is part
 * of: the same page, within a line pitch and a half below, in the SAME FACE
 * as the caption's last line, at its size, and not itself a caption, the
 * page's furniture or a numbered heading.
 *
 * The face is the test, not the size: a caption is set in its own face — on
 * one real PDF, `g_d0_f1` against the body's `g_d0_f8`, both at 12pt — so
 * size told the two apart not at all, and the prose under the figure read
 * as more caption. And `headingOf` is not consulted: it takes "in the other
 * face" for a heading, which is exactly what a caption's second line is.
 *
 * C P12-74 (R4): a numbered heading ends a caption only when it is set at 0.95 of the body or more (`NUMBERED_SIZE_RATIO`).
 *
 * P12-46 (R7a), P12-82 (R1-B): one change of face is let by, anywhere in the caption (`titleFaceChange`): a caption set
 * with a bold title over lines in the text face is one caption, whether the title is one line or wraps onto two.
 * A second change of face, or a first one that the size or the leading do not bear out, ends it as before.
 * `context` is what the caption has shown so far; the callers that read a caption line by line (`captionEnd`) pass it.
 */
export function continuesCaption(
  previous: PdfLine,
  next: PdfLine,
  pitch: number,
  body: { size: number; font: string },
  furniture: Set<string>,
  context?: CaptionContext,
): boolean {
  if (next.page !== previous.page) return false;
  const gap = previous.y - next.y;
  if (gap <= 0) return false;
  if (pitch > 0 && gap > pitch * 1.5) return false;
  if (next.font !== previous.font && !titleFaceChange(previous, next, gap, pitch, body, context)) return false;
  if (Math.abs(next.size - previous.size) > 0.6) return false;
  const text = next.text.trim();
  if (!text) return false;
  if (isFurniture(next, furniture)) return false;
  if (captionOf(next)) return false;
  // C P12-74 (R4): a numbered line ends a caption only at 0.95 of the body or more; a caption's own middle line that
  // opens with a number and a unit ("25 C and 45 C ...") is set as small as the rest of it and goes on.
  if (NUMBERED_HEADING.test(text) && text.length <= HEADING_MAX && next.size >= body.size * NUMBERED_SIZE_RATIO) return false;
  // The face test above is what distinguishes caption from prose; `body` only sizes the face change
  // `titleFaceChange` looks for.
  return true;
}

/**
 * P12-82 (R1-B): the index of the last line of the caption that opens at `read[start]`: the lines `continuesCaption`
 * takes in turn, each told what the caption has shown so far. The one place a caption's extent is read, so that the
 * reading (`buildOutline`), the figure text it leaves out (`figureTextOf`) and the chain `inCaption` follows agree.
 * `until` stops the walk at that index (the caller only asks whether the caption reaches it).
 */
function captionEnd(
  read: PdfLine[],
  start: number,
  pitch: number,
  body: { size: number; font: string },
  furniture: Set<string>,
  until: number = read.length - 1,
): number {
  const lines = [read[start]];
  let end = start;
  while (end < until && continuesCaption(read[end], read[end + 1], pitch, body, furniture, { lines, after: read[end + 2] })) {
    end++;
    lines.push(read[end]);
  }
  return end;
}

/** Two caption openings are side by side when they stand within this many points of one row. */
const CAPTION_ROW_REACH = 6;
/** ...and at least this far apart across the page. */
const CAPTION_COLUMN_APART = 20;

/**
 * Column-aware figure captions (G2, A2 paper 4 item 8). Captions printed side by side under a row of figures ("Fig. 3",
 * "Fig. 5", "Fig. 4", each in a column of its own, eight points small) are read by the page's two-column reader in an
 * order that interleaves their lines and sends the tail of one past the prose of the other column, so each caption lost
 * its second half (the halves leaked into the next section) or was welded to its neighbour's. In a row of two or more
 * caption openings, each opening takes the chain of lines that continue it in ITS column — the same face and size, the
 * nearest opening to the left of the line is this one, one line pitch and a half at most below the line before — and
 * the chain is moved to follow the opening. Lines are moved, never changed; a page with one caption opening in a row,
 * or a line that no chain takes, is as it was.
 */
export function groupSideBySideCaptions(lines: PdfLine[], pitch: number): PdfLine[] {
  if (pitch <= 0) return lines;
  const starts = lines.filter((line) => !line.block && captionOf(line) !== null);
  const rowMates = (start: PdfLine) =>
    starts.filter((other) => other.page === start.page && Math.abs(other.y - start.y) <= CAPTION_ROW_REACH && Math.abs(other.x - start.x) >= CAPTION_COLUMN_APART);
  const row = starts.filter((start) => rowMates(start).length > 0);
  if (row.length === 0) return lines;
  const claimed = new Map<PdfLine, PdfLine[]>();
  const taken = new Set<PdfLine>();
  for (const start of row) {
    const left = row.filter((o) => o.page === start.page && Math.abs(o.y - start.y) <= CAPTION_ROW_REACH + 3 * pitch);
    const chain: PdfLine[] = [];
    let current = start;
    for (;;) {
      const next = lines
        .filter((c) => {
          if (c.page !== start.page || c.block || taken.has(c) || c === start || captionOf(c) !== null) return false;
          if (c.font !== start.font || Math.abs(c.size - start.size) > 0.6) return false;
          const gap = current.y - c.y;
          if (gap <= 0 || gap > pitch * 1.5) return false;
          // the opening nearest to the left of this line (2 pt of slack) is this caption
          const owner = left.filter((o) => o.x <= c.x + 2).sort((a, b) => b.x - a.x)[0];
          return owner === start;
        })
        .sort((a, b) => b.y - a.y)[0];
      if (!next) break;
      chain.push(next);
      taken.add(next);
      current = next;
    }
    if (chain.length > 0) claimed.set(start, chain);
  }
  if (claimed.size === 0) return lines;
  const out: PdfLine[] = [];
  for (const line of lines) {
    if (taken.has(line)) continue;
    out.push(line);
    const chain = claimed.get(line);
    if (chain) out.push(...chain);
  }
  return out;
}

/**
 * Whether a line is a display equation, printed on a line of its own.
 *
 * P8-03 (BACKLOG-32, §1h.41 c): only when it is numbered — it ends in "(3)" or "(3a)" and carries
 * at least one symbol anywhere (a numbered equation can carry words: "where η = 0.5 (2)"). The
 * owner chose this cheap rule knowing it loses an unnumbered equation: a PDF has no TeX, and the
 * rule that also took an unnumbered line of symbols (three of them, under three real words, under
 * half its characters in words) lifted sentence fragments out of the owner's paper — nineteen of
 * them, notation torn from the prose around it, a row of ranges — and none was an equation.
 * An unnumbered line, symbols and all, is a line of prose and joins its paragraph as any line does;
 * and a sentence that happens to end in "(2020)" has no symbol and no such number. Where a numbered
 * equation is printed over several lines the number stands on the last one, and that line alone is
 * the equation.
 *
 * P9-09 (cluster F): the one exception to "a line of symbols is prose" is a stack — two or more short
 * rows a fraction or a sum sets tighter than the page's leading, which `foldStacks` lifts as one whole
 * unnumbered block (or rejoins to the sentence around it) before the paragraphs are read. A single line
 * of symbols, and rows at the ordinary leading, stay prose exactly as above.
 */
export function equationOf(line: PdfLine): OutlineEquation | null {
  const text = line.text.trim();
  if (!text || text.length > EQUATION_MAX) return null;
  const numbered = EQUATION_LABEL.exec(text);
  if (!numbered || !MATH_SYMBOL.test(text)) return null;
  // 1-B3-02 (G2): "Eq. (12)", "(see Fig. 2)", "in equation (3)": a citation of an equation, not the number of one.
  if (CITES_ELSEWHERE.test(text.slice(0, numbered.index))) return null;
  // The number is a run of its own (the gap before it is no test: real ones stand 0.3 em to 20 em from the equation). A row that has the
  // geometry and does not show it (a citation inside a sentence) is prose; a row with one run only (an OCR layer that
  // writes the line whole) has none to judge and is read by its words.
  if (line.tail && !(EQUATION_LABEL.test(line.tail.text) && line.tail.text.startsWith("("))) return null;
  const number = numbered[1].replace(/\s+/g, "").replace(/^[lI]/, "1");
  if (number.includes(".")) {
    // A chapter-numbered label: the number is a run of its own (a row of one run cannot be judged), the row before it is notation
    // and not a sentence, and the label is not a decimal with words around it ("(3.8 eV)" never reaches here: nothing may follow the number).
    if (!line.tail || !CHAPTER_LABEL.test(line.tail.text)) return null;
    if (wordsOf(text.slice(0, numbered.index)).length >= 3) return null;
  }
  return { text: text.slice(0, numbered.index).trim(), number: `(${number})` };
}

function round(n: number): number {
  return Math.round(n * 10) / 10;
}

// ── Lines, column by column ─────────────────────────────────────────────────
//
// A journal paper is set in two columns, and a PDF stores no column: only
// runs of text and where they sit. The columns are found from what the page
// prints — an empty vertical band, a gutter, that runs down many lines with
// text on both sides — and each is read to its end before the next begins.
// The old reading keyed a line by its baseline alone, so two columns whose
// baselines fell within 2.2pt were one line (the gutter a single space) and
// two whose baselines did not were interleaved by height.

/** The empty band between a page's two columns: `a` is where the left
 *  column's text ends, `b` where the right column's begins. */
export interface Gutter {
  a: number;
  b: number;
}

/** Runs set smaller than this share of the page's usual text height are
 *  scripts — a superscript, a subscript, an ordinal, a citation number — not
 *  text of their own. */
const SCRIPT_RATIO = 0.75;
/** A script's baseline sits at most this far above the baseline of the line
 *  it belongs to (a superscript)... */
const SCRIPT_RISE = 7.5;
/** ...or this far below it (a subscript). */
const SCRIPT_DROP = 3.5;
/** A gutter is at least this many ems wide... */
const GUTTER_EM = 2;
/** ...or this many when it lies in the middle of the text's width (P12-50): a journal that sets 9.3pt type 11pt
 *  apart has a gutter of 1.2 em, and no page of it showed a gutter of 2. */
const GUTTER_NARROW_EM = 1;
/** The middle of the text's width: a narrow gutter's centre lies between these shares of it. */
const GUTTER_MIDDLE: readonly [number, number] = [1 / 3, 2 / 3];
/** Two pages' gutters are one position when their right columns' left edges stand within this many points (P12-50)... */
const GUTTER_SAME_PT = 6;
/** ...or this share of an em, whichever is more. */
const GUTTER_SAME_EM = 0.5;
/** The gutter is looked for in the middle of the text's width: between these
 *  shares of it. */
const GUTTER_SEARCH: readonly [number, number] = [0.35, 0.65];
/** Fewer consecutive rows than this with an empty gutter is not a column. */
const GUTTER_MIN_ROWS = 8;
/** Each side of a gutter spans at least this share of the text's width: a
 *  column, not a margin note. */
const COLUMN_MIN_SPAN = 0.3;
/** Running prose fills its column: the median line spans at least this share
 *  of the column. Cards and table cells do not. */
const COLUMN_FILL = 0.6;
/** A row whose text has no gap wider than this many ems across the gutter is
 *  one line — a title, a caption, a full-width paragraph — not two. */
const GUTTER_BRIDGE_EM = 0.8;
/** The label a paragraph can open with, set in a face of its own:
 *  "ABSTRACT: Quillwort cathodes degrade through…". */
const RUN_IN_LABEL = /^(?:abstract|summary|synopsis|key\s*words?|highlights)\s*[:.—–-]?$/i;
/** A script raised by more than this many points above its row's baseline is
 *  a superscript. */
const SUPERSCRIPT_RISE = 1;
/** A citation number: whole numbers joined by commas, dashes or spaces
 *  ("12", "3−5", "5,6", "89 91" — the space is where an en dash did not
 *  survive), and no longer than this. A run that carries a sign of its own is
 *  not one: a charge ("4−", "2+") or a negative exponent ("−13"), which no
 *  citation is. */
const CITATION_MARK = /^\d+(?:[\s,\u2013\u2212-]+\d+)*$/;
const CITATION_MARK_MAX = 12;
/** What a citation number stands after: the end of a clause, a bracket or a
 *  quote ("materials.12", "films,3−5", "“fatigue”16"), a suspended hyphen of any kind (- ‐ ‑ −,
 *  P10-37) ("inter-5,6 and intragranular"), a word of three letters or more
 *  ("degradation17"), a capitalised pair, which is an element ("Fe30"), or a
 *  formula that already ends in digits ("ZnTiO335"). After a digit, a
 *  one-letter variable or one or two lower-case letters ("10−3", "R2", "cm2",
 *  "s−1") a raised digit is an exponent, and it is kept. */
const CITED = /(?:[.,;:!?)\]\u201D\u2019"']|\p{L}[-\u2010\u2011\u2212]|\p{L}{3,}|\p{Lu}\p{Ll}|[\p{L})][\d\u2080-\u2089]+)$/u;
/** A bracketed group with a slash in it and no space: "(i/imax)", and one that holds a bracketed
 *  label of its own, "(j/j(limiting))" (P9-13b). One raised digit after it is an exponent
 *  ("(i/imax)2"), not a citation of the group. */
const RATIO_GROUP = /\([^()\s]*\/[^()\s]*(?:\([^()\s]*\)[^()\s]*)?\)$/;
/** ...and a bracketed group with a maths symbol in it and no space (P10-37, BACKLOG-28): an operator between two
 *  operands, "(x+y)", "(E−Ef)", "(a×b)", or a symbol that is maths wherever it stands, "(ΔT)". An ASCII hyphen and an en
 *  dash are no operator here ("(Ni-rich)", "(1990–2000)" are names and ranges); the group's one raised digit is an
 *  exponent, as the ratio's is. */
const MATH_GROUP = /\((?:[^()\s]+[+\u2212\u00D7\u00B7=<>\u00B1][^()\s]+|[^()\s]*[\u0394\u2202\u2207\u2211\u222B\u221A][^()\s]*)\)$/;
/** A run made only of combining marks: the overbar of a Miller index (U+0305), an accent, a
 *  vector arrow. The PDF draws it as a run of its own, with no width, and stores a space run
 *  behind it in the mark's own face. */
const COMBINING_RUN = /^[\u0300-\u036F\u20D0-\u20FF]+$/;
const COMBINING_TAIL = /[\u0300-\u036F\u20D0-\u20FF]+$/;
/** A mark that stands on a digit, a bracket or a sign is the middle of an index ("R3̅m",
 *  "(12̅10)"): the run behind it follows with no space when it starts within this many ems of the
 *  mark's edge, whatever else the gap would say. A mark on a letter ("x̄", an accent) ends a word
 *  as often as it ends an index, so the gap there is read as it always was. */
const MARK_REACH_EM = 0.5;
/** A script set more than this many points under its row's baseline is a subscript. */
const SUBSCRIPT_FALL = 1;
/** A label set under or over a one-letter variable that is a symbol is written joined to it:
 *  letters and digits, up to three of them ("RCT", "TH", "Eg", "Dw", "I0", "jmax"). Any other
 *  label, a word or a range ("area", "limiting", "0-4 μm"), is written in brackets: "f(area)". */
const SYMBOL_LABEL = /^[\p{L}\d]{1,3}$/u;
/** ...bar the short words that read as a word once joined to a letter ("ton", "toff", "tin"): the
 *  two ends of a switch or a flow, "t(on)" and "t(off)". */
const WORD_LABEL = /^(?:on|off|in|out)$/;
/** A raised label that is a number and a unit ("0−4 μm", "8-15 μm"): the grain-size fractions of
 *  "f 0-4 μm = 0.19". It is bracketed after its variable too. */
const RANGE_LABEL = /^\d[\d.,\u2212\u2013-]*\s+\p{L}+$/u;
/** A label touches its variable when it starts within this many ems of the variable's edge
 *  (2pt at 10pt; the page's own gaps run to 1.5): a stored space run between them, a fraction of a
 *  point wide, does not part them, and a space a word apart (0.25em and more) does. */
const LABEL_TOUCH_EM = 0.2;
/** What a raised run made only of these is written in: an exponent or a charge
 *  as Unicode superscripts ("cm²", "10⁻¹³", "Ni²⁺"). The signs a PDF uses — the
 *  minus sign, the hyphen, the en dash — are one superscript minus. */
const SUPERSCRIPT: Readonly<Record<string, string>> = {
  "0": "\u2070", "1": "\u00B9", "2": "\u00B2", "3": "\u00B3", "4": "\u2074",
  "5": "\u2075", "6": "\u2076", "7": "\u2077", "8": "\u2078", "9": "\u2079",
  "+": "\u207A", "\u2212": "\u207B", "-": "\u207B", "\u2013": "\u207B",
};
/** What a lowered group made only of these is written in: the stoichiometry of a formula as
 *  Unicode subscripts ("LiCoO₂", "Li₁₋ₓCoO₂"). U+2080-U+208E, and the letter x (U+2093), the "1−x" of
 *  a solid solution. Only these have a subscript form: a group with any other character ("A1g",
 *  "RCT", "0.5") is not one (P9-14). */
const SUBSCRIPT: Readonly<Record<string, string>> = {
  "0": "\u2080", "1": "\u2081", "2": "\u2082", "3": "\u2083", "4": "\u2084",
  "5": "\u2085", "6": "\u2086", "7": "\u2087", "8": "\u2088", "9": "\u2089",
  "+": "\u208A", "\u2212": "\u208B", "-": "\u208B", "=": "\u208C", "(": "\u208D", ")": "\u208E",
  x: "\u2093",
};
/** The part of a lowered group that opens it: digits, signs and x, with a digit among them. A lone x
 *  ("Lix", "Nix") is left as P9-13b writes it: the digit of such a formula is often not a run of its own
 *  (pdf.js merges it into the full-size run before it), and "Liₓ" beside a plain "CoO2" reads worse than
 *  "Lix" beside it. */
const SUBSCRIPT_HEAD = /^(?=[+\u2212=x-]*[0-9])[0-9+\u2212=x-]+/;
/** A lowered group written whole: digits, signs, x and brackets. */
const SUBSCRIPT_WHOLE = /^[0-9+\u2212=x()-]+$/;

/**
 * How many characters, counted without the white space between them, of a lowered group are
 * written as subscripts: all of them when each has a subscript form and the brackets close
 * ("1−x", "2", "1(2)"); only its head when the rest is a bracketed argument the page lowers too
 * ("0 (hkl)" is I₀ and "(hkl)": hkl has no subscript form); none for any other group ("1g", "CT",
 * "0.5").
 */
function subscriptLength(group: string): number {
  const text = group.replace(/\s+/g, "");
  const head = SUBSCRIPT_HEAD.exec(text)?.[0];
  // A group that ends on a sign ("3+", "4−") is a charge set low, not a stoichiometry.
  if (!head || /[+\u2212=-]$/.test(head)) return 0;
  const rest = text.slice(head.length);
  if (!rest) return head.length;
  if (rest[0] !== "(" && rest[0] !== ")") return 0;
  let depth = 0;
  for (const c of text) {
    depth += c === "(" ? 1 : c === ")" ? -1 : 0;
    if (depth < 0) break;
  }
  return SUBSCRIPT_WHOLE.test(text) && depth === 0 ? text.length : head.length;
}

/** One baseline's worth of runs. */
interface Row {
  y: number;
  items: PdfTextItem[];
  /** The scripts folded into the row from above its baseline: superscripts. */
  raised?: Set<PdfTextItem>;
  /** The scripts folded into the row from under its baseline: subscripts. */
  lowered?: Set<PdfTextItem>;
}

const median = (values: number[]): number =>
  values.length > 0 ? [...values].sort((x, y) => x - y)[Math.floor(values.length / 2)] : 0;

/** The text height most of the page's characters are set at. */
function usualHeight(items: PdfTextItem[]): number {
  const chars = new Map<number, number>();
  for (const item of items) chars.set(round(item.height), (chars.get(round(item.height)) ?? 0) + item.str.trim().length);
  return [...chars.entries()].sort((a, b) => b[1] - a[1])[0]?.[0] ?? 0;
}

/**
 * Runs gathered into rows by baseline, top of the page first. A script folds
 * into the row it belongs to, not into a row of its own placed above it:
 * "after the 1st, 20th cycle" is one line, not "st th" over "after the 1 , 20
 * cycle". `text` is the page's usual text height; 0 turns the folding off.
 *
 * The space a journal PDF stores after a script is a run of its own, set at
 * the script's height and on its baseline: it is a script too (P9-08). Placed
 * as text it opened a row at the script's baseline, 4pt above the line the
 * script belongs to, and the script folded into that row at no distance
 * instead — a line of its own, read as an indent or thrown away as a folio.
 * Only rows of full-size runs own a script; a script with none near it is
 * small print (a footer, a note) and keeps the reading it always had.
 */
function rowsOf(items: PdfTextItem[], text: number): Row[] {
  const rows: Row[] = [];
  const scripts: PdfTextItem[] = [];
  const place = (item: PdfTextItem) => {
    const row = rows.find((r) => Math.abs(r.y - item.y) <= LINE_TOLERANCE);
    if (row) row.items.push(item);
    else rows.push({ y: round(item.y), items: [item] });
  };
  for (const item of items) {
    if (text > 0 && item.height < text * SCRIPT_RATIO) scripts.push(item);
    else place(item);
  }
  /** The nearest of these rows the script sits within the window of. */
  const ownerOf = (script: PdfTextItem, among: Row[]): Row | undefined => {
    let nearest: Row | undefined;
    for (const row of among) {
      const rise = script.y - row.y;
      if (rise < -SCRIPT_DROP || rise > SCRIPT_RISE) continue;
      if (!nearest || Math.abs(rise) < Math.abs(script.y - nearest.y)) nearest = row;
    }
    return nearest;
  };
  const fold = (script: PdfTextItem, row: Row) => {
    row.items.push(script);
    if (script.y - row.y > SUPERSCRIPT_RISE) (row.raised ??= new Set()).add(script);
    else if (row.y - script.y > SUBSCRIPT_FALL) (row.lowered ??= new Set()).add(script);
  };
  const base = rows.slice();
  const small: PdfTextItem[] = [];
  for (const script of scripts) {
    const row = ownerOf(script, base);
    if (row) fold(script, row);
    else small.push(script);
  }
  // Small print: a space is placed as text was before, and the words that follow
  // may join the rows made so far, small print's own among them.
  for (const script of small) if (!script.str.trim()) place(script);
  for (const script of small) {
    if (!script.str.trim()) continue;
    const row = ownerOf(script, rows);
    if (row) fold(script, row);
    else place(script);
  }
  // Down the page: PDF y grows upward.
  return rows.sort((a, b) => b.y - a.y);
}

/** The longest run of text among these: the one whose face the line is set in. */
const longestRun = (runs: PdfTextItem[]): PdfTextItem =>
  runs.reduce((best, i) => (i.str.trim().length > best.str.trim().length ? i : best), runs[0]);

/**
 * The runs of a raised mark that are the exponent or charge of the raised run before them, as indexes into
 * `runs[from..to)` (P9-37). A run set raised again, above the raised run before it by more than the rise a
 * script needs to be one, no larger than it, made only of characters that have a superscript form, and starting
 * within reach of its edge, is that run's own: the label "ab" with its charge "3+" above it. A sign and its digits
 * stored as two runs on that higher level ("−" "1") are one charge. Anything else in the mark, a run at the
 * label's own height, one with a letter or a point in it, one set apart, is not.
 */
function exponentsOf(runs: PdfTextItem[], from: number, to: number): number[] {
  const found: number[] = [];
  // The last run with text in it, and whether it was taken here as an exponent.
  let before: PdfTextItem | null = null;
  let taken = false;
  for (let j = from; j < to; j++) {
    const run = runs[j];
    const str = run.str.trim();
    if (!str) continue;
    const touches = !!before && run.x - (before.x + (before.width || 0)) < LABEL_TOUCH_EM * before.height;
    const digits = [...str].every((c) => c in SUPERSCRIPT);
    if (before && touches && digits && run.height <= before.height && run.y - before.y > SUPERSCRIPT_RISE) {
      found.push(j);
      taken = true;
    } else if (before && touches && digits && run.height <= before.height && taken && Math.abs(run.y - before.y) <= SUPERSCRIPT_RISE) {
      found.push(j);
    } else {
      taken = false;
    }
    before = run;
  }
  return found;
}

/** A lowered run and a raised run that start within this many em of each other are one stacked pair. */
const STACK_EM = 0.3;
/** A run that shows something: a letter, a digit, a sign or a mark (an invisible operator is not one). */
const SHOWS = /[\p{L}\p{N}\p{S}\p{P}]/u;

/**
 * Where a subscript and a superscript are printed one above the other at the same x ("ν" with m under and 2/3 above),
 * the PDF stores them in either order, and sorted by x the lowered run lands in the middle of the raised mark and cuts it
 * ("ν ²m/3"). A lowered run that cuts a raised mark in two this way is moved ahead of the raised runs, which become
 * one mark: raised runs that show something right before it and right after it, the second starting where the first
 * ends, the one before it starting at the lowered run's x, and the lowered run a letter label. Any other lowered run
 * is left where it is. `heads` are the first runs of those groups, `lows` the lowered runs. The subscript stands on
 * its base: the sliver of a space the PDF stores between them is not a word break.
 */
function stackedOrder(
  runs: PdfTextItem[],
  raised?: ReadonlySet<PdfTextItem>,
  lowered?: ReadonlySet<PdfTextItem>,
): { runs: PdfTextItem[]; heads: Set<PdfTextItem>; lows: Set<PdfTextItem> } {
  const heads = new Set<PdfTextItem>();
  const lows = new Set<PdfTextItem>();
  if (!raised?.size || !lowered?.size) return { runs, heads, lows };
  let out = runs;
  for (const low of runs) {
    if (!lowered.has(low) || !low.str.trim()) continue;
    const at = out.indexOf(low);
    // Only a lowered run that cuts a raised mark in two: raised runs right before it and right after it.
    let from = at;
    while (from > 0 && raised.has(out[from - 1])) from--;
    let to = at + 1;
    while (to < out.length && raised.has(out[to])) to++;
    if (!out.slice(from, at).some((r) => SHOWS.test(r.str)) || !out.slice(at + 1, to).some((r) => SHOWS.test(r.str))) continue;
    const group = [...out.slice(from, at), ...out.slice(at + 1, to)];
    // The raised mark runs on across it: the raised run after it starts where the one before it ends.
    const next = out.slice(at + 1, to).find((r) => SHOWS.test(r.str));
    const prev = out.slice(from, at).reverse().find((r) => SHOWS.test(r.str));
    if (!next || !prev || next.x - (prev.x + (prev.width || 0)) > STACK_EM * low.height) continue;
    // The pair is a letter label (a subscript "m", "s") under an exponent that opens at its x.
    if (!/^\p{L}+$/u.test(low.str.trim()) || Math.abs(out[at - 1].x - low.x) > STACK_EM * low.height) continue;
    out = [...out.slice(0, from), low, ...group, ...out.slice(to)];
    heads.add(group[0]);
    lows.add(low);
  }
  return { runs: out, heads, lows };
}

/**
 * Runs read left to right as one line. A citation number raised above the line
 * (`raised`) is left out when it stands after a word or the end of a clause —
 * "…and other materials.12", "…grown on gold,3−5" — and kept where it is an
 * exponent: it carries nothing a reader of the digest needs, and glued to the
 * word before it, it reads as a digit in it. Raised runs that follow each
 * other are one mark, however the PDF split it ("21", "−", "23"). A kept mark
 * made only of digits and signs is written in Unicode superscripts ("cm²",
 * "10⁻¹³", "Ni²⁺"), so it does not read as a digit in the word (P9-08).
 *
 * A run of combining marks only (the overbar of a Miller index) sits on the glyph before it and
 * takes no space on either side: "R3̅m", "(12̅10)". The PDF stores a space run behind it, a few
 * hundredths of a point wide, and the next digit starts a fraction of a point on; neither is a
 * word break (P9-13b).
 *
 * A subscript (`lowered`) or a raised number-and-unit label ("0−4 μm") that touches a one-letter
 * variable run is that variable's label. A symbol, up to three letters or digits ("RCT", "Eg",
 * "I0", "jmax"), stays joined to it; a word or a range is written in brackets, "f(area)",
 * "f(0-4 μm)", "t(on)", so that the space the PDF puts or does not put between the two (a stored
 * run 0.15pt wide, or none) no longer shows. Inside a subscript, no space stands before a
 * parenthesis: "I0 (hkl)" is "I0(hkl)". A parenthetical set at the line's size after a subscript,
 * and any after an exponent, keeps its space: "Eg (eV)", "cm⁻² (at C/10)" (P9-13b).
 *
 * A lowered group made only of digits, signs and x, with a digit among them, that touches a letter or
 * a closing bracket is the stoichiometry of a formula and is written with the Unicode subscripts:
 * "LiCoO₂", "Li₁₋ₓCoO₂", "I₀(hkl)" (its bracketed argument, which has no subscript form, stays plain).
 * A group with any other letter ("A1g", "RCT"), a point ("0.5"), a sign at its end (a charge set low),
 * or one that stands apart from its base is written as before. The charge stays P9-08's raised
 * superscript: "CoO₂⁻" (P9-14).
 *
 * A raised mark with a letter in it is written as the PDF has it ("st", "2a"), bar the exponent or charge
 * raised again above one of its runs (`exponentsOf`): "K" + raised "ab" + raised-again "3+" is "Kab³⁺" (P9-37).
 */
function lineOf(
  page: number,
  y: number,
  runs: PdfTextItem[],
  raised?: ReadonlySet<PdfTextItem>,
  lowered?: ReadonlySet<PdfTextItem>,
): PdfLine | null {
  // A subscript and a superscript stacked at one x: the subscript first, the superscript one mark after it.
  const stack = stackedOrder(runs, raised, lowered);
  runs = stack.runs;
  // P12-70: a row a drop cap heads, if it is one.
  const capRow = capRowOf(runs);
  let capWasJoined = false;
  // A PDF stores runs, not words: two runs set apart on the page are two
  // words even where neither carries a space ("Ashish Vaswani" and "Noam
  // Shazeer" arrived as one string until this gap was measured).
  let text = "";
  let cursor = Number.NaN;
  let judged = -1;
  // The raised runs up to this one are a mark of digits and signs, written as superscripts.
  let superscripts = -1;
  // The runs of a raised mark with letters in it that are an exponent or a charge raised again above a run of it.
  const exponents = new Set<number>();
  // The face of the combining mark just written: the space run the PDF stores behind it in that face is its own.
  let markFont: string | null = null;
  // The mark stands on a digit, a bracket or a sign: the run behind it starts within reach, or is a word apart.
  let tied = false;
  // The last run written that has text in it: the variable a label may stand under.
  let last: PdfTextItem | null = null;
  // The lowered runs up to this one have been judged: as the stoichiometry of a formula or as a label.
  let lowJudged = -1;
  // A lowered group written as subscripts: its first and last run, and how many of its characters remain.
  let subFrom = -1;
  let subTo = -1;
  let subLeft = 0;
  // A label to be written in brackets: where its bracket opens in `text`, its first and its last run.
  let labelAt = -1;
  let labelFrom = -1;
  let labelTo = -1;
  /** Opens a bracket for the script runs `from..to` when they are a label that touches a one-letter variable. */
  const openLabel = (from: number, to: number) => {
    const first = runs.slice(from, to + 1).find((run) => run.str.trim());
    if (labelAt >= 0 || !last || !first || !/^\p{L}$/u.test(last.str.trim())) return;
    if (raised?.has(last) || lowered?.has(last) || first.x - cursor >= LABEL_TOUCH_EM * last.height) return;
    text = text.trimEnd();
    labelAt = text.length;
    labelFrom = from;
    labelTo = to;
  };
  for (let i = 0; i < runs.length; i++) {
    const item = runs[i];
    if (raised?.has(item) && i > judged) {
      let end = i + 1;
      while (end < runs.length && raised.has(runs[end])) end++;
      const mark = runs.slice(i, end).map((run) => run.str).join("").trim();
      const shape = mark.length <= CITATION_MARK_MAX && CITATION_MARK.test(mark);
      const before = text.trimEnd();
      if (!stack.heads.has(item) && shape && CITED.test(before) && !(mark.length === 1 && (RATIO_GROUP.test(before) || MATH_GROUP.test(before)))) {
        const last = runs[end - 1];
        // The space a raised run carried is the one the next word needs.
        if (text && /\s$/.test(last.str) && !/\s$/.test(text)) text += " ";
        cursor = last.x + (last.width || 0);
        i = end - 1;
        continue;
      }
      judged = end - 1;
      // A whole raised mark of digits and signs, with a word before it to stand on: an exponent
      // or a charge, not a footnote number at the head of a line. Letters, a point or a slash
      // in it ("st", "2a", "1/2", "0−4 μm") leave it as the PDF has it.
      const whole = !!mark && [...mark].every((c) => c in SUPERSCRIPT);
      superscripts = text.trim() && whole ? judged : -1;
      // The mark stacked over a subscript is an exponent, a fraction of one ("2/3") included: written in superscripts
      // with the plain slash between ("νm²/³"; the fraction slash is stripped downstream), it cannot be read as a digit of the subscript or of the word before it.
      if (stack.heads.has(item) && mark && text.trim() && [...mark].every((c) => c in SUPERSCRIPT || c === "/")) {
        superscripts = judged;
      }
      // A mark with letters in it is written flat, bar the exponent or charge raised again above one of its
      // runs: "ab" + "3+" is "ab³⁺" (P9-37).
      if (text.trim() && mark && !whole) for (const j of exponentsOf(runs, i, end)) exponents.add(j);
      // A number and a unit raised behind a one-letter variable ("f" + "0−4 μm") is that variable's label.
      if (superscripts !== judged && RANGE_LABEL.test(mark)) openLabel(i, judged);
    }
    if (lowered?.has(item) && i > lowJudged) {
      let end = i + 1;
      while (end < runs.length && lowered.has(runs[end])) end++;
      lowJudged = end - 1;
      const under = runs.slice(i, end).map((run) => run.str).join("").trim();
      // The stoichiometry of a formula, digits and signs set under a letter or a bracket that it touches:
      // "LiCoO" + "2" is LiCoO₂, "Li" + "1−x" is Li₁₋ₓ, "I" + "0 (hkl)" is I₀(hkl). The space the PDF
      // stores between the two, a fraction of a point wide, is not one.
      const first = runs.slice(i, end).find((run) => run.str.trim());
      const length = subscriptLength(under);
      if (
        length > 0 && first && last && !raised?.has(last) && !lowered?.has(last) && /[\p{L})\]]$/u.test(last.str) &&
        first.x - (last.x + (last.width || 0)) < LABEL_TOUCH_EM * last.height
      ) {
        text = text.trimEnd();
        subFrom = i;
        subTo = lowJudged;
        subLeft = length;
      } else if (/\p{L}/u.test(under) && !under.includes("(") && (!SYMBOL_LABEL.test(under) || WORD_LABEL.test(under))) {
        // A word or a range under a one-letter variable, not a symbol and not a bracketed argument: "f" + "area".
        openLabel(i, lowJudged);
      }
    }
    if (!item.str.trim()) {
      // The space the PDF stores behind a combining mark, in the mark's own face, is not a word break.
      if (item.fontName === markFont) {
        cursor = item.x + (item.width || 0);
        continue;
      }
      markFont = null;
    }
    const isMark = COMBINING_RUN.test(item.str);
    const gap = item.x - cursor;
    // The parenthesis of a subscript ("I" + "0 (hkl)") follows its symbol with no space.
    const argument = !!last && !!lowered?.has(item) && !!lowered.has(last) && item.str.trimStart().startsWith("(");
    // A subscript follows its formula, and its own characters follow each other, with no space.
    const subscript = subLeft > 0 && i >= subFrom && i <= subTo;
    // P12-70: a drop cap is joined to the word it starts ("S" + "econdary"), though the page leaves the gap of its padding.
    const capJoined = capRow !== undefined && i === capRow.next && gap <= capRow.size * CAP_WORD_GAP_EM && CAP_CONTINUES.test(item.str);
    if (capJoined) capWasJoined = true;
    const joined = isMark || (tied && gap < MARK_REACH_EM * item.height) || i === labelFrom || argument || subscript || capJoined || stack.lows.has(item);
    if (!joined && text && Number.isFinite(cursor) && gap > Math.max(1, item.height * 0.18) && !/\s$/.test(text)) {
      text += " ";
    }
    if (argument || stack.lows.has(item)) text = text.trimEnd();
    // A mark sits on the glyph before it: the last that is not a mark itself.
    const base = text.replace(COMBINING_TAIL, "").slice(-1);
    let written = (i <= superscripts || exponents.has(i)) && raised?.has(item) ? [...item.str].map((c) => SUPERSCRIPT[c] ?? c).join("") : item.str;
    if (subscript) {
      let sub = "";
      for (const c of item.str) {
        // The subscript's own characters are written, the white space between them dropped; what the group
        // holds after them (the argument "(hkl)", the space behind it) is written as it is.
        if (subLeft <= 0) sub += c;
        else if (!/\s/.test(c)) {
          sub += SUBSCRIPT[c] ?? c;
          subLeft--;
        }
      }
      written = sub;
    }
    text += lowered?.has(item) ? written.replace(/\s+\(/g, "(") : written;
    cursor = item.x + (item.width || 0);
    if (item.str.trim()) last = item;
    if (i === labelTo && labelAt >= 0) {
      const inner = text.slice(labelAt);
      text = `${text.slice(0, labelAt)}(${inner.trim()})${inner.slice(inner.trimEnd().length)}`;
      labelAt = labelFrom = labelTo = -1;
    }
    if (item.str.trim()) {
      markFont = isMark && base.trim() ? item.fontName : null;
      tied = isMark && !!base.trim() && !/\p{L}/u.test(base);
    }
  }
  text = text.replace(/\s+/g, " ").trim();
  if (text.length === 0) return null;
  return {
    page,
    text,
    x: round(runs[0].x),
    y: round(y),
    size: round(Math.max(...runs.map((i) => i.height))),
    titleSize: characterSize(runs),
    font: longestRun(runs).fontName,
    ...tailOf(runs),
    ...inkOf(runs),
    ...(capRow ? { cap: { rest: capRow.rest, letters: capRow.letters, textX: round(capRow.textX), ...(capWasJoined ? { joined: true as const } : {}) } } : {}),
  };
}

/** The left and right edge of the runs of a row that hold a character. */
function inkOf(runs: readonly PdfTextItem[]): { left: number; right: number } {
  const ink = runs.filter((run) => run.str.trim());
  const used = ink.length > 0 ? ink : runs;
  return { left: round(Math.min(...used.map((i) => i.x))), right: round(Math.max(...used.map((i) => i.x + (i.width || 0)))) };
}

/** The row's last run and the gap before it; nothing for a row of one run. An OCR layer can write a number in three runs
 *  ("( 1", " ", ")"): when the last run is a closing bracket alone, the tail reaches back to the run that opens it. */
function tailOf(runs: readonly PdfTextItem[]): { tail?: { text: string; gap: number } } {
  const ink = runs.filter((run) => run.str.trim());
  if (ink.length < 2) return {};
  let from = ink.length - 1;
  if (ink[from].str.trim() === ")" && from >= 1 && ink[from - 1].str.trim().startsWith("(")) from -= 1;
  const first = ink[from];
  const before = ink[from - 1];
  if (!before) return {};
  const text = ink.slice(from).map((run) => run.str.trim()).join(" ");
  return { tail: { text, gap: round(first.x - (before.x + (before.width || 0))) } };
}

/** P12-64: sizes this close (points) are one size when the title is read: a title wraps onto lines set alike. */
const TITLE_SIZE_JOIN = 0.6;

/**
 * P12-64: the size most of a line's characters are set in. Each run weighs its characters (white space not
 * counted); sizes within `TITLE_SIZE_JOIN` of one another weigh together; the heaviest wins, the larger on a tie, and
 * is read as the mean of the sizes that weigh with it. A line set in one size reads that size, as `size` does; a 40 pt
 * drop cap on a line of 9 pt words reads 9, and a 24 pt title line with a raised 12 pt mark still reads 24.
 */
function characterSize(runs: readonly PdfTextItem[]): number {
  const weighed = runs
    .map((run) => ({ size: run.height, chars: [...run.str.replace(/\s+/g, "")].length }))
    .filter((run) => run.chars > 0);
  if (weighed.length === 0) return round(Math.max(...runs.map((run) => run.height)));
  let best = { anchor: -Infinity, weight: 0, mean: 0 };
  for (const { size } of weighed) {
    const near = weighed.filter((run) => Math.abs(run.size - size) <= TITLE_SIZE_JOIN);
    const weight = near.reduce((n, run) => n + run.chars, 0);
    if (weight > best.weight || (weight === best.weight && size > best.anchor)) {
      best = { anchor: size, weight, mean: near.reduce((n, run) => n + run.size * run.chars, 0) / weight };
    }
  }
  return round(best.mean);
}

/**
 * A row as a line — or as two, when it opens with a run-in label in a face of
 * its own: "ABSTRACT:" in bold ahead of the abstract's words is a heading and
 * the line the abstract starts on, so the abstract has a heading to be found by.
 */
function linesOfRow(page: number, row: Row): PdfLine[] {
  const ordered = [...row.items].sort((a, b) => a.x - b.x);
  const [first, ...rest] = ordered;
  if (rest.length > 0 && RUN_IN_LABEL.test(first.str.trim()) && first.fontName !== longestRun(rest).fontName) {
    const label = lineOf(page, row.y, [first], row.raised, row.lowered);
    const words = lineOf(page, row.y, rest, row.raised, row.lowered);
    if (label && words) return [{ ...label, text: label.text.replace(/[:.—–-]$/, "") }, words];
  }
  const line = lineOf(page, row.y, ordered, row.raised, row.lowered);
  return line ? [withStackFacts(line, row, ordered)] : [];
}

/** Runs gathered into lines by baseline. */
function linesOfItems(page: number, items: PdfTextItem[], text: number): PdfLine[] {
  return rowsOf(items, text).flatMap((row) => linesOfRow(page, row));
}

/** The width of the runs a row holds, first edge to last. */
const extent = (runs: PdfTextItem[]): number =>
  Math.max(...runs.map((i) => i.x + i.width)) - Math.min(...runs.map((i) => i.x));

/** The longest run of consecutive rows no text of which touches the band
 *  `[x0, x0 + width)`. A row that does touch it ends a run. */
function longestClearRun(rows: Row[], x0: number, width: number): Row[] {
  let run: Row[] = [];
  let longest: Row[] = [];
  for (const row of rows) {
    if (row.items.every((i) => i.x + i.width <= x0 || i.x >= x0 + width)) {
      run.push(row);
      continue;
    }
    if (run.length > longest.length) longest = run;
    run = [];
  }
  return run.length > longest.length ? run : longest;
}

/**
 * The gutter of a page set in two columns, or null.
 *
 * A 1.5-em band is slid across the middle of the text's width, and the band
 * that stays empty for the most consecutive rows is the candidate. It is a
 * gutter when that run is at least `GUTTER_MIN_ROWS` rows with text on both
 * sides in at least that many of them, each side spans a good share of the
 * page's text and its median line fills it. Rows that cross the band — a
 * title, a figure caption — end a run but do not stop the page from being
 * two columns. Where no 2-em band is a gutter, a band of 1 em whose centre
 * lies in the middle third of the text's width is tried the same way (P12-50):
 * a journal can set its columns 1.2 em apart. A page of fewer than twice
 * `GUTTER_MIN_ROWS` baselines has too little text to show a gutter of its own;
 * it takes the paper's (`gutterPrior`). `text` is the page's usual text
 * height; scripts are not ink.
 */
export function gutterOf(items: PdfTextItem[], text: number): Gutter | null {
  const ink = items.filter((i) => i.str.trim() && i.width > 0 && i.height >= text * SCRIPT_RATIO);
  const rows = rowsOf(ink, 0);
  if (rows.length < GUTTER_MIN_ROWS * 2) return null;
  const lo = Math.min(...ink.map((i) => i.x));
  const hi = Math.max(...ink.map((i) => i.x + i.width));
  const span = hi - lo;

  const width = GUTTER_EM * text;
  const slid: number[] = [];
  for (let x0 = lo + span * GUTTER_SEARCH[0]; x0 + width <= lo + span * GUTTER_SEARCH[1]; x0 += 1) slid.push(x0);
  const narrow = GUTTER_NARROW_EM * text;
  return (
    gutterIn(rows, slid, width, span) ??
    gutterIn(rows, narrowStarts(ink, lo + span * GUTTER_MIDDLE[0] - narrow / 2, lo + span * GUTTER_MIDDLE[1] - narrow / 2), narrow, span)
  );
}

/**
 * Where a band of a narrow gutter's width is worth trying, from `from` to `to`: where the window opens and
 * wherever an item ends inside it. A clear band slid left stays clear until it meets the end of an item, so
 * these places are all the bands there are — a one-point slide can step over a gutter 1.05 em wide.
 */
function narrowStarts(ink: PdfTextItem[], from: number, to: number): number[] {
  const starts = new Set([from]);
  for (const i of ink) if (i.x + i.width > from && i.x + i.width <= to) starts.add(i.x + i.width);
  return [...starts].sort((x, y) => x - y);
}

/** The gutter of `rows` that a band of `width` starting at one of `starts` makes, or null: the rule `gutterOf` explains. */
function gutterIn(rows: Row[], starts: number[], width: number, span: number): Gutter | null {
  let best: { x0: number; run: Row[] } | null = null;
  for (const x0 of starts) {
    const run = longestClearRun(rows, x0, width);
    if (run.length < GUTTER_MIN_ROWS || (best && run.length <= best.run.length)) continue;
    // A column can be mostly a figure (a page of one column of text and one of
    // picture): what makes a column is a run of lines, not a share of the page.
    const onLeft = run.filter((r) => r.items.some((i) => i.x + i.width <= x0)).length;
    const onRight = run.filter((r) => r.items.some((i) => i.x >= x0 + width)).length;
    if (onLeft >= GUTTER_MIN_ROWS && onRight >= GUTTER_MIN_ROWS) best = { x0, run };
  }
  if (!best) return null;

  const { x0, run } = best;
  const all = run.flatMap((r) => r.items);
  const left = all.filter((i) => i.x + i.width <= x0);
  const right = all.filter((i) => i.x >= x0 + width);
  const a = Math.max(...left.map((i) => i.x + i.width));
  const b = Math.min(...right.map((i) => i.x));
  const leftSpan = extent(left);
  const rightSpan = extent(right);
  // Each side must be a column, not a margin note...
  if (leftSpan < span * COLUMN_MIN_SPAN || rightSpan < span * COLUMN_MIN_SPAN) return null;
  // ...of prose, not cards or table cells: the median line fills its side.
  const lineWidths = (side: (r: Row) => PdfTextItem[]) => median(run.map(side).filter((r) => r.length > 0).map(extent));
  const fills =
    lineWidths((r) => r.items.filter((i) => i.x + i.width <= a + 0.5)) >= leftSpan * COLUMN_FILL &&
    lineWidths((r) => r.items.filter((i) => i.x >= b - 0.5)) >= rightSpan * COLUMN_FILL;
  return fills ? { a, b } : null;
}

/**
 * The gutter most pages of a paper agree on: what a page that shows none of
 * its own (a page of figures, a page of few lines) is set in. The pages'
 * gutters are grouped by position — the right column's left edge, within about
 * 6pt or half an em (P12-50), for the same journal's gutter falls a few points
 * either side from page to page — and the group with the most pages is the
 * paper's. Null when fewer than two pages agree.
 */
export function gutterPrior(pages: PdfPageText[]): Gutter | null {
  const found: (Gutter & { reach: number })[] = [];
  for (const { items: all } of pages) {
    const items = all.filter((i) => i.str);
    const text = usualHeight(items);
    const gutter = gutterOf(items, text);
    if (gutter) found.push({ ...gutter, reach: Math.max(GUTTER_SAME_PT, GUTTER_SAME_EM * text) });
  }
  // Each gutter is tried as the group's centre; the first of the largest groups wins a tie.
  let top: typeof found = [];
  for (const centre of found) {
    const group = found.filter((g) => Math.abs(g.b - centre.b) <= Math.max(g.reach, centre.reach));
    if (group.length > top.length) top = group;
  }
  if (top.length < 2) return null;
  // The right column's left edge is the steady one; the left edge moves with an overhang.
  return { a: Math.min(...top.map((g) => g.a)), b: median(top.map((g) => g.b)) };
}

/** Whether a row's text runs unbroken across the gutter — a title, a caption,
 *  a full-width paragraph — rather than a line of each column at one height. */
function crossesGutter(row: Row, gutter: Gutter, text: number): boolean {
  const ordered = row.items.filter((i) => i.str.trim()).sort((a, b) => a.x - b.x);
  if (!ordered.some((i) => i.x < gutter.a - 1) || !ordered.some((i) => i.x + i.width > gutter.b + 1)) return false;
  let reach = -Infinity;
  for (const item of ordered) {
    // A gap wider than a word space, lying over the gutter, means two lines.
    if (reach > -Infinity && item.x - reach > GUTTER_BRIDGE_EM * text && reach < gutter.b && item.x > gutter.a) return false;
    reach = Math.max(reach, item.x + item.width);
  }
  return true;
}

/** A stretch of a page between two full-width lines: the runs of its left column and of its right. */
interface Band {
  left: PdfTextItem[];
  right: PdfTextItem[];
}

/**
 * Items on one page, gathered into lines by baseline — column by column on a
 * page set in two. `prior` is the paper's usual gutter (`gutterPrior`), for a
 * page too sparse to show one of its own.
 *
 * Reading order: down the page, a full-width line stands where it is and ends
 * the band above it; a band is its left column top to bottom, then its right
 * column top to bottom. Each column's lines are built on their own, so two
 * columns whose baselines agree are not welded and two whose baselines drift
 * are not interleaved. A run belongs to the column it starts in: a word that
 * overhangs the gutter stays with its line.
 */
export function linesOfPageWith(page: PdfPageText, prior: Gutter | null): PdfLine[] {
  const items = page.items.filter((i) => i.str);
  const text = usualHeight(items);
  const gutter = gutterOf(items, text) ?? prior;
  if (!gutter) return linesOfItems(page.page, items, text);

  const middle = (gutter.a + gutter.b) / 2;
  const pieces: ({ span: Row } | Band)[] = [];
  let band: Band | null = null;
  for (const row of rowsOf(items, text)) {
    if (crossesGutter(row, gutter, text)) {
      pieces.push({ span: row });
      band = null;
      continue;
    }
    if (!band) pieces.push((band = { left: [], right: [] }));
    for (const item of row.items) (item.x < middle ? band.left : band.right).push(item);
  }
  const made = pieces.map(
    (piece): { span: PdfLine[] } | { left: PdfLine[]; right: PdfLine[] } =>
      "span" in piece
        ? { span: linesOfRow(page.page, piece.span) }
        : { left: linesOfItems(page.page, piece.left, text), right: linesOfItems(page.page, piece.right, text) },
  );

  // The right column's indents are read from the column's own edge: most of
  // its lines start at the column's left edge, so the median start is that
  // edge, and `joinProse` (which reads an indent as x past the section's
  // leftmost line) sees the right column where the left one stands.
  const startL = median(made.flatMap((m) => ("left" in m ? m.left.map((line) => line.x) : [])));
  const startR = median(made.flatMap((m) => ("right" in m ? m.right.map((line) => line.x) : [])));
  const shift = startL && startR ? startR - startL : 0;
  return made.flatMap((m) =>
    "span" in m ? m.span : [...m.left, ...m.right.map((line) => ({ ...line, x: round(line.x - shift) }))],
  );
}

/** Items on one page, gathered into lines by baseline — column by column on a
 *  page set in two, as the page shows them. */
export function linesOfPage(page: PdfPageText): PdfLine[] {
  return linesOfPageWith(page, null);
}

// ── The body's style, and what the paper's numbering and reference list rule out (P12-49) ─────────────

/**
 * The size and face the paper's body is set in, and — when the paper has any — the numbered lines its own
 * numbering and its reference list rule out of its headings (`headingOf` reads them; see `numberedOut`).
 */
export interface BodyStyle {
  size: number;
  font: string;
  /** The keys (`lineKey`) of the numbered lines that are not headings: an entry of a reference list, a
   *  number that goes back. Present only when there is one. */
  notHeadings?: ReadonlySet<string>;
  /** Round 7 (C-7a, ruling 29): the `lineKey`s of the lines that open with a manuscript's line number; a heading among them is read without it. */
  gutter?: ReadonlySet<string>;
}

/** A size is the body's when it holds at least this share of the heaviest size's characters... */
const BODY_SIZE_SHARE = 0.35;
/** ...and is set on at least this many lines: a title of three lines is not the body of a short page. */
const BODY_MIN_LINES = 5;

/**
 * The size and face the paper's body is set in: the **largest size that holds at least 35 % of the heaviest
 * size's characters** (and is set on a body's worth of lines: five), and the face most of that size's
 * characters are set in.
 *
 * P12-49 (O1): the size with the most characters is not the body where the methods, the references and the
 * captions are set small and outweigh it (7.5 pt against a 9.3 pt body, on the owner's third paper): every body
 * line then reads as "bigger" than the body and each short unpunctuated one became a heading — a hundred
 * sections from eleven pages. A paper whose heaviest size is its body is read as before.
 */
export function bodyStyle(lines: PdfLine[]): BodyStyle {
  const bySize = new Map<number, { chars: number; lines: number }>();
  for (const line of lines) {
    const known = bySize.get(line.size) ?? { chars: 0, lines: 0 };
    bySize.set(line.size, { chars: known.chars + line.text.length, lines: known.lines + 1 });
  }
  const heaviest = Math.max(0, ...[...bySize.values()].map((n) => n.chars));
  const holding = [...bySize]
    .filter(([, n]) => n.chars === heaviest || (n.chars >= heaviest * BODY_SIZE_SHARE && n.lines >= BODY_MIN_LINES))
    .map(([s]) => s);
  const size = heaviest > 0 ? Math.max(...holding) : 10;
  // The face follows the size: the one most of the body-size characters are set in.
  const byFont = new Map<string, number>();
  for (const line of lines) if (line.size === size) byFont.set(line.font, (byFont.get(line.font) ?? 0) + line.text.length);
  const font = [...byFont].sort((a, b) => b[1] - a[1])[0]?.[0] ?? "";
  const body = { size, font };
  const out = numberedOut(lines, body);
  for (const key of quotedOut(lines, body)) out.add(key);
  const gutter = new Set([...gutterLinesOf(lines)].map(lineKey));
  return { ...body, ...(out.size > 0 ? { notHeadings: out } : {}), ...(gutter.size > 0 ? { gutter } : {}) };
}

/** A quoted run has at least this many words, and its first `QUOTE_MATCH_WORDS` stand in the page's own prose. */
const QUOTE_MIN_WORDS = 8;
const QUOTE_MATCH_WORDS = 5;

/**
 * Round 5 (C-5b, A4 N4): the rows of a pull quote. A journal's first page can set a sentence of its text again in larger
 * type, beside or between the columns ("This Editorial aims to provide the broad / nanoscience and nanotechnology ..."), and
 * every row of it reads as a heading. A run of rows set larger than the body, in one face and size, tight under one another
 * and not numbered, of eight words or more, whose first five words stand in the body's own prose on the same page is that
 * quote: a heading is not a sentence the page prints a second time. Returns the rows' `lineKey`s.
 */
function quotedOut(lines: PdfLine[], body: { size: number; font: string }): Set<string> {
  const out = new Set<string>();
  const words = (text: string): string[] => text.toLowerCase().split(/[^\p{L}\p{N}]+/u).filter(Boolean);
  const prose = new Map<number, string>();
  const bigger = (line: PdfLine): boolean => line.size >= body.size * HEADING_SIZE_RATIO && !line.block && line.text.length <= HEADING_MAX;
  for (const line of lines) {
    if (line.font !== body.font || Math.abs(line.size - body.size) > BODY_SIZE_SLACK) continue;
    prose.set(line.page, `${prose.get(line.page) ?? ""} ${words(line.text).join(" ")}`);
  }
  let i = 0;
  while (i < lines.length) {
    const first = lines[i];
    if (!bigger(first) || sectionNumberOf(first.text.trim())) {
      i++;
      continue;
    }
    let j = i + 1;
    while (
      j < lines.length &&
      bigger(lines[j]) &&
      lines[j].page === first.page &&
      lines[j].font === first.font &&
      Math.abs(lines[j].size - first.size) <= 0.1 &&
      lines[j - 1].y - lines[j].y > 0 &&
      lines[j - 1].y - lines[j].y <= first.size * 2
    ) {
      j++;
    }
    const run = lines.slice(i, j);
    const runWords = words(run.map((line) => line.text).join(" "));
    const page = ` ${prose.get(first.page) ?? ""} `;
    if (runWords.length >= QUOTE_MIN_WORDS && page.includes(` ${runWords.slice(0, QUOTE_MATCH_WORDS).join(" ")} `)) {
      for (const line of run) out.add(lineKey(line));
    }
    i = j;
  }
  return out;
}

/** A running head is on at least this many pages (P10-33, BACKLOG-84): two pages that open with the same
 *  wording are a templated paragraph, or a repeated one, not a head. */
const FURNITURE_MIN_PAGES = 3;
/** The page's top or bottom band: this many of its rows from either edge. A head and a rule, a folio and a
 *  journal line, or a four-line journal footer. Wording mid-page, or the fifth row down, is the body's. */
const FURNITURE_BAND_ROWS = 4;
/** A running head is on this share of the pages of the paper (P12-97, R-F: the pages that carry text). */
const FURNITURE_SHARE = 0.4;
/** A page carries text when it has this many lines: a page of figure text, a plate or a title page has fewer, and
 *  prints no running head (P12-97, R-F). */
const FURNITURE_TEXT_PAGE_LINES = 15;

/** How many pages a running head is a share of: those that carry text, or, when none does, all of them. */
function pagesWithText(lines: PdfLine[], pageCount: number): number {
  const perPage = new Map<number, number>();
  for (const { page } of lines) perPage.set(page, (perPage.get(page) ?? 0) + 1);
  const carrying = [...perPage.values()].filter((n) => n >= FURNITURE_TEXT_PAGE_LINES).length;
  return carrying > 0 ? Math.min(carrying, pageCount) : pageCount;
}

/** Which band of its page a line stands in — the top one or the bottom one (`FURNITURE_BAND_ROWS` rows from an
 *  edge, rows being the page's distinct baselines to the nearest 3 points, so two columns' lines share one) —
 *  or neither. */
function bandOf(lines: PdfLine[]): (line: PdfLine) => "top" | "bottom" | null {
  const rows = new Map<number, number[]>();
  for (const { page, y } of lines) {
    const row = Math.round(y / 3);
    const known = rows.get(page);
    if (!known) rows.set(page, [row]);
    else if (!known.includes(row)) known.push(row);
  }
  for (const known of rows.values()) known.sort((a, b) => b - a);
  return (line) => {
    const known = rows.get(line.page);
    if (!known) return null;
    const at = known.indexOf(Math.round(line.y / 3));
    if (at >= FURNITURE_BAND_ROWS && at < known.length - FURNITURE_BAND_ROWS) return null;
    return at < known.length / 2 ? "top" : "bottom";
  };
}

/** A running head by its words alone: the digits (a folio, a volume) and the case are not part of it. */
const headKey = (text: string): string => text.replace(/\d+/g, "#").replace(/\s+/g, " ").trim().toLowerCase();

/**
 * A running head by its words, with whatever stands beyond its first and last letter taken off (P12-97, R-F): the
 * page number, a bar, a volume or a date at either end. A journal prints its foot with the folio on the right of an
 * odd page and on the left of an even one, and each side is a head of its own to `headKey`, on half the pages.
 * A line with no letter in it (a bare folio) keeps its key.
 */
const footKey = (text: string): string => {
  const words = headKey(text);
  const core = words.replace(/^[^\p{L}]+/u, "").replace(/[^\p{L}]+$/u, "");
  // 1-B2-05 (G2): an OCR layer spaces a head's letters differently on every page ("E L E C T R O ...", "ELECTRO ..."),
  // so whitespace carries no information in the key. Words are compared without it.
  return (core.length > 0 ? core : words).replace(/\s+/g, "");
};

/** A head stands within this many points of a height it was seen at (P12-49, O4): the pages of a paper do not
 *  set it on one baseline to the hundredth, and a row of two columns' heads has two. */
const HEAD_REACH = 12;
/** A head that is only part of a longer one, or a line made of several heads, has at least this many characters:
 *  a word or two of a head are not it. */
const HEAD_PART_MIN = 8;

/**
 * The running heads `furnitureOf` found: a Set of their keys (the band they stand in, then their words, so `has`
 * and `size` read as they always did), and where each of them stood on the pages it was seen on.
 */
class RunningHeads extends Set<string> {
  /** Each head's words, and the heights (baselines) it was seen at. */
  readonly stands = new Map<string, { words: string; heights: number[] }>();

  /** Whether `words`, a line's words at height `y`, are one of the heads, or one of two heads a row holds in two
   *  columns, or the two of them set as one line. */
  covers(words: string, y: number): boolean {
    const near = (heights: number[]) => heights.some((h) => Math.abs(h - y) <= HEAD_REACH);
    for (const band of ["top", "bottom"]) {
      const own = this.stands.get(`${band}:${words}`);
      if (own && near(own.heights)) return true;
    }
    if (words.length < HEAD_PART_MIN) return false;
    // A row of two columns' heads is one line on a page whose gutter is not found and two on another: each of the
    // two is furniture where the whole row is, and the whole row where each of the two is.
    let rest = words;
    for (const head of this.stands.values()) {
      if (head.words.length < HEAD_PART_MIN || !near(head.heights)) continue;
      if (head.words !== words && wholeWords(head.words, words)) return true;
      rest = rest.split(head.words).join(" ");
    }
    return rest !== words && !/[\p{L}\p{N}]/u.test(rest.replace(/#/g, ""));
  }
}

/** Whether `part` stands in `whole`. The keys carry no spaces since 1-B2-05, so there are no word boundaries to
 *  respect; `covers` asks only for parts of `HEAD_PART_MIN` characters or more, at the height of a head. */
function wholeWords(whole: string, part: string): boolean {
  return whole.includes(part);
}

/** Lines that repeat across pages in the page's top or bottom band, on at least three pages (and 40% of the pages
 *  that carry text): running heads, folios, preprint stamps. They are the page's furniture, not the paper's words.
 *
 *  P12-97 (R-F): a head is known by the words between its first and last letter, so a foot that prints its page
 *  number on the right of an odd page and on the left of an even one is one head, not two on half the pages each;
 *  and the share is of the pages that have 15 lines or more, not of the figure-only and supplement pages that print
 *  no head (all pages, when none has so many).
 *
 *  P12-49 (O4): a head is known by its normalised words and the band it stands in, **whatever its column or its
 *  exact height**. It was keyed by its words and its height rounded to 6 pt, so a head that two pages set a point
 *  apart across a rounding edge, and a row of two heads in two columns that one page splits into two lines and
 *  another welds into one, were never found on enough pages — and the running head read as a heading. */
export function furnitureOf(lines: PdfLine[], pageCount: number, body?: { size: number; font: string }): Set<string> {
  const seen = new Map<string, { words: string; pages: Set<number>; heights: number[] }>();
  const bandIn = bandOf(lines);
  for (const line of lines) {
    const band = line.text.length > 120 ? null : bandIn(line);
    if (band === null) continue;
    const words = footKey(line.text);
    const key = `${band}:${words}`;
    const entry = seen.get(key) ?? { words, pages: new Set<number>(), heights: [] };
    entry.pages.add(line.page);
    entry.heights.push(line.y);
    seen.set(key, entry);
  }
  const repeated = new RunningHeads();
  const threshold = Math.max(FURNITURE_MIN_PAGES, Math.ceil(pagesWithText(lines, pageCount) * FURNITURE_SHARE));
  for (const [key, { words, pages, heights }] of seen) {
    if (pages.size < threshold) continue;
    repeated.add(key);
    repeated.stands.set(key, { words, heights });
  }
  if (body) pairedHeadsOf(lines, bandIn, body, repeated);
  foliedHeadsOf(lines, bandIn, repeated);
  return repeated;
}

/** Round 5 (C-5b, A4 N4): a running head's own page number is this many digits long (a journal's continuous pagination). */
const FOLIO_LEAD = /^(\d{3,4})\s+(?=\S)/;
const FOLIO_TAIL = /\S\s+(\d{3,4})$/;
/** ...and the offset of those numbers from the pages' own is the same on this many pages. */
const FOLIO_PAGES = 3;

/**
 * Round 5 (C-5b, A4 N4): the running heads that carry their page number at one end ("3745 J.C.C. Fan and V.E. Henrich: ...",
 * "Vol. 116, No. 11 ELECTROCRYSTALLIZATION OF ZINC 1513"). Their number counts up with the page (the number less the page
 * is the same on each), which a section's own number or a year does not. A line in the top or bottom band that opens or
 * ends with a number of three or four digits whose offset from its page is shared by `FOLIO_PAGES` pages is a head; its
 * words are furniture on every page, whatever an OCR layer made of a letter or two of them ("J.e.c." for "J.C.C.").
 */
function foliedHeadsOf(lines: PdfLine[], bandIn: (line: PdfLine) => "top" | "bottom" | null, repeated: RunningHeads): void {
  const byOffset = new Map<number, { pages: Set<number>; rows: { line: PdfLine; side: "top" | "bottom" }[] }>();
  for (const line of lines) {
    if (line.block || line.text.length > 120) continue;
    const side = bandIn(line);
    if (side === null) continue;
    const text = line.text.trim();
    const number = text.match(FOLIO_LEAD)?.[1] ?? text.match(FOLIO_TAIL)?.[1];
    if (number === undefined || (text.match(/\p{L}/gu) ?? []).length < 6) continue;
    const offset = Number(number) - line.page;
    const known = byOffset.get(offset) ?? { pages: new Set<number>(), rows: [] };
    known.pages.add(line.page);
    known.rows.push({ line, side });
    byOffset.set(offset, known);
  }
  for (const { pages, rows } of byOffset.values()) {
    if (pages.size < FOLIO_PAGES) continue;
    for (const { line, side } of rows) {
      const words = footKey(line.text);
      const key = `${side}:${words}`;
      repeated.add(key);
      const known = repeated.stands.get(key);
      if (known) known.heights.push(line.y);
      else repeated.stands.set(key, { words, heights: [line.y] });
    }
  }
}

/** A pair of heads shares a run of at least this many words and characters (letters only)... */
const PAIR_RUN_WORDS = 3;
const PAIR_RUN_CHARS = 15;
/** ...and the run is at least this share of the shorter head, and the two stand this close in height. */
const PAIR_RUN_SHARE = 0.5;
const PAIR_HEIGHT = 3;

/** A line's words as lower-case letter runs, digits and punctuation gone. */
const headWords = (text: string): string[] => text.toLowerCase().split(/[^\p{L}]+/u).filter(Boolean);

/** The longest run of consecutive words two lines share, as a word count and a letter count. */
function sharedRun(a: string[], b: string[]): { words: number; chars: number } {
  let best = { words: 0, chars: 0 };
  for (let i = 0; i < a.length; i++) {
    for (let j = 0; j < b.length; j++) {
      let k = 0;
      let chars = 0;
      while (i + k < a.length && j + k < b.length && a[i + k] === b[j + k]) chars += a[i + k++].length;
      if (chars > best.chars) best = { words: k, chars };
    }
  }
  return best;
}

/**
 * 2-B7-03 (G2): a short paper's running heads. A journal that prints its name beside the page number on the left of one
 * page and on the right of the next ("234 Journal of Invented Ceramics Vol. 84" / "January 2001 Journal of Invented
 * Ceramics 235") has two keys, each on half the pages, and a three-page paper never reaches `FURNITURE_MIN_PAGES`.
 * Two lines on different pages in the same band, at the same height (3 pt), in the same face and size, that are not set
 * in the body's own face and size, and share a run of three words and 15 letters that is at least half of the shorter
 * line are the same head. The body-face guard keeps two prose lines that happen to share words out.
 */
function pairedHeadsOf(
  lines: PdfLine[],
  bandIn: (line: PdfLine) => "top" | "bottom" | null,
  body: { size: number; font: string },
  repeated: RunningHeads,
): void {
  const inBody = (line: PdfLine) => line.font === body.font && Math.abs(line.size - body.size) <= BODY_SIZE_SLACK;
  const band = lines
    .filter((line) => line.text.length <= 120 && !line.block && !inBody(line))
    .map((line) => ({ line, side: bandIn(line), words: headWords(line.text) }))
    .filter((entry): entry is { line: PdfLine; side: "top" | "bottom"; words: string[] } => entry.side !== null && entry.words.length >= PAIR_RUN_WORDS);
  for (let i = 0; i < band.length; i++) {
    for (let j = i + 1; j < band.length; j++) {
      const a = band[i];
      const b = band[j];
      if (a.line.page === b.line.page || a.side !== b.side) continue;
      if (a.line.font !== b.line.font || Math.abs(a.line.size - b.line.size) > 0.3 || Math.abs(a.line.y - b.line.y) > PAIR_HEIGHT) continue;
      const run = sharedRun(a.words, b.words);
      const shorter = Math.min(a.words.join("").length, b.words.join("").length);
      if (run.words < PAIR_RUN_WORDS || run.chars < PAIR_RUN_CHARS || run.chars < shorter * PAIR_RUN_SHARE) continue;
      for (const { line, side } of [a, b]) {
        const words = footKey(line.text);
        const key = `${side}:${words}`;
        repeated.add(key);
        const known = repeated.stands.get(key);
        if (known) known.heights.push(line.y);
        else repeated.stands.set(key, { words, heights: [line.y] });
      }
    }
  }
}

/** Whether this line is the page's furniture: a folio, or one of the running heads `furnitureOf` found (or one of
 *  the two heads a row holds in two columns, or the two of them set as one line). */
export function isFurniture(line: PdfLine, furniture: Set<string>): boolean {
  if (FOLIO.test(line.text)) return true;
  // A Set that is not `furnitureOf`'s knows the words only.
  return furniture instanceof RunningHeads ? furniture.covers(footKey(line.text), line.y) : furniture.has(headKey(line.text));
}

/** Small print beyond a page's text is a footer or a stamp up to this many rows (3 pt apart); past it, it is a
 *  section set small (P12-49). */
const MARGIN_PRINT_ROWS = 8;

/**
 * The lines that are margin print: small print above the page's first or
 * below its last full-size line — the publisher's copyright and DOI footer, a
 * download stamp. A journal prints them on its first page only, so no
 * repetition marks them as furniture, and they landed in the middle of the
 * sentence that crosses the page break.
 */
function marginPrintOf(
  lines: PdfLine[],
  body: { size: number; font: string },
  furniture: Set<string> = new Set<string>(),
  scan = false,
): (line: PdfLine) => boolean {
  const footnote = footnoteOf(lines, body);
  const foot = scan ? new Set<PdfLine>() : new Set([...openingFootOf(lines, body, furniture), ...columnTailOf(lines, body, furniture)]);
  const edges = new Map<number, { top: number; bottom: number }>();
  for (const line of lines) {
    if (line.size < body.size * FULL_SIZE_RATIO) continue;
    const edge = edges.get(line.page) ?? { top: -Infinity, bottom: Infinity };
    edges.set(line.page, { top: Math.max(edge.top, line.y), bottom: Math.min(edge.bottom, line.y) });
  }
  const sideOf = (line: PdfLine): "top" | "bottom" | null => {
    const edge = edges.get(line.page);
    if (!edge || line.size >= body.size * MARGIN_PRINT_RATIO) return null;
    return line.y < edge.bottom ? "bottom" : line.y > edge.top ? "top" : null;
  };
  // P12-49 (O1): the body is now the larger size, so a section set small (the methods, the references) can stand
  // below the page's last full-size line. A footer or a stamp is a few rows; many rows of small print are a section.
  const rows = new Map<string, Set<number>>();
  for (const line of lines) {
    const side = sideOf(line);
    if (side === null) continue;
    const key = `${line.page}:${side}`;
    rows.set(key, (rows.get(key) ?? new Set<number>()).add(Math.round(line.y / 3)));
  }
  return (line) => {
    if (footnote.has(line) || foot.has(line)) return true;
    const side = sideOf(line);
    return side !== null && (rows.get(`${line.page}:${side}`)?.size ?? 0) <= MARGIN_PRINT_ROWS;
  };
}

/** The DOI line shares its row with the folio: a short line within this many points of the lowest furniture row. */
const FOOT_ROW_REACH = 2;
const FOOT_ROW_MAX_CHARS = 60;

/**
 * 2-B7-01 (G2): the opening page's foot lines. A journal prints its copyright line ("This journal is (c) ...") and a
 * DOI on page 1 only, at the body's size and in a face of its own, so no repetition marks them as furniture and the
 * face test made a heading of the line, which then cut the sentence that crosses the page break. They are the lines
 * (a) strictly below the lowest furniture row of the opening page and not set in the body's face and size, or (b) on
 * that same row, not furniture themselves, and short (the DOI beside the folio). Opening page only: the same rule on
 * every page took real prose lines. Never on a scan (`buildOutline` passes `scan`): there "not the body's face" is
 * true of every line.
 */
function openingFootOf(lines: PdfLine[], body: { size: number; font: string }, furniture: Set<string>): Set<PdfLine> {
  const foot = new Set<PdfLine>();
  let opening = Infinity;
  for (const line of lines) opening = Math.min(opening, line.page);
  const page = lines.filter((line) => line.page === opening && !line.block);
  let lowest = Infinity;
  for (const line of page) if (isFurniture(line, furniture)) lowest = Math.min(lowest, line.y);
  if (lowest === Infinity) return foot;
  const inBody = (line: PdfLine) => line.font === body.font && Math.abs(line.size - body.size) <= BODY_SIZE_SLACK;
  // The furniture row must stand under the page's text: a head at the top of the page is furniture too, and everything
  // under it is not foot.
  let lastProse = Infinity;
  for (const line of page) if (inBody(line) && line.text.trim().length >= PROSE_LINE_MIN) lastProse = Math.min(lastProse, line.y);
  if (lowest >= lastProse) return foot;
  for (const line of page) {
    if (isFurniture(line, furniture)) continue;
    if (line.y < lowest - FOOT_ROW_REACH && !inBody(line)) foot.add(line);
    else if (Math.abs(line.y - lowest) <= FOOT_ROW_REACH && line.text.trim().length <= FOOT_ROW_MAX_CHARS) foot.add(line);
  }
  return foot;
}

/** A column tail is set apart from the body line above it by more than this many pitches. */
const TAIL_GAP_PITCHES = 2;

/**
 * 2-B7-06 (G2): the opening page's column-tail footnote block — editor, manuscript number, funding, membership,
 * correspondence — printed small at the foot of the first column with no footnote marker. A run of consecutive lines,
 * each under 0.8 of the body's size, that follows a line in the body's face and size from which it is set apart by more
 * than two pitches, and that ends where the column ends (the next line is on another page, jumps up, is furniture, or
 * there is none), at most `MARGIN_PRINT_ROWS` rows and no caption in it. Opening page only: on later pages the same
 * rule took real reference entries. Never on a scan (`marginPrintOf` passes nothing there).
 */
function columnTailOf(lines: PdfLine[], body: { size: number; font: string }, furniture: Set<string>): Set<PdfLine> {
  const tail = new Set<PdfLine>();
  let opening = Infinity;
  for (const line of lines) opening = Math.min(opening, line.page);
  const pitch = linePitch(lines) || body.size * 1.2;
  const small = (line: PdfLine) => line.size < body.size * MARGIN_PRINT_RATIO && !line.block && !isFurniture(line, furniture);
  const inBody = (line: PdfLine) => line.font === body.font && Math.abs(line.size - body.size) <= BODY_SIZE_SLACK;
  for (let i = 1; i < lines.length; i++) {
    const first = lines[i];
    const above = lines[i - 1];
    if (first.page !== opening || above.page !== opening || !small(first) || !inBody(above)) continue;
    if (above.y - first.y <= TAIL_GAP_PITCHES * pitch) continue;
    let j = i;
    while (j + 1 < lines.length && lines[j + 1].page === opening && small(lines[j + 1]) && lines[j + 1].y <= lines[j].y) j++;
    const next = lines[j + 1];
    const endsColumn = next === undefined || next.page !== opening || next.y > lines[j].y || isFurniture(next, furniture);
    const run = lines.slice(i, j + 1);
    const rows = new Set(run.map((line) => Math.round(line.y / 3)));
    if (endsColumn && rows.size <= MARGIN_PRINT_ROWS && !run.some((line) => captionOf(line) !== null)) for (const line of run) tail.add(line);
    i = j;
  }
  return tail;
}

/** A summary is at least this many characters. */
const ABSTRACT_MIN_CHARS = 250;
/** A line of a summary stands within this many pitches of the one above it. */
const ABSTRACT_GAP_PITCHES = 1.8;
/** Words that make a cover block a note, not a summary. */
const COVER_NOTE = /\b(?:received|accepted|revised|available online|e-?mail|corresponding|copyright|doi)\b|[@©]/i;

/**
 * A summary is prose: it opens with a capital (not mid-sentence, like a block that continues an earlier one) and runs
 * over at least two sentences. A block of affiliations is a list of places with commas, one period at its end.
 */
function isSummaryShape(text: string): boolean {
  const opening = text.replace(GLYPH_LEAD, "");
  if (!/^[\p{Lu}\d]/u.test(opening)) return false;
  return (text.match(/\p{Ll}{2}\.\s+\p{Lu}/gu) ?? []).length >= 2;
}

/**
 * 2-B5-05 (G2): an unlabelled abstract. The cover is cut at the first named part, and a paper whose summary is not
 * headed "Abstract" but whose Introduction is ("I. Introduction") lost its summary with the cover: no abstract for the
 * reading page ("could not retrieve an abstract") and none for the short report. When the cut ends at a labelled
 * Introduction, ONE block of the cover is the abstract: consecutive lines in one face and size, one column, at least 250
 * characters, in a face other than the line printed just before it (the author and affiliation lines), holding no date,
 * e-mail or copyright wording. Two such blocks, or none, and the cut stays: a summary invented from the wrong block is
 * worse than none (ruling 3).
 */
function unlabelledAbstractOf(
  lines: PdfLine[],
  named: number,
  body: { size: number; font: string },
  furniture: Set<string>,
  isMarginPrint: (line: PdfLine) => boolean,
): PdfLine[] | null {
  const head = headingOf(lines[named], body);
  if (head === null || canonicalizeHeading(head) !== "introduction") return null;
  const pitch = linePitch(lines) || body.size * 1.2;
  const cover = lines.slice(0, named).filter((line) => !line.block && !isFurniture(line, furniture) && !isMarginPrint(line));
  const runs: PdfLine[][] = [];
  for (const line of cover) {
    const run = runs.at(-1);
    const last = run?.at(-1);
    const joins =
      run !== undefined &&
      last !== undefined &&
      last.page === line.page &&
      last.font === line.font &&
      Math.abs(last.size - line.size) <= 0.3 &&
      last.y - line.y > 0 &&
      last.y - line.y <= pitch * ABSTRACT_GAP_PITCHES &&
      Math.abs(last.x - line.x) <= line.size * 3;
    if (joins) run.push(line);
    else runs.push([line]);
  }
  const chars = (run: PdfLine[]) => run.reduce((n, l) => n + l.text.trim().length + 1, 0);
  const found = runs.filter((run, index) => {
    const before = runs[index - 1]?.at(-1);
    return (
      chars(run) >= ABSTRACT_MIN_CHARS &&
      run[0].size < body.size * HEADING_SIZE_RATIO &&
      (before === undefined || before.font !== run[0].font) &&
      !run.some((line) => COVER_NOTE.test(line.text)) &&
      isSummaryShape(run.map((line) => line.text.trim()).join(" "))
    );
  });
  return found.length === 1 ? found[0] : null;
}

/** The box of an equation reaches this share of the prose line's size below its baseline: under its descenders (a Greek letter
 *  or an italic f goes down a third of its size) ... */
const BOX_DESCENT = 0.5;
/** ... and stops this share of the next prose line's size above its baseline (below its ascenders, capitals and brackets). */
const BOX_ASCENT = 1;
/** A line is prose, for the box, from this share of the body's size up to the next one (a bracket glyph row is far larger). */
const BOX_PROSE_SIZE = 0.8;
const BOX_PROSE_SIZE_MAX = 1.35;
/** With no row or wall past it, the band stops this share of its edge row's size above (below) that row. */
const BAND_OPEN_ABOVE = 1;
const BAND_OPEN_BELOW = 0.5;
/** Two rows of one display stand within this many of the paper's leadings; a wider gap ends it. */
const BAND_GAP = 2.2;
/** A row that follows a line of prose within this many leadings, flush with the column, is that line's own continuation. */
const BAND_CONTINUES = 1.2;
/** A row is flush with the column's left edge when its ink starts within this many of its own sizes of it (a paragraph's indent). */
const BAND_FLUSH = 1.6;
/** When prose leaves no room, the box is the rows' own: this share of a row's size above its baseline and below it. */
const BOX_TIGHT_ABOVE = 0.85;
const BOX_TIGHT_BELOW = 0.3;
/** A row of this many characters (white space not counted), this share of them letters, is prose however its words run together. */
const BAND_ALPHA_MIN = 20;
const BAND_ALPHA_SHARE = 0.75;
/** ... and holds a run of this many letters in a row (a denominator's symbols are broken up by operators and brackets). */
const BAND_RUN_MIN = 7;
/** A band is at most this many body sizes tall; past it the box is not drawn (a picture of the wrong thing is worse than none). */
const BAND_MAX = 16;
/** The top of a row's capitals and brackets stands this share of its size above its baseline... */
const BOX_ROW_ASCENT = 0.75;
/** ...and the box stops this share of the stopping prose line's size under that line's baseline (its descenders stay out of reach of its ink). */
const BOX_STOP_CLEAR = 0.2;
/** A row of notation beside the equation (a numerator that ends where the equation starts) is in its box within this many points. */
const BOX_SIDE_REACH = 10;

/** Function names are set in words and are not prose ("exp exp"). */
const MATH_FUNCTIONS = new Set(["exp", "log", "ln", "sin", "cos", "tan", "tanh", "sinh", "cosh", "max", "min", "lim", "det", "erf", "erfc", "arg", "sup", "inf", "mod", "sgn"]);
const LATIN_WORD = /^\p{Lu}?\p{Ll}{2,}$/u;
const LATIN_ONLY = /^\p{Script=Latin}+$/u;
/** The words a display is led into or carried on by ("and", "where"): a row that opens with one is the sentence's. */
const LEAD_WORDS = new Set(["and", "or", "where", "with", "if", "then", "when", "here", "thus", "hence", "but", "so", "as", "whence", "while"]);
const ORPHAN_LABEL = /^\(\s*(?:\d{1,3}\s*[a-z]?(?:\s*,\s*[a-z])*)\s*\)$|^\(\s*[1-9]\d{0,2}(?:\.\d{1,3}){1,2}\s*[a-z]?\s*\)$/;

/** A math font's own brackets and plus read as the Icelandic letters eth, thorn and capital thorn: "(2π)" arrives as "ð2 πÞ", and
 *  "tð" is t( . A token holding one is notation, never a word of a sentence (round 7, Ungurean 25: three such tokens made the
 *  display's first row "prose", and the band stopped under it). */
const MATH_FONT_LETTER = /[\u00f0\u00de\u00fe]/;

/** The words of a row: three letters or more, Latin, lower case after the first letter, and not a function name ("kT", "hixi" are not words of a sentence only by count). */
function wordsOf(text: string): string[] {
  return text
    .split(/\s+/)
    .map((token) => token.replace(/^[([{"'\u201c\u2018]+|[)\]}.,;:!?"'\u201d\u2019]+$/gu, ""))
    .filter((token) => LATIN_WORD.test(token) && LATIN_ONLY.test(token) && !MATH_FUNCTIONS.has(token.toLowerCase()) && !MATH_FONT_LETTER.test(token) && !BRACKET_PIECES.test(token));
}

/** The ink edges of a row (`x` itself is the row's first run, a blank one included). */
const leftOf = (line: PdfLine): number => line.left ?? line.x;
const rightOf = (line: PdfLine): number => line.right ?? line.x + line.text.length * line.size * 0.5;

interface BandColumn {
  left: number;
  right: number;
}
interface BandContext {
  byPage: ReadonlyMap<number, readonly PdfLine[]>;
  body: { size: number; font: string };
  leading: number;
  /** Furniture, margin print and the cover's overhang: ink the box must stay clear of, never a part of an equation. */
  wall: (line: PdfLine) => boolean;
  /** The rows of big bracket glyphs and their fragments (`notationRowsOf`): part of an equation, whatever their shape. */
  notation: ReadonlySet<PdfLine>;
}
export interface EquationBand {
  page: number;
  box: [number, number, number, number];
  /** The rows inside the box that are neither prose nor another equation: the equation's own numerators, denominators and brackets. */
  rows: PdfLine[];
}

/** The column the rows stand in: the ink edges of the lines of four words or more over the rows' own x-range (the page's furniture not counted). */
function columnOf(page: readonly PdfLine[], rows: readonly PdfLine[], body: { size: number }, wall: (line: PdfLine) => boolean): BandColumn {
  const x0 = Math.min(...rows.map(leftOf));
  const x1 = Math.max(...rows.map(rightOf));
  const wide = page.filter(
    (line) =>
      !line.block && !rows.includes(line) && !wall(line) && wordsOf(line.text).length >= 4 && line.size >= body.size * BOX_PROSE_SIZE && line.size <= body.size * BOX_PROSE_SIZE_MAX &&
      leftOf(line) < x1 + BOX_SIDE_REACH && rightOf(line) > x0 - BOX_SIDE_REACH && !equationOf(line),
  );
  if (wide.length === 0) return { left: x0, right: x1 };
  return { left: Math.min(...wide.map(leftOf)), right: Math.max(...wide.map(rightOf)) };
}

/** Round 8 (C-8d): two prose lines never stand closer than the paper's leading; a row this share of it (or less) from the display's edge is the display's. */
const DISPLAY_ROW_TIGHT = 0.9;
/** Round 8 (C-8d): a stack of this many rows set at that spacing is closed by a gap of more than `DENSE_CLOSE` leadings. */
const DENSE_ROWS = 3;
const DENSE_CLOSE = 1.8;
/** Round 8 (C-8d): the pieces a font's tall brackets are cut into come out of the text layer as the letters j and z ("jj", "zzj"): never a word. */
const BRACKET_PIECES = /^[jz]+$/;

/** Round 8 (C-8d): what notation holds that a sentence does not: an operator, a radical, a sum, a Greek letter, a brace, a bar, or a character the text layer could not read. */
const NOTATION_CHAR = /[=+\u2212\u00d7\u00f7\u221a\u2211\u222b\u2202\u2248\u00b1\u00b5^_{}|\ufffd\u0370-\u03ff]/u;
/** A row that is not plainly a sentence's: under three words, not led into or carried on by a word ("where", "and"), not an introduction
 *  ("as:"), no letter run of twelve or more (a table's label whose words ran together), and either set in a face of its own (not the body's)
 *  or holding notation: "mixing, or" under a display is the sentence's. */
function isDisplayRowShape(line: PdfLine, body: { font: string }): boolean {
  const text = line.text.trim();
  return (
    wordsOf(text).length < 3 &&
    !LEAD_WORDS.has((text.split(/\s+/)[0] ?? "").toLowerCase()) &&
    !/:\s*$/.test(text) &&
    !/\p{L}{12,}/u.test(text) &&
    (line.font !== body.font || NOTATION_CHAR.test(text))
  );
}

/** Whether a row is a line of a sentence (a display equation is not one): three words, or two flush with the column, or one long word of the body's face. */
function isProseShape(line: PdfLine, ctx: BandContext, column: BandColumn): boolean {
  const words = wordsOf(line.text);
  // Three words make a sentence whatever size an OCR layer gave the row: no fraction, bracket or numerator holds three.
  if (words.length >= 3) return true;
  // A long row that is nearly all letters is a line of words a font ran together ("compositionsx,andx2isgivenby"), not notation.
  const compact = line.text.replace(/\s+/g, "");
  // Words run together make long letter runs inside one token; a denominator's symbols ("φiφj−βνDνN(crit)ze|η|") do not, however many letters it holds.
  if (
    compact.length >= BAND_ALPHA_MIN &&
    (compact.match(/\p{L}/gu)?.length ?? 0) >= compact.length * BAND_ALPHA_SHARE &&
    (line.text.match(/\p{L}+/gu) ?? []).some((run) => run.length >= BAND_RUN_MIN) &&
    line.size <= ctx.body.size * BOX_PROSE_SIZE_MAX
  ) {
    return true;
  }
  // A row that ends in a colon introduces the display, and one that opens with "where" or "and" carries the sentence on: the
  // sentence's, flush with the column or not (two columns merged into one row put the column's edge far to the left).
  if (/:\s*$/.test(line.text) && words.some((w) => w.length >= 4)) return true;
  if (LEAD_WORDS.has((line.text.trim().split(/\s+/)[0] ?? "").toLowerCase())) return true;
  if (line.size < ctx.body.size * BOX_PROSE_SIZE || line.size > ctx.body.size * BOX_PROSE_SIZE_MAX) return false;
  const flush = leftOf(line) <= column.left + BAND_FLUSH * line.size;
  if (words.length === 2) return flush;
  return words.length === 1 && words[0].length >= 4 && flush && line.font === ctx.body.font;
}

/**
 * Round 4 (C-E): the band of an equation: every row of its display. The rows above and below the numbered row that are not
 * prose (a fraction's numerator, a big bracket, the first line of a two-line display) belong to it; the band ends at the
 * prose line, or at the page's furniture, on each side. A row is prose when it is a line of a sentence (`isProseShape`) or the
 * line a sentence runs on to ("η" alone, flush with the column, at the leading below prose). Another equation's row ends the
 * band too, and the two share the gap between them, split at its widest gap. A band taller than `BAND_MAX` body sizes has no box.
 * `rows` are the equation's own rows (one for a numbered line, several for a stack, the label alone for an orphan label).
 */
export function displayBandOf(rows: readonly PdfLine[], ctx: BandContext, isEquation: (line: PdfLine) => boolean, verdict?: { figure: boolean }): EquationBand | null {
  const page = rows[0].page;
  const all = ctx.byPage.get(page) ?? [];
  const column = columnOf(all, rows, ctx.body, ctx.wall);
  const top = Math.max(...rows.map((r) => r.y));
  const bottom = Math.min(...rows.map((r) => r.y));
  const size = Math.max(...rows.map((r) => r.size));
  // The band reaches no further right than the rows' own ink: a second equation set beside this one (or a line two columns merged
  // into one row) is not part of it.
  const reach = Math.max(...rows.map(rightOf)) + BOX_SIDE_REACH;
  const meets = (line: PdfLine) => leftOf(line) < reach && rightOf(line) > column.left - BOX_SIDE_REACH;
  const candidates = all.filter((line) => !line.block && !rows.includes(line) && meets(line));
  const proseShaped = new Set(candidates.filter((line) => !isEquation(line) && !ctx.notation.has(line) && !ctx.wall(line) && isProseShape(line, ctx, column)));
  const flushLeft = (line: PdfLine) => leftOf(line) <= column.left + BAND_FLUSH * line.size;
  const continues = (line: PdfLine) =>
    flushLeft(line) && [...proseShaped].some((p) => p.y > line.y && p.y - line.y <= ctx.leading * BAND_CONTINUES);
  const kind = (line: PdfLine): "wall" | "equation" | "prose" | "band" => {
    if (ctx.notation.has(line)) return "band";
    if (ctx.wall(line)) return "wall";
    if (isEquation(line)) return "equation";
    if (proseShaped.has(line) || continues(line)) return "prose";
    return "band";
  };
  const gap = ctx.leading > 0 ? ctx.leading * BAND_GAP : size * 2.5;
  const topRow = rows.find((r) => r.y === top)!;
  const bottomRow = rows.find((r) => r.y === bottom)!;

  const walk = (direction: 1 | -1) => {
    const start = direction === 1 ? top : bottom;
    const ahead = candidates.filter((line) => (direction === 1 ? line.y > start + 0.5 : line.y < start - 0.5)).sort((a, b) => direction * (a.y - b.y));
    const taken: PdfLine[] = [];
    let edge = direction === 1 ? topRow : bottomRow;
    // Round 8 (C-8d): how many rows in a row the walk has taken at the tight spacing of a stack (see `DENSE_CLOSE`).
    let dense = 0;
    // ... and whether it has taken a row that read as prose for the display: a prose line far past it is then no wall of the band (the
    // figure caption under a one-line display), the band ends where its own rows end.
    let reclassed = false;
    for (const line of ahead) {
      let k = kind(line);
      // A lone digit is furniture (a folio) wherever it stands, and is also a fraction's "3": within the display's reach it is the latter.
      if (k === "wall" && FOLIO.test(line.text.trim()) && Math.abs(line.y - edge.y) <= gap) k = "band";
      // Round 8 (C-8d, ruling 37): a row of fewer than three words that stands tighter to the display than two lines of prose ever stand
      // (0.9 of the paper's leading) is a row of the display whatever its letters say ("k = A expjj zz", "σ = jj + zz": the font's
      // bracket pieces read as words of two letters; "PeakHeighti − PeakHeightk": a numerator named in words). The band goes on past it.
      if (k === "prose" && ctx.leading > 0 && Math.abs(line.y - edge.y) <= ctx.leading * DISPLAY_ROW_TIGHT && isDisplayRowShape(line, ctx.body)) {
        k = "band";
        reclassed = true;
      }
      if (reclassed && (k === "prose" || k === "wall") && Math.abs(line.y - edge.y) > gap) return { taken, edge, stop: null, neighbour: false };
      // A stack of three rows or more set tight ends where the rows stop being tight: a loose row two lines further up is another thing
      // (a table, the next display that no symbol vouches for), and the band must not go on through it to the prose past it.
      if (k === "band" && dense >= DENSE_ROWS && ctx.leading > 0 && Math.abs(line.y - edge.y) > ctx.leading * DENSE_CLOSE) return { taken, edge, stop: null, neighbour: false };
      // Past such a row, a row that stands wholly to the left of the row before it (two sizes clear of it) is the other column's: the
      // band's end (the band went on only because the sentence-shaped rows no longer stop it).
      if (reclassed && k === "band" && rightOf(line) < leftOf(edge) - 2 * line.size && !ORPHAN_LABEL.test(edge.text.trim())) return { taken, edge, stop: null, neighbour: false };
      if (k === "wall" || k === "prose") return { taken, edge, stop: line, neighbour: false };
      if (k === "equation") return { taken, edge, stop: line, neighbour: true };
      if (Math.abs(line.y - edge.y) > gap) return { taken, edge, stop: null, neighbour: false };
      dense = ctx.leading > 0 && Math.abs(line.y - edge.y) <= ctx.leading * DISPLAY_ROW_TIGHT ? dense + 1 : 0;
      taken.push(line);
      edge = line;
    }
    return { taken, edge, stop: null, neighbour: false };
  };
  const up = walk(1);
  const down = walk(-1);

  // Two equations stacked with no prose between them share the gap: the split is the middle of the widest gap in the chain.
  const split = (chain: readonly PdfLine[], neighbour: PdfLine, from: PdfLine): { y: number; keep: PdfLine[] } => {
    const ys = [from, ...chain, neighbour].map((l) => l.y);
    let at = 0;
    for (let i = 1; i < ys.length - 1; i++) if (Math.abs(ys[i] - ys[i + 1]) > Math.abs(ys[at] - ys[at + 1])) at = i;
    const y = (ys[at] + ys[at + 1]) / 2;
    return { y, keep: chain.filter((l) => (l.y - from.y) * (l.y - y) < 0) };
  };
  let y1: number;
  const bandRows: PdfLine[] = [];
  if (up.stop && up.neighbour) {
    const s = split(up.taken, up.stop, topRow);
    y1 = s.y;
    bandRows.push(...s.keep);
  } else {
    y1 = up.stop ? up.stop.y - up.stop.size * BOX_DESCENT : up.edge.y + up.edge.size * BAND_OPEN_ABOVE;
    bandRows.push(...up.taken);
  }
  let y0: number;
  if (down.stop && down.neighbour) {
    const s = split(down.taken, down.stop, bottomRow);
    y0 = s.y;
    bandRows.push(...s.keep);
  } else {
    y0 = down.stop ? down.stop.y + down.stop.size * BOX_ASCENT : down.edge.y - down.edge.size * BAND_OPEN_BELOW;
    bandRows.push(...down.taken);
  }
  const kept = [...rows, ...bandRows];
  // Round 8 (C-8d, ruling 37): a stack with no number of its own whose band holds the opening of a figure's or a table's caption
  // ("FIGURE 5 0": the caption, with a tick the OCR layer of a scanned plot read into its row) or a plot's axis (a row of four plain numbers or
  // more that only rise or only fall: "5 6 7 8 9 10 11 12 13") is a figure's labels, however tight its rows stand: no box, never a
  // picture of a plot; so is a band of three table rows or more (set tight). (A row of subscripts and exponents - "2 9 4 8", "2 2" - neither rises nor falls: it is the equation's own.)
  const unnumbered = !rows.some((row) => equationOf(row) !== null || ORPHAN_LABEL.test(row.text.trim()));
  // Round 9 (C-9c, ruling 40): ... and so is a row of tick numbers with the axis's title in capitals beside it, on the row under it or over it,
  // however the OCR layer spelt the ticks ("5 \u2022 \u00b9\u2070 \u00b9\u00b2" under "PHOSPHORUS CONTENT, WT. PERCENT"). `verdict.figure` tells the caller the rows are a figure's labels.
  const figure = unnumbered && (kept.some((row) => CAPTION_OPENING.test(row.text.trim()) || isAxisRow(row)) || hasAxisAndTitle([...kept, ...(up.stop ? [up.stop] : []), ...(down.stop ? [down.stop] : [])]));
  if (figure) {
    if (verdict) verdict.figure = true;
    return null;
  }
  if (unnumbered && kept.filter(isTableRow).length >= TABLE_ROWS) return null;
  // Prose lines closer to the rows than the room a display needs (the first and last prose line leave no gap): the box is the rows' own.
  if (y1 <= y0 || y1 < top || y0 > bottom) {
    y1 = Math.max(...kept.map((l) => l.y + l.size * BOX_TIGHT_ABOVE));
    y0 = Math.min(...kept.map((l) => l.y - l.size * BOX_TIGHT_BELOW));
  }
  // A prose line above that stands closer than the room the equation's own rows need (a short line like "and" set in the gap beside
  // a display, 9 pt above its baseline): the box still reaches the top of those rows' capitals, and no higher than that line's own
  // baseline, so it never cuts the display and never takes in the sentence (round 7: the "(3.9)" row under "and").
  if (up.stop && !up.neighbour) {
    const rowsInk = Math.max(...rows.map((l) => l.y + l.size * BOX_ROW_ASCENT));
    if (y1 < rowsInk) y1 = Math.min(rowsInk, up.stop.y - up.stop.size * BOX_STOP_CLEAR);
  }
  if (y1 - y0 > ctx.body.size * BAND_MAX) return null;
  let x0 = Math.min(...kept.map(leftOf));
  const x1 = Math.max(...kept.map(rightOf));
  // The column's left edge as the prose lines that close the band set it (the column's own measure holds only lines of four words, which a text layer with no spaces never gives).
  const stopsLeft = Math.min(...[up.stop, down.stop].flatMap((stop) => (stop && meets(stop) ? [leftOf(stop)] : [])), column.left);
  // Round 9 (C-9c, ruling 40): a display whose main row the text layer does not hold (a scan's page with the printed "E = RT" as a picture: only the
  // fraction's "4F", the exponent and the label "[3]" are text) has no ink at the left of its own rows to say where it starts: its box goes
  // out to the left edge of the prose that closes it, as far as 0.6 of the column's width at most, so the picture is whole.
  if (unnumbered && kept.some((row) => BRACKET_LABEL.test(row.text.trim())) && !kept.some((row) => row.text.includes("=")) && stopsLeft < x0 && x0 - stopsLeft <= BAND_LABEL_REACH * (x1 - stopsLeft)) x0 = stopsLeft;
  const r = (n: number) => Math.round(n * 10) / 10;
  return { page, box: [r(x0 - 3), r(y0), r(x1 + 3), r(y1)], rows: bandRows };
}

/** Round 8 (C-8d): this many rows of a table's numbers (`isTableRow`) are a table's, not an equation's. */
const TABLE_ROWS = 3;
/** Round 8 (C-8d): a row of a table of measured values: three numbers or more, two of them with a decimal point ("2 (3, 1, 1) 2.527 2.522 42.04"). A matrix of whole numbers is not one. */
function isTableRow(line: PdfLine): boolean {
  return !line.block && isNumberRow(line) && (line.text.match(/(?:^|[\s(])-?\d+\.\d+/g) ?? []).length >= 2;
}
/** Round 8 (C-8d): the first words of a figure's, a table's or a scheme's caption: "FIGURE 5", "Fig. 2.", "Table 3". */
const CAPTION_OPENING = /^(?:fig(?:ure)?s?|tables?|scheme)\.?\s*\d+\b/i;
const AXIS_TICKS = 4;
/** Round 8 (C-8d): a plot's axis as a row of text: this many plain numbers or more, each above the one before it (or each below it). */
function isAxisRow(line: PdfLine): boolean {
  const tokens = line.text.trim().split(/\s+/);
  if (line.block || tokens.length < AXIS_TICKS || !tokens.every((token) => /^-?\d+(?:\.\d+)?$/.test(token))) return false;
  const values = tokens.map(Number);
  return values.every((v, i) => i === 0 || v > values[i - 1]) || values.every((v, i) => i === 0 || v < values[i - 1]);
}

const SUPERSCRIPT_DIGITS = "\u2070\u00b9\u00b2\u00b3\u2074\u2075\u2076\u2077\u2078\u2079";
/** Round 9 (C-9c): a row of a plot's tick labels as an OCR layer reads them: three numbers or more, each above the one before it (or each below), a raised number ("\u00b9\u2070") read as its digits, and nothing else but a lone mark ("\u2022", "\u00b7", a quote) between them. */
function isOcrTickRow(line: PdfLine): boolean {
  if (line.block) return false;
  const tokens = line.text.trim().replace(/[\u2070\u00b9\u00b2\u00b3\u2074-\u2079]/g, (c) => String(SUPERSCRIPT_DIGITS.indexOf(c))).split(/\s+/);
  const numbers = tokens.filter((token) => /^-?\d+(?:\.\d+)?$/.test(token)).map(Number);
  if (numbers.length < 3 || !tokens.every((token) => /^-?\d+(?:\.\d+)?$/.test(token) || /^[\u2022\u00b7.,'"~-]$/.test(token))) return false;
  return numbers.every((v, i) => i === 0 || v > numbers[i - 1]) || numbers.every((v, i) => i === 0 || v < numbers[i - 1]);
}
/** Round 9 (C-9c): an axis's title: capitals only, two words or more, eight letters or more ("PHOSPHORUS CONTENT, WT. PERCENT"). */
function isAxisTitle(line: PdfLine): boolean {
  const text = line.text.trim();
  return !line.block && !/\p{Ll}/u.test(text) && (text.match(/\p{Lu}/gu)?.length ?? 0) >= 8 && text.split(/\s+/).filter((word) => /\p{Lu}{2,}/u.test(word)).length >= 2;
}
const hasAxisAndTitle = (rows: readonly PdfLine[]): boolean => rows.some(isOcrTickRow) && rows.some(isAxisTitle);

/** A control character (U+0000-001F) with a neighbour that is not a letter or a digit: the glyph a font could not map. */
const LOOSE_CONTROL = /(?:^|[^\p{L}\p{N}])[\u0000-\u001f]|[\u0000-\u001f](?:$|[^\p{L}\p{N}])/u;
/** A fragment row of a stack ("kT", "RT RT"): at most this many characters, and no word of four letters. */
const FRAGMENT_MAX = 10;
const WORD_OF_FOUR = /\p{L}{4}/u;
/** A fragment row belongs to the equation when it stands within this many of its own heights of a notation row. */
const NOTATION_BAND = 2;
/** A bracket or radical glyph is set at least this much larger than the body (24 pt against 10 in the one paper that shows it). */
const NOTATION_SIZE_RATIO = 1.5;

/**
 * 1-B3-04 (G2): the rows an equation is made of that are not prose and not a heading: the big bracket and radical glyphs
 * a font could not map (set at two or three times the body, so `headingOf` took "DG(crit)" in a bracket for a heading
 * and a Contents entry), and the small fragment rows of the same stack ("kT", "RT RT") around them. A notation row holds
 * a control character with a neighbour that is not a letter or a digit ("\u001d DG(crit)\u001e"); a control character
 * between two letters or digits is a ligature or a lost symbol inside a word ("KyMnO2\u0001zH2O") and stays a heading.
 * The fragments are rows of at most ten characters with no word of four letters, smaller than the body, on the same
 * page within `NOTATION_BAND` heights of a notation row. They leave prose and headings; the equation, if it is numbered,
 * is still found by `equationOf` from its own line.
 */
function notationRowsOf(lines: readonly PdfLine[], body: { size: number }): Set<PdfLine> {
  const notation = lines.filter((line) => !line.block && line.size >= body.size * NOTATION_SIZE_RATIO && LOOSE_CONTROL.test(line.text) && !equationOf(line));
  const out = new Set<PdfLine>(notation);
  for (const line of lines) {
    if (out.has(line) || line.block || line.size >= body.size || line.text.trim().length > FRAGMENT_MAX || WORD_OF_FOUR.test(line.text)) continue;
    if (notation.some((n) => n.page === line.page && Math.abs(n.y - line.y) <= Math.max(n.size, line.size) * NOTATION_BAND)) out.add(line);
  }
  return out;
}

/** The cover's overhang stands more than this many pitches above the top of the column the first named part is in. */
const OVERHANG_PITCHES = 1.5;
/** A column break: the next line stands higher than the one before it by more than this many pitches. */
const COLUMN_JUMP_PITCHES = 3;

/**
 * 2-B7-04 (G2): on a two-column opening page the cover (title, authors, summary) is read above the first named part in
 * READING order, but the last author and his affiliation can stand at the head of the right column, which is read
 * after the whole left column, so the cover cut does not reach them: the name became a heading and the affiliation sat
 * inside the Introduction. The lines at the head of the next column that stand more than 1.5 pitches above the top of the
 * first column (the first named part's own column) are that overhang — but only when the first of them is a heading
 * candidate (a name set larger than the body); without that guard the rule took body prose of the right column in
 * 20+ of 117 papers. Opening page only; never a scan.
 */
function coverOverhangOf(
  lines: PdfLine[],
  named: number,
  body: { size: number; font: string },
  furniture: Set<string>,
): Set<PdfLine> {
  const none = new Set<PdfLine>();
  const page = lines[named].page;
  const pitch = linePitch(lines) || body.size * 1.2;
  // The first column's top: the highest line between the named part and the column break.
  let top = lines[named].y;
  let jump = -1;
  for (let i = named + 1; i < lines.length && lines[i].page === page; i++) {
    if (lines[i].y > lines[i - 1].y + COLUMN_JUMP_PITCHES * pitch) {
      jump = i;
      break;
    }
    if (!isFurniture(lines[i], furniture)) top = Math.max(top, lines[i].y);
  }
  if (jump < 0 || lines[jump].y <= top + OVERHANG_PITCHES * pitch) return none;
  if (headingOf(lines[jump], bodyStyleOf(body)) === null) return none;
  const run = new Set<PdfLine>();
  for (let i = jump; i < lines.length && lines[i].page === page && lines[i].y > top + OVERHANG_PITCHES * pitch; i++) run.add(lines[i]);
  return run;
}

/** `headingOf` reads a body's size and face only. */
const bodyStyleOf = (body: { size: number; font: string }): BodyStyle => body;

/** C P12-74 (M6): a footnote opens with its marker: a digit or one of the footnote symbols, directly before a letter
 *  ("1 Department of ...", "∗ Corresponding author"). Without the marker a 9 pt note under the text is the paper's. */
const FOOTNOTE_MARKER = /^[\d∗*†‡§¶]\s?\p{L}/u;
/** The last line of the body's prose is at least this long: a folio or a one-word label at the foot is not prose. */
const PROSE_LINE_MIN = 30;
/** A line is in the body's size when it is within this many points of it: the running foot of a page, set a third of
 *  a point smaller, is a size of its own. */
const BODY_SIZE_SLACK = 0.3;
/** Small print is set under this share of the body's size. */
const SMALL_PRINT_RATIO = 0.95;

/**
 * C P12-74 (M6, B P12-73): the lines of the opening page's footnote — the authors' affiliations, printed on page 1 only
 * (so no repetition makes them furniture), at 0.86 of the body (so `MARGIN_PRINT_RATIO` leaves them), under the text.
 * They are **small print under the last line in the body's face and size** (the page's edge for this rule, not the last
 * full-size line: a running foot at 0.96 of the body is the edge of the other rule), set apart from that line by more
 * than a pitch, opening with a footnote marker, at most `MARGIN_PRINT_ROWS` rows, and holding no caption. None of
 * them is the paper's text. Only the opening page has a footnote of this kind; small print under the text of any other
 * page is a table or a section set small.
 */
function footnoteOf(lines: PdfLine[], body: { size: number; font: string }): Set<PdfLine> {
  const none = new Set<PdfLine>();
  let opening = Infinity;
  for (const line of lines) opening = Math.min(opening, line.page);
  // The last line of prose in the body's face and size: the edge the footnote stands under.
  let edge = Infinity;
  for (const line of lines) {
    if (line.page !== opening || line.block || line.font !== body.font || Math.abs(line.size - body.size) >= BODY_SIZE_SLACK) continue;
    if (line.text.trim().length >= PROSE_LINE_MIN) edge = Math.min(edge, line.y);
  }
  if (edge === Infinity) return none;
  const below = lines
    .filter((line) => line.page === opening && !line.block && line.y < edge && line.size < body.size * SMALL_PRINT_RATIO)
    .sort((a, b) => b.y - a.y || a.x - b.x);
  if (below.length === 0) return none;
  const pitch = linePitch(lines) || body.size * 1.2;
  if (edge - below[0].y <= pitch || !FOOTNOTE_MARKER.test(below[0].text.trim())) return none;
  if (below.some((line) => captionOf(line) !== null)) return none;
  if (new Set(below.map((line) => Math.round(line.y / 3))).size > MARGIN_PRINT_ROWS) return none;
  return new Set(below);
}

/**
 * Whether `line`, which is itself a heading (`text`), is the second line of
 * the heading `previous` began: on the same page, in the same face and size,
 * one leading below it, and not a numbered heading of its own. "2.1. Slow
 * Annealing Schedules for Quillwort Cathode" and "Films" below it are one
 * heading.
 */
function wrapsHeading(previous: PdfLine | null, line: PdfLine, text: string): boolean {
  if (!previous || previous.page !== line.page || previous.font !== line.font) return false;
  if (Math.abs(previous.size - line.size) > HEADING_WRAP_SIZE) return false;
  const drop = previous.y - line.y;
  return drop > 0 && drop <= line.size * HEADING_WRAP_LEADING && !NUMBERED_HEADING.test(text);
}

/** The ordinal of "Extended Data Fig. N" is this and N (R14a): above any "Fig. N" the figure route can draw. */
const EXTENDED_ORDINAL_BASE = 1000;

export function captionOf(line: PdfLine): OutlineCaption | null {
  const m = line.text.match(CAPTION_SEPARATED);
  if (!m) return null;
  const extended = m[1] !== undefined;
  // "Extended Data Table 1" is not read: only figures have a second numbering here.
  if (extended && !/^fig/i.test(m[2])) return null;
  // An Extended Data figure's number is its own: its ordinal is in a range of its own (1000 + N; a figure's number
  // has at most three digits), so nothing that finds a caption by its ordinal (the binder's model answer) can take
  // "Extended Data Fig. 3" for "Fig. 3".
  const ordinal = /^\d+$/.test(m[3]) ? (extended ? EXTENDED_ORDINAL_BASE : 0) + Number(m[3]) : undefined;
  return {
    ordinal,
    label: `${extended ? "Extended Data " : ""}${m[2]} ${m[3]}`.replace(/\s+/g, " ").trim(),
    caption: m[4].trim(),
    page: line.page,
  };
}

/** What a citation mark leaves at the end of a sentence's last line: a run of superscript digits ("shown.¹²,¹³") or
 *  a bracketed number list ("shown. [12, 13]"). Taken off before asking whether the line ends a sentence. */
const CITATION_TAIL = new RegExp(
  String.raw`(?:\s|[\u00B2\u00B3\u00B9\u2070-\u209F]+[,\u2013-]?|\[[\d,\s\u2013-]+\])+$`,
  "u",
);

/** Whether a line's last words close a sentence: `.` `!` `?` or `:`, a closing bracket or quote after it allowed, and
 *  a citation mark after that. */
function endsSentence(text: string): boolean {
  return /[.!?:][)\]"'\u201D\u2019\u00BB]*$/.test(text.trim().replace(CITATION_TAIL, ""));
}

/** How far a caption's own lines are looked for above a line (R6b), in lines; a caption is not longer than this. */
const CAPTION_LOOKBACK = 80;
/** A line starts in the column of the line above it when the two left edges are within this many body sizes
 *  (a paragraph's indent is one or two). */
const SAME_COLUMN_EMS = 2.5;

/**
 * P12-56 (R6b): whether the line `read[index]`, which opens with a figure's label, is the next words of a sentence the
 * line above it did not finish. That is when the line above is, in the same column and directly above (within a line
 * pitch and a half), on the same page, set in the body's size and face, and does not end a sentence (`endsSentence`):
 * "...as shown in" over "Fig. 4. Then the signal rises ...". A caption is never that: it follows a sentence's end,
 * a gap, a figure, another column or a face of its own. The line above is not body text when it is itself part of a
 * caption (the next caption of a list follows a caption's last line, which may end without a stop).
 */
function opensMidSentence(
  read: PdfLine[],
  index: number,
  pitch: number,
  body: { size: number; font: string },
  furniture: Set<string>,
  leftOut?: (index: number) => boolean,
): boolean {
  return followsOpenProse(read, index, pitch, body, furniture, leftOut) && !inCaption(read, index - 1, pitch, body, furniture, leftOut);
}

/** A line shorter than this share of the line above it (same face and size, directly under it, in its column) is a
 *  paragraph's last line: a line that wraps runs to the column's edge (P12-70). */
const SHORT_LAST_LINE = 0.5;

/**
 * P12-70: whether `read[index]` ends its paragraph by its length: it is under `SHORT_LAST_LINE` of the length of the line
 * above it, which is set in the same face and size, directly above and in the same column. The sentence it ends needs
 * no full stop for that (C P12-51's required negative: "of the new set", then a caption).
 */
function endsParagraph(
  read: PdfLine[],
  index: number,
  pitch: number,
  body: { size: number; font: string },
  leftOut?: (index: number) => boolean,
): boolean {
  const last = read[index];
  const before = index > 0 ? read[index - 1] : undefined;
  if (!before || before.page !== last.page || before.block || leftOut?.(index - 1)) return false;
  const gap = before.y - last.y;
  if (gap <= 0 || gap > (pitch > 0 ? pitch : body.size * 1.2) * 1.5) return false;
  if (Math.abs(before.x - last.x) > body.size * SAME_COLUMN_EMS) return false;
  if (before.font !== last.font || Math.abs(before.size - last.size) > HEADING_WRAP_SIZE) return false;
  return last.text.trim().length < before.text.trim().length * SHORT_LAST_LINE;
}

/**
 * `leftOut` (P12-70): the lines the reading leaves out of the prose (margin print, the dated box, the text of a
 * figure's panels). A line left out is not open prose: it is not the first half of a sentence a label line goes on
 * with, whatever its size and face. (C P12-51's figure text is set in the body's own size and face when it is a few
 * words of a plot's axis, and stands directly above the caption.)
 */
function followsOpenProse(
  read: PdfLine[],
  index: number,
  pitch: number,
  body: { size: number; font: string },
  furniture: Set<string>,
  leftOut?: (index: number) => boolean,
): boolean {
  const line = read[index];
  const above = index > 0 ? read[index - 1] : undefined;
  if (!above || above.page !== line.page || above.block || isFurniture(above, furniture) || leftOut?.(index - 1)) return false;
  const gap = above.y - line.y;
  if (gap <= 0 || gap > (pitch > 0 ? pitch : body.size * 1.2) * 1.5) return false;
  if (Math.abs(above.x - line.x) > body.size * SAME_COLUMN_EMS) return false;
  if (above.font !== body.font || Math.abs(above.size - body.size) > HEADING_WRAP_SIZE) return false;
  return above.text.trim().length > 0 && !endsSentence(above.text) && !endsParagraph(read, index - 1, pitch, body, leftOut);
}

/** Whether `read[last]` is a line of a caption, by the chain `buildOutline` reads one by: back from it to the line that
 *  opens a caption, which must run on to it (`captionEnd`; P12-82: a caption is read forward from its opener, since
 *  what it has shown so far decides whether it goes on). A line that opens like a caption but follows open prose is a
 *  caption exactly when the line above it is in one (a list of captions that end without a stop: each follows the last
 *  line of the one before). */
function inCaption(
  read: PdfLine[],
  last: number,
  pitch: number,
  body: { size: number; font: string },
  furniture: Set<string>,
  leftOut?: (index: number) => boolean,
): boolean {
  // The last line of the stretch of caption being traced back to its opener.
  let reach = last;
  for (let j = last, steps = 0; j >= 0 && steps < CAPTION_LOOKBACK; j--, steps++) {
    if (!captionOf(read[j])) continue;
    if (captionEnd(read, j, pitch, body, furniture, reach) < reach) return false;
    if (!followsOpenProse(read, j, pitch, body, furniture, leftOut)) return true;
    reach = j - 1;
  }
  return false;
}

/**
 * P12-56 (R6b): `captionOf(read[index])`, unless the line is the middle of a sentence (`opensMidSentence`): a body line
 * that begins with a figure citation after a line that ends mid-clause is prose, not a caption.
 */
export function captionAt(
  read: PdfLine[],
  index: number,
  pitch: number,
  body: { size: number; font: string },
  furniture: Set<string>,
  leftOut?: (index: number) => boolean,
): OutlineCaption | null {
  const caption = captionOf(read[index]);
  return caption && !opensMidSentence(read, index, pitch, body, furniture, leftOut) ? caption : null;
}

/**
 * The section number a line opens with ("3.2.1", "10."), or null. A real one is
 * one to three digits to a group and has no zero before its decimal point:
 * "0.661) (Figure 4F…" is a measurement torn from a sentence and "2026 was the
 * year" is a year, whatever capital letter follows them.
 */
function sectionNumberOf(text: string): RegExpMatchArray | null {
  const numbered = text.match(NUMBERED_HEADING);
  return numbered && !/^(?:0\.\d|\d{4,})/.test(numbered[1]) ? numbered : null;
}

// ── What is not a heading: an address, an entry of a reference list, a drop cap, a run-in lead-in (P12-49) ──
//
// O3: a line that starts with a number and a capital was a numbered heading whatever it was set in — a street
// address in an affiliation block, an entry of the reference list. O7: with the body size right, a drop cap (a
// large letter, welded to the first line it stands beside) and a bold lead-in ("Battery cycling." then the
// paragraph's first words on the same line) read as headings holding a whole line of prose.

/** A capitalised word of a name or an address: "Quarry", "O'Neil", "St.". */
const CAP_WORD = String.raw`\p{Lu}[\p{L}'’.-]*`;
/** A word of a name or an address: a capitalised one, or a small connecting word. */
const NAME_WORD = `(?:${CAP_WORD}|of|and|for|the|de|la|du|van|von|der|&)`;
/** A street number ("12", never "12." or "1.2": a section number carries its point) and capitalised words up to
 *  a comma: "12 Quarry Lane, Fenwick Hall, Elmstead". */
const STREET_COMMA = new RegExp(`^\\d{1,5}\\s+${CAP_WORD}(?:\\s+${NAME_WORD})*,`, "u");
/** ...or at least two capitalised words ahead of a postal code: "5 Hamilton Court Springfield IL 62704". */
const STREET_WORDS = new RegExp(`^\\d{1,5}\\s+${CAP_WORD}(?:\\s+${NAME_WORD})+\\s`, "u");
const POSTAL_CODE = /\b(?:\d{5}(?:-\d{4})?|[A-Z]{1,2}\d[A-Z\d]?\s?\d[A-Z]{2}|\d{4}\s?[A-Z]{2})\b/;

/** Whether this line, which opens with a plain number and a capital, is a street address (an affiliation's)
 *  and not a section's number: the number, capitalised words, and a comma or a postal code. */
function isStreetAddress(text: string): boolean {
  return STREET_COMMA.test(text) || (STREET_WORDS.test(text) && POSTAL_CODE.test(text));
}

const SURNAME = String.raw`\p{Lu}[\p{L}'’-]+`;
/** The first words of a reference-list entry: its number, then the authors as a bibliography writes them —
 *  "17 Smith, J. A.; Doe", "3. J. A. Smith, B. Doe", "12 Zhang Q, Li W". */
const ENTRY_AUTHORS = new RegExp(
  `^\\d{1,3}\\.?\\s+(?:${SURNAME},\\s+(?:\\p{Lu}\\.\\s?){1,3}|(?:\\p{Lu}\\.\\s?){1,3}${SURNAME}(?:,|\\s+and\\s|\\s+&\\s|\\s+et\\s+al)|${SURNAME}\\s+\\p{Lu}{1,3},\\s)`,
  "u",
);

/** A drop cap is set at least this many times the body's size (it stands beside two lines or more). */
const DROP_CAP_RATIO = 1.8;

/** A drop cap is one or two characters (P12-70, ruling §1h.443: O7's "one or two large letters"). */
const DROP_CAP_CHARS = 2;
/** The words beside a drop cap are body-sized: within this share of the body's size above it. */
const DROP_CAP_REST_RATIO = 1.25;
/** A run is "at the row's size" from this share of the row's largest height. */
const SAME_SIZE_SHARE = 0.9;

/** A drop cap and the word it starts stand within this share of the cap's size of one another. */
const CAP_WORD_GAP_EM = 0.25;
/** What follows a drop cap in its word: more letters in lower case, or the rest of a word set in capitals ("T" + "HE"). */
const CAP_CONTINUES = /^(?:\p{Ll}|\p{Lu}{2,}(?![\p{L}]))/u;

/**
 * P12-70: a row that holds a drop cap: its largest runs hold one or two characters (`letters`) and every other run is
 * set under 1 / `DROP_CAP_RATIO` of them. `size` is the cap's, `rest` the largest of the other runs' (the words
 * beside the cap), `textX` where they start and `next` the index of the run that follows a cap that opens the row
 * (-1 when it does not). A row set in one size has none, and neither has a row whose large part is a word or more (a
 * title or a heading set large). Where the cap stands in the row, whether its baseline is the words' to the hundredth,
 * and whether the page marks the words raised for it, do not matter: the cap is a mark of one or two characters.
 */
function capRowOf(runs: PdfTextItem[]): { size: number; rest: number; letters: string; textX: number; next: number } | undefined {
  const seen = runs.map((run, index) => ({ run, index })).filter(({ run }) => run.str.trim());
  const top = Math.max(0, ...seen.map(({ run }) => run.height));
  const isLarge = ({ run }: { run: PdfTextItem }) => run.height >= top * SAME_SIZE_SHARE;
  const large = seen.filter(isLarge);
  const rest = seen.filter((entry) => !isLarge(entry));
  if (large.length === 0 || rest.length === 0) return undefined;
  const letters = large.map(({ run }) => run.str.replace(/\s/g, "")).join("");
  const restSize = Math.max(...rest.map(({ run }) => run.height));
  if (letters.length > DROP_CAP_CHARS || restSize * DROP_CAP_RATIO > top) return undefined;
  const opens = seen[0] === large[0] && large.every((entry, k) => seen[k] === entry);
  return { size: top, rest: round(restSize), letters, textX: Math.min(...rest.map(({ run }) => run.x)), next: opens ? rest[0].index : -1 };
}

/**
 * Whether this line is a drop cap: the large first letter (or two) of a paragraph, alone on its row or with the
 * first words of the paragraph that the row carries beside it (so the longest run, and the face, are the
 * body's). It is no heading; it belongs to the word it starts.
 *
 * P12-70 (ruling §1h.443): the large part of the row is at most two characters (`PdfLine.cap`, set from the row's
 * runs) and the rest of the row is body-sized. A title or a heading set large in the body's face is one run of
 * several words, and is not a drop cap.
 */
export function isDropCap(line: PdfLine, body: { size: number; font: string }): boolean {
  if (line.size < body.size * DROP_CAP_RATIO) return false;
  const text = line.text.trim();
  if (/^\p{L}{1,2}$/u.test(text)) return true;
  return (
    line.cap !== undefined &&
    line.cap.rest <= body.size * DROP_CAP_REST_RATIO &&
    line.font === body.font &&
    /^\p{Lu}/u.test(text)
  );
}

/** P12-70 (ruling §1h.448): English has two one-letter words, "A" and "I". Any other one-letter cap starts the word beside it,
 *  whatever the paper prints that bare letter as (a unit "S", a variable "T"). */
const ONE_LETTER_WORD = /^[AI]$/;

/**
 * P12-70 (ruling §1h.446): whether a one-letter cap is a word of its own ("A" before "study", "I" before "think")
 * and not the first letter of the word beside it ("S" before "nail"). The paper's own words are the witness, as for a
 * ligature (P12-67): the cap is a word when the bare letter is printed in the paper and the joined word ("astudy") is
 * printed nowhere else; otherwise it starts the word, as it always did. `vocab` holds the paper's words in lower case.
 * P12-70 (ruling §1h.448): only "A" and "I" can be a word.
 */
function capIsWord(letters: string, word: string, vocab: Vocabulary): boolean {
  return (
    ONE_LETTER_WORD.test(letters) &&
    vocab.words.has(letters.toLowerCase()) &&
    !vocab.words.has(`${letters}${word}`.toLowerCase())
  );
}

/** A drop cap spans at most this many lines; the lines it stands beside are looked for this far above its row. */
/** A first line in small caps is at least this share of the size of the words beside the drop cap (2-B7-05). */
const SMALL_CAPS_SHARE = 0.6;
const DROP_CAP_LINES_MAX = 4;
/** A capital's height as a share of its size: how far above its baseline a drop cap reaches. */
const CAP_HEIGHT_SHARE = 0.75;
/** The first line a cap stands beside rises above the cap's row by the cap's reach less the body capital's, plus this
 *  many sizes of the words (a drop cap is set a point or two off the grid). */
const DROP_CAP_SLACK_EM = 0.7;
/** The lines of a paragraph are set within this many sizes of one another. */
const DROP_CAP_LEADING_EM = 1.6;

/**
 * P12-70 (ruling §1h.445): a drop cap that spans several lines stands on the baseline of the last of them, so its row
 * holds the capital and the words of that third (or second) line, and the lines above it are the paragraph's first,
 * indented by the cap's width ("nail density rises ...", the first word without its capital). The capital belongs at the
 * start of the paragraph's first line, joined to its first word; the row it shares a baseline with is an ordinary line
 * of the paragraph. Each drop-cap row (`isDropCap`: one or two large letters over body-sized words, `titleSize` the
 * body's) is searched for the lines above it that it stands beside: contiguous, on its page, in its face, at the size
 * of its words, starting where its words start, within the cap's reach. When there are none the cap opens its own row
 * (the usual drop cap, whose letters `lineOf` has joined to the word they start) and nothing moves. A row is never a
 * heading for it (`isDropCap`) and always prose.
 */
function placeDropCaps(lines: PdfLine[], body: { size: number; font: string }): PdfLine[] {
  let out: PdfLine[] | null = null;
  // P12-70 (ruling §1h.446): the paper's own words, read once (without the caps' letters, which would witness
  // themselves) when a one-letter cap needs them.
  let vocab: Vocabulary | undefined;
  const standsAlone = (letters: string, words: string): boolean => {
    const word = /^\p{L}+/u.exec(words)?.[0];
    if (letters.length !== 1 || !word) return false;
    vocab ??= vocabularyOf(lines.map((l) => (l.cap?.letters && l.text.startsWith(l.cap.letters) ? { ...l, text: l.text.slice(l.cap.letters.length) } : l)));
    return capIsWord(letters, word, vocab);
  };
  for (let i = 0; i < lines.length; i++) {
    const row = lines[i];
    const cap = row.cap;
    if (!cap || !cap.letters || cap.textX === undefined || !isDropCap(row, body) || !row.text.startsWith(cap.letters)) continue;
    const reach = (row.size - cap.rest) * CAP_HEIGHT_SHARE + cap.rest * DROP_CAP_SLACK_EM;
    let first = -1;
    let below = row;
    for (let j = i - 1; j >= 0 && i - j <= DROP_CAP_LINES_MAX; j--) {
      const above = lines[j];
      const gap = above.y - below.y;
      if (above.page !== row.page || above.block || above.cap || gap <= 0 || gap > cap.rest * DROP_CAP_LEADING_EM) break;
      if (above.y - row.y > reach || above.font !== row.font) break;
      // 2-B7-05 (G2): the cap can stand beside a first line set in small caps, which is smaller than the words beside the
      // cap, never larger: the line above may be as small as `SMALL_CAPS_SHARE` of them.
      if (above.size - cap.rest > OPENING_SIZE_SLACK || above.size < cap.rest * SMALL_CAPS_SHARE || Math.abs(above.x - cap.textX) > cap.rest) break;
      first = j;
      below = above;
    }
    const words = row.text.slice(cap.letters.length).trimStart();
    if (first < 0) {
      // The cap opens its row and `lineOf` joined it to its word: a cap that is a word of its own ("A", "I") is not.
      if (cap.joined && standsAlone(cap.letters, words)) {
        out ??= lines.slice();
        out[i] = { ...row, text: `${cap.letters} ${words}` };
      }
      continue;
    }
    if (words.length === 0) continue;
    out ??= lines.slice();
    // The lines the cap stands beside are indented by its width; they start where the cap does, or each would open a
    // paragraph of its own (`joinProse` breaks at an indent).
    for (let j = first; j < i; j++) out[j] = { ...lines[j], x: row.x };
    const head = lines[first];
    const welds = CAP_CONTINUES.test(head.text) && !standsAlone(cap.letters, head.text);
    out[first] = { ...out[first], text: `${cap.letters}${welds ? "" : " "}${head.text}` };
    const plain: PdfLine = { ...row, text: words, size: cap.rest };
    delete plain.cap;
    out[i] = plain;
  }
  return out ?? lines;
}

/** A lead-in is the first sentence of the line, ending with a period; a line of a larger size is a heading. */
const LEAD_IN = /^([^.!?]{3,80}?)\.\s+(?=[\p{Lu}\d(\[])/u;
const LEAD_IN_MAX_RATIO = 1.25;
/** The words a period follows without ending a sentence. */
const ABBREVIATION = /^(?:figs?|eqs?|refs?|vol|sec|etc|resp|approx|inc|ltd|mrs|prof)$/i;

/**
 * Whether the line opens with a run-in lead-in: a phrase ending with a period, with more text on the same line
 * — "Battery cycling. Cells were assembled in an argon-". A heading is a phrase; it has no sentence after it.
 */
function opensWithLeadIn(text: string): boolean {
  const word = LEAD_IN.exec(text)?.[1].match(/(\p{L}+)$/u)?.[1];
  // 2-B7-02 (G2): "III." is a roman numeral that numbers a part ("III. Results and Discussion"), not a lead-in.
  if (word !== undefined && /^[IVX]+$/.test(word)) return false;
  return !!word && word.length >= 3 && !ABBREVIATION.test(word);
}

/** Whether the line is set apart from the body by its size or its face. */
function isSetApart(line: PdfLine, body: { size: number; font: string }): boolean {
  return line.size >= body.size * HEADING_SIZE_RATIO || (line.font !== body.font && line.size >= body.size * 0.95);
}

/** C P12-74 (R3): a lone panel letter, b to h (never "a", a word of its own): a figure's "b Discharge curve". */
const PANEL_LETTER = /(?:^|\s)[b-h](?=\s|$)/;

/** A word of a person's name: a capitalised word or an initial ("Clare", "P.", "O'Neil", "Jean-Luc"). */
const NAME_PART = /^\p{Lu}[\p{L}'\u2019.-]*$/u;
/** The mark that follows a corresponding author's name. */
const AUTHOR_MARK = /[*\u2020\u2021\u00A7]+$/;

/**
 * Round 5 (C-5b, A4 N4): whether `text` is a line of author names: at least three people, separated by commas (or "and" /
 * "&"), each two to four capitalised words or initials, and either one of them carries an author's mark (an asterisk or a
 * dagger) or one of them has a middle initial ("Clare P. Grey"). A title-case list of two-word terms ("Cobalt Oxide, Nickel
 * Oxide, Iron Oxide") has neither, and stays a heading.
 */
function isAuthorList(text: string): boolean {
  const people = text.split(/\s*,\s*(?:and\s+)?|\s+and\s+|\s*&\s*/).map((part) => part.trim()).filter(Boolean);
  if (people.length < 3) return false;
  let marked = false;
  let initial = false;
  for (const person of people) {
    if (AUTHOR_MARK.test(person)) marked = true;
    const name = person.replace(AUTHOR_MARK, "").replace(/\d+$/, "").trim();
    const words = name.split(/\s+/);
    if (words.length < 2 || words.length > 4 || !words.every((word) => NAME_PART.test(word))) return false;
    if (words.slice(1, -1).some((word) => /^\p{Lu}\.?$/u.test(word))) initial = true;
  }
  return marked || initial;
}

/** C P12-74 (R5): a key in quotes, then a colon: `'optimizer': 'adamw'`, `"lr": 0.01`. */
const QUOTED_KEY = /['"][\w .-]+['"]\s*:/;

/**
 * 1-B2-02 (G2): a line set larger only because one run on it is tall (a scan's "J/" box, the "%" a math face draws
 * for a Sigma) is no more a heading when it opens with a lowercase letter, once the leading symbols and an icon's
 * letters are not counted (`GLYPH_LEAD`, the strip the part names use). Not applied to the second line of a
 * heading ("... via reversed ion" / "exchange"): `buildOutline` asks `wrapsHeading` first.
 */
/** E2 / 1-B2-06: a small-caps heading is set at no less than this share of the body's size. */
const SMALL_CAPS_HEADING_RATIO = 0.75;
/**
 * Round 9 (C-9a, ruling 38): a part name set alone in capitals ("INTRODUCTION" in 7 pt over a 9.6 pt body, 0.73 of it) is a heading down to this
 * share of the body's size. Only the names a paper's parts carry, whole: any other capitals row keeps `SMALL_CAPS_HEADING_RATIO`.
 */
const SMALL_CAPS_PART_RATIO = 0.65;
const SMALL_CAPS_PART_NAME = /^(?:ABSTRACT|INTRODUCTION|EXPERIMENTAL|RESULTS|DISCUSSION|RESULTS AND DISCUSSION|CONCLUSIONS?|REFERENCES)$/;
/** ... and has at least this many letters. */
const SMALL_CAPS_MIN_LETTERS = 6;
/** ... and stands this many leadings from the line above and the line below (on its page). */
const SMALL_CAPS_ALONE = 1.3;

/**
 * E2 (1-B2-06), scans only: a heading set in small capitals ("ABSTRACT", "THEORY OF ELECTROCRYSTALLIZATION",
 * "CONCLUSIONS", "REFERENCES") is set at the size of the abstract, under the body, so it never reached the size rule. On
 * a scan (where the face says nothing, `readAsScan`) it is read by what it is: a line of capitals only, six letters or
 * more, opening with a capital, no punctuation at its end, at 0.75 of the body or more, mostly letters (a table's
 * figures are not), and standing alone: more than 1.3 leadings from the line before and from the line after it on its
 * page (a table label sits among rows, a running head hangs from the top edge with no line above and the furniture
 * rules took it already). Returns the heading's text or null. `before` and `after` are the lines either side of it in
 * reading order.
 */
function smallCapsHeadingOf(line: PdfLine, before: PdfLine | undefined, after: PdfLine | undefined, body: { size: number }, pitch: number, partsOnly = false): string | null {
  const text = line.text.trim().replace(/\s+/g, " ");
  // Round 9 (C-9a): a born-digital paper reads only a part name this way; the scan's wider reading stays the scan's.
  if (partsOnly && !SMALL_CAPS_PART_NAME.test(text)) return null;
  const floor = SMALL_CAPS_PART_NAME.test(text) ? SMALL_CAPS_PART_RATIO : SMALL_CAPS_HEADING_RATIO;
  if (text.length > HEADING_MAX || pitch <= 0 || line.size < body.size * floor) return null;
  if (/\p{Ll}/u.test(text) || !/^\p{Lu}/u.test(text) || /[.,;:!?]$/.test(text)) return null;
  const letters = (text.match(/\p{L}/gu) ?? []).length;
  if (letters < SMALL_CAPS_MIN_LETTERS || letters < text.replace(/\s/g, "").length * 0.8) return null;
  // Letter-spaced capitals ("T A B L E I", "A B S T R A C T") are an OCR reading of a spaced label as often as of a heading, and a
  // quote inside a word ("F'IGUREI") is a misread caption: neither is taken.
  if (text.split(" ").filter((word) => word.length === 1).length * 2 > text.split(" ").length || /\p{L}['\u2019\u2018`]\p{L}/u.test(text)) return null;
  // A heading is followed by prose, in the same column and on its page; a table's title is followed by its rows.
  if (!after || after.page !== line.page || !/\p{Ll}{3}/u.test(after.text)) return null;
  const alone = (other: PdfLine | undefined) => !other || other.page !== line.page || Math.abs(other.y - line.y) > pitch * SMALL_CAPS_ALONE;
  return alone(before) && alone(after) ? text : null;
}

/** H-1 (round 4): a word no title ends on ("... as the science and"): a clause that went on to the next line. */
const FRAGMENT_END = /(?:^|\s)(?:and|or|the|of|to|in|on|for|with|by|as|at|is|are|was|were|that|which|but|if|it|its|this|these|have|has|be|can|will)$/i;
/** ... a finite verb, in a row of six words or more: a sentence, not a title. */
const FINITE_VERB = /(?:^|\s)(?:is|are|was|were|will|would|should|shall|may|might|can|could|must|has|have|had|does|do|did)(?:\s|$)/i;
/** ... an OCR reading of a figure's label: a slash inside a word ("I/Copper") or a lone capital other than A between words ("Medium I tigh"). */
const OCR_JUNK_TOKEN = /(?:^|\s)\p{L}\/\p{L}|\s[B-Z](?=\s)/u;

/**
 * H-1 (round 4), scans only: a row that reads as a piece of a sentence is never a heading, whatever face the OCR gave it.
 * A scan's page one sets the opening paragraph in a larger face than the abstract above it, so the first line of every
 * paragraph looked set apart. Refused: a row that ends on a word no title ends on; a row of six words or more with a
 * finite verb in it; a row that is the indented first line of the paragraph directly under it; an OCR label of a figure
 * ("Medium I tigh", "I/Copper") with a line within 1.3 leadings above or below it.
 */
function readsAsFragment(line: PdfLine, text: string, before: PdfLine | undefined, after: PdfLine | undefined, pitch: number, body: { size: number }): boolean {
  const t = text.trim().replace(/\s+/g, " ");
  // A row of capitals only is a title (a wrapped one may end on "OF"), never a sentence.
  const sentenceShaped = /\p{Ll}/u.test(t);
  if (sentenceShaped && FRAGMENT_END.test(t)) return true;
  if (sentenceShaped && t.split(" ").length >= 6 && !/\?$/.test(t) && FINITE_VERB.test(t)) return true;
  const near = (other: PdfLine | undefined) => !!other && other.page === line.page && Math.abs(other.y - line.y) <= pitch * 1.3;
  // A first line is a full line (45 characters or more); a short centred heading over tight text is not one.
  if (t.length >= 45 && near(after) && after!.x < line.x - body.size * 0.5 && after!.text.trim().length >= 30) return true;
  if (OCR_JUNK_TOKEN.test(t) && (near(before) || near(after))) return true;
  return false;
}

/** H-5 (round 4): a title, a full stop and a dash run: ".--", ".---", ".—", ". —", ".–". */
const RUN_IN_TITLE = /^(\p{Lu}[\p{L} '\u2019~\]-]{2,59}?)\.\s*(?:-{2,3}|[\u2013\u2014]-?)\s*(.*)$/u;

/**
 * Round 8 (C-8a, ruling 34): a run-in title whose stop and dash run the OCR read as a run of dots and tildes ("... and initiation time, . ~ . ~"), with
 * commas inside the title and nothing after the run: a capitalised title of up to 90 letters, a comma or not, then three or more lone dots and tildes
 * to the end of the line. `runInTitleOf` still refuses a digit, a finite verb, a caption and more than ten words.
 */
const RUN_IN_GARBLED = /^(\p{Lu}[\p{L} '\u2019~\],-]{2,89}?),?\s+((?:[.~]\s*){3,})$/u;

/**
 * H-5 (round 4), scans only: a paragraph that opens with its own printed title and a dash run
 * ("Model of dendrite initiation.--The model proposed is ...", a journal's run-in subheading). The title (3 to 60 letters,
 * opens with a capital, 10 words or fewer, no digit, no finite verb: not a sentence) is the heading; the rest of the line is
 * the paragraph's first words. Letter-spaced words in the title are kept as the OCR read them (no safe helper joins them).
 * A title that opens with "(ii)" or a lowercase letter is not taken.
 */
function runInTitleOf(text: string): { title: string; rest: string } | null {
  const flat = text.trim().replace(/\s+/g, " ");
  const m = RUN_IN_TITLE.exec(flat);
  const garbled = m ? null : RUN_IN_GARBLED.exec(flat);
  if (!m && !garbled) return null;
  const title = (m ?? garbled!)[1].trim();
  // A run of dots and tildes is the dash run, not the paragraph's first words.
  if (title.length < 3 || title.split(" ").length > 10 || FINITE_VERB.test(title) || CAPTION.test(title)) return null;
  return { title, rest: m ? m[2] : "" };
}

/** Round 6 (C-6b, ruling 27): a run-in title that wraps: a capitalised title of up to 120 letters (an OCR slash inside a word allowed), a stop and the dash run. */
const RUN_IN_WRAPPED = /^(\p{Lu}[\p{L}/ '\u2019~\]-]{2,119}?)\.\s*(?:-{2,3}|[\u2013\u2014]-?)\s*(.*)$/u;

/**
 * Round 6 (C-6b, A5 D2, ruling 27), scans only: a run-in title that is printed on two lines ("Dendrite initiation time and morphology of the" /
 * "deposited zinc.--Two initiation times ..."): the dash run closes it on the second line, so the first line alone holds no marker. Taken whole
 * when the two lines (the same page, the second one leading below the first at its size, within 1.6 leadings) read as one title (10 words or
 * fewer, no digit, no finite verb, no caption) and the first line holds no stop of its own. The rest of the second line is the paragraph's
 * first words (`rest`).
 */
function wrappedRunInOf(line: PdfLine, second: PdfLine | undefined): { title: string; rest: string } | null {
  // A second line that is a run-in title of its own ("Experimental" over "Electrolyte.--The ...") is the next paragraph's, not this title's end.
  if (!second || second.page !== line.page || runInTitleOf(line.text) || runInTitleOf(second.text)) return null;
  const first = line.text.trim().replace(/\s+/g, " ");
  if (first.length < 10 || /[.;:!?]$/.test(first) || /\.\s*(?:-{2,3}|[\u2013\u2014])/.test(first)) return null;
  const drop = line.y - second.y;
  if (!(drop > 0 && drop <= line.size * 1.6) || Math.abs(line.size - second.size) > HEADING_WRAP_SIZE * 2) return null;
  const m = RUN_IN_WRAPPED.exec(`${first} ${second.text.trim().replace(/\s+/g, " ")}`);
  if (!m) return null;
  const title = m[1].trim();
  if (title.length <= first.length || title.split(" ").length > 10 || /\d/.test(title) || FINITE_VERB.test(title) || CAPTION.test(title)) return null;
  return { title, rest: m[2] };
}

const opensLowercase = (text: string): boolean => /^\p{Ll}/u.test(text.replace(GLYPH_LEAD, ""));

/** Round 6 (C-6b): whether the line under `line` carries on from it in another face, at its size and one leading down: a paragraph's italic opening
 *  words and the roman line that goes on. A sub-heading that wraps goes on in its own face (`wrapsHeading`). */
function continuesInBodyFace(line: PdfLine, under: PdfLine | undefined): boolean {
  return !!under && under.page === line.page && under.font !== line.font && Math.abs(under.size - line.size) <= HEADING_WRAP_SIZE && line.y > under.y && line.y - under.y <= line.size * HEADING_WRAP_LEADING;
}

/** Round 8 (C-8a, ruling 36): this many lines of one face, size and left edge at one leading, through the line, are a paragraph (a bio set in a face of its own). */
const PARAGRAPH_RUN_MIN = 4;
/**
 * Round 8 (C-8a, ruling 36): whether `read[index]` stands in a paragraph set in a face of its own (an author's bio, a scan page whose whole text is another
 * face than the paper's): four lines or more, through it, in one face and one size (not larger than the body), on one left edge (two ems), each one a leading
 * under the one above, with a sentence's end (a word, a full stop) in them. A heading's own face does not run on for four lines of prose.
 */
function inParagraphRun(read: readonly PdfLine[], index: number, skipped: readonly boolean[], body: { size: number }): boolean {
  const line = read[index];
  if (line.block || (line.titleSize ?? line.size) >= body.size * HEADING_SIZE_RATIO) return false;
  const joins = (a: PdfLine, b: PdfLine): boolean =>
    !b.block && b.page === a.page && b.font === a.font && Math.abs(b.size - a.size) <= HEADING_WRAP_SIZE && Math.abs(leftOf(b) - leftOf(line)) <= body.size * SAME_COLUMN_EMS;
  const run = [line];
  for (let j = index - 1; j >= 0 && !skipped[j] && joins(read[j + 1], read[j]) && read[j].y > read[j + 1].y && read[j].y - read[j + 1].y <= line.size * HEADING_WRAP_LEADING; j--) run.unshift(read[j]);
  for (let j = index + 1; j < read.length && !skipped[j] && joins(read[j - 1], read[j]) && read[j - 1].y > read[j].y && read[j - 1].y - read[j].y <= line.size * HEADING_WRAP_LEADING; j++) run.push(read[j]);
  return run.length >= PARAGRAPH_RUN_MIN && run.some((row) => /\p{Ll}{2,}\.(?:\s|$)/u.test(row.text.trim()));
}

/**
 * Round 8 (C-8a, ruling 36): whether `read[index]`, a numbered line that is a whole sentence ("3. The O'3 phase has monoclinic distortions of the O3 phase."),
 * is a line of a paragraph: it ends a sentence, has eight words or more, is no run-in title (`NUMBERED_RUN_IN`), and the lines above and under it are in its own
 * face and size, on its left edge, a leading away (the number is the end of the sentence before, "2 or" / "3. The ...").
 */
function numberedSentenceInParagraph(read: readonly PdfLine[], index: number, body: { size: number }): boolean {
  const line = read[index];
  const text = line.text.trim();
  if (line.block || !/[.!?]$/.test(text) || text.split(/\s+/).length < 8 || NUMBERED_RUN_IN.test(text)) return false;
  const tight = (other: PdfLine | undefined, drop: number): boolean =>
    !!other && !other.block && other.page === line.page && other.font === line.font && Math.abs(other.size - line.size) <= HEADING_WRAP_SIZE &&
    Math.abs(leftOf(other) - leftOf(line)) <= body.size * SAME_COLUMN_EMS && drop > 0 && drop <= line.size * HEADING_WRAP_LEADING;
  const above = read[index - 1];
  const below = read[index + 1];
  return tight(above, above ? above.y - line.y : 0) && tight(below, below ? line.y - below.y : 0);
}

/**
 * Round 8 (C-8a, ruling 36): a short unnumbered line that stands among a figure's other labels: four lines or more on its page within six leadings, within
 * a column and a half to either side of it, all of them short (40 characters or fewer), on three left edges that are an em or more apart. A figure's
 * labels ("Bridging H3O+ bayerite", "H1-3 phase", "O K-edge") are scattered; a heading has paragraph lines (long) by it, or lines on one edge.
 */
function standsAmongLabels(read: readonly PdfLine[], index: number, skipped: readonly boolean[], body: { size: number }, pitch: number): boolean {
  const line = read[index];
  const text = line.text.trim();
  if (line.block || text.length > LABEL_CHARS_MAX || text.split(/\s+/).length > LABEL_WORDS_MAX || sectionNumberOf(text) !== null || canonicalizeHeading(text) !== "body") return false;
  const reachY = (pitch > 0 ? pitch : body.size * 1.2) * 6;
  const reachX = body.size * 12;
  const near: PdfLine[] = [];
  for (let j = 0; j < read.length; j++) {
    const other = read[j];
    if (j === index || skipped[j] || other.block || other.page !== line.page || Math.abs(other.y - line.y) > reachY) continue;
    if (rightOf(other) < leftOf(line) - reachX || leftOf(other) > rightOf(line) + reachX) continue;
    near.push(other);
  }
  if (near.length < 4 || near.some((other) => other.text.trim().length > LABEL_CHARS_MAX)) return false;
  const edges: number[] = [];
  for (const row of [line, ...near]) if (!edges.some((edge) => Math.abs(edge - leftOf(row)) < body.size)) edges.push(leftOf(row));
  return edges.length >= 3;
}

/** Round 7 (C-7a): a section number printed twice in a row: "6.2.2. 6.2.2. Diagnosing". */
const REPEATED_NUMBER = /^(\d+(?:\.\d+)+\.?)\s+\1\s+(?=\S)/;
/** Round 7 (C-7a, ruling 29): a table's or figure's own label, with nothing after it ("Table 3a", "Fig. 2"): the caption's number, not a heading. */
const BARE_LABEL = /^(?:fig(?:ure)?s?|table|scheme|chart)\.?\s*\d{1,3}[a-z]?\s*$/i;
/** Round 7 (C-7a, ruling 29): a journal's running head, "M.M. Thackeray et al. / Lithium insertion into Co3O4 177": the authors, "et al.", a slash and the title,
 *  with the folio at one end of the line (an OCR may spread its digits, "1 8 0"). A heading holds no "et al. /". */
const AUTHOR_RUNNING_HEAD = /\bet\s*a[l1I[]\.?\s*\/\s*\p{L}.*(?:\s\d[\d ]{0,5})$|^\d[\d ]{0,5}\s+.*\bet\s*a[l1I[]\.?\s*\/\s*\p{L}/u;

/** Round 7 (C-7a, ruling 29): a patent claim cites the claim it depends on: "of claim 1", "according to claim 3", "in any one of claims 1 to 4". */
const CLAIM_CITATION = /\b(?:of|in|to|by|with|from)\s+(?:any\s+(?:one\s+)?of\s+)?claims?\s+\d+/;

/** Round 8 (C-8a, ruling 36): a line this long (characters) holds the words of a sentence; its size is the size most of them are set in. */
const LONG_LINE_CHARS = 40;
/** Round 8 (C-8a, ruling 36): a stray larger run lifts a line by less than this share of the body's size (a "\u00B5", a superscript; a drop cap is more). */
const STRAY_RUN_RATIO_MAX = 1.5;
/** Round 8 (C-8a, ruling 36): a line's characters are at the body's size when `titleSize` is within this share of it. */
const STRAY_DOMINANT_SLACK = 1.05;
/** Round 8 (C-8a, ruling 36): a number with no stop or bracket after it ("10 mol%", "9 An intermediate domain"). */
const BARE_NUMBER_LEAD = /^\d{1,3}\s+\S/;
/**
 * Round 8 (C-8a, ruling 36): the words after a bare number read as a sentence and not as a title: they open with a small letter (a unit, "4 into 2"), or
 * they end on a hyphen the page broke a word at (six words or more), on a sentence's full stop (five or more) or on a word no title ends on (nine or more).
 * A heading that wraps ("3 Thermal and electro-" / "chemical stability") is short of these.
 */
function readsAsProseAfterNumber(rest: string): boolean {
  const words = rest.trim().split(/\s+/).length;
  const tail = rest.trim();
  return (
    /^\p{Ll}/u.test(tail) ||
    (words >= 6 && /[-\u2010\u2011\u2212]$/.test(tail)) ||
    (words >= 5 && /\p{Ll}[)\]]?[.!?]$/u.test(tail)) ||
    (words >= 9 && FRAGMENT_END.test(tail))
  );
}

/** The heading this line would be, judged on the line alone: its shape, its size and its face. */
function candidateOf(line: PdfLine, body: { size: number; font: string }): string | null {
  // Round 7 (C-7a, ruling 29, A5 D6): a number the print sets twice ("6.2.2. 6.2.2. Diagnosing LLI") is one number.
  const text = line.text.trim().replace(REPEATED_NUMBER, "$1 ");
  if (text.length === 0 || text.length > HEADING_MAX) return null;
  if (CAPTION.test(text) || BARE_LABEL.test(text) || AUTHOR_RUNNING_HEAD.test(text)) return null;
  // Round 8 (C-8a, ruling 36): a line that opens with a vertical bar is a journal template's strip of author names ("| Shen Dillon", "| Zhiqiang Ning | Hongwei Xie |").
  if (/^\|/.test(text)) return null;
  if (isDropCap(line, body)) return null;
  // C P12-74 (R3, B P12-73 M1): a single letter b to h between spaces, or at an end of the line, is a figure's panel
  // label ("a Charge curve  b Discharge curve"): the line is figure text, not a heading.
  if (PANEL_LETTER.test(text)) return null;
  // C P12-74 (R5, B P12-73 M1): a quoted key and a colon ("'optimizer': 'adamw'") is a line of source code or a settings
  // listing, set in a monospace face the body's other face rule takes for a heading's.
  if (QUOTED_KEY.test(text)) return null;
  // Round 5 (C-5b, A4 N4, ruling 24): a list of people ("Kisuk Kang, Ying Shirley Meng, ... Gerbrand Ceder*") is an author line.
  if (isAuthorList(text)) return null;
  // Round 8 (C-8a, ruling 36): a run that starts left of the page, far from where its ink begins, is a rotated axis title or a column of rotated
  // print (a bio set on its side), never a heading.
  if (line.x < 0 && leftOf(line) - line.x > body.size * 5) return null;
  const numbered = sectionNumberOf(text);
  // Round 8 (C-8a, ruling 36): a bare number (no stop after it) that no part opens with ("0 Elsevier ...") or one that opens a sentence ("10 mol%. These ...",
  // "4 into 2", "9 An intermediate domain ... found.") is a quantity or a legend's mark, never a section.
  if (numbered && BARE_NUMBER_LEAD.test(text) && (numbered[1] === "0" || readsAsProseAfterNumber(numbered[2]))) return null;
  // Round 7 (C-7a, ruling 29): a numbered line that cites another claim ("3. The electrode material of claim 1, wherein ...") is a patent's
  // claim, never a section.
  if (numbered && CLAIM_CITATION.test(text)) return null;
  // A sentence that happens to be short is still a sentence.
  if (/[.;,]$/.test(text) && !numbered) return null;
  // An unnumbered line that ends on a hyphen is a line the page broke
  // ("…at high super-"), not a heading.
  if (/[-‐‑−]$/.test(text) && !numbered) return null;
  if (MATHS.test(text)) return null;
  // Letters, mostly: a row of symbols or figures is not a heading.
  // Round 5 (C-5b, A4 N3, ruling 24): a sub-section heading ("3.2.2.", a number with a point in it) is judged by the words after its number, and the digits glued to
  // a letter in a chemical formula ("O2", "Na2", "CoO\u2082") count as part of the word: "3.2.2. O2\u2013LiCoO\u2082" and
  // "3.2.3. P3- and O3 phases" are headings whose number and formula digits are most of the row.
  const deep = numbered !== null && numbered[1].includes(".");
  const rest = deep ? numbered[2] : text;
  const letters = (rest.match(/[A-Za-z]/g) ?? []).length + (deep ? (rest.match(/(?<=[A-Za-z\u2080-\u2089])[0-9\u2080-\u2089]/g) ?? []).length : 0);
  if (letters < rest.length * 0.5) return null;
  // "2.1 Constant velocity model" is a heading; "10 and the flow is clearly
  // laminar" is a line of prose that happens to start with a number.
  if (numbered && numbered[2].length >= 3 && /^[A-Z(]/.test(numbered[2])) {
    // ...and neither is a street address ("12 Quarry Lane, Elmstead", unless the line is set larger than the
    // body) nor the first line of a reference-list entry ("17 Smith, J. A.; Doe, B.").
    const larger = line.size >= body.size * HEADING_SIZE_RATIO;
    if ((!larger && isStreetAddress(text)) || ENTRY_AUTHORS.test(text)) return null;
    // C P12-74 (R1, B P12-73 M1): ...nor a numbered line set smaller than the body, whatever its face: an axis
    // tick ("80 Capacity retention"), a legend, a reference entry, small print. A heading is not set smaller than
    // the text it heads (the unnumbered path below has always asked for 0.95 of the body or more).
    if (line.size < body.size * NUMBERED_SIZE_RATIO) return null;
    return text;
  }
  // Round 8 (C-8a, ruling 36): one oversized run (a "\u00B5", a superscript set in a symbol face) lifts `size` for the whole line; a long line whose
  // characters are mostly set at the body's size is not set larger (`titleSize`).
  // A drop word or a drop cap (several times the body's size) is another matter (`isDropCap`, the opening's start).
  // Most of its characters must be at the body's size (a title whose OCR sizes jitter around the larger size stays larger).
  const strayRun = text.length >= LONG_LINE_CHARS && line.titleSize !== undefined && line.titleSize <= body.size * STRAY_DOMINANT_SLACK && line.size < body.size * STRAY_RUN_RATIO_MAX;
  const dominant = strayRun ? line.titleSize! : line.size;
  const bigger = dominant >= body.size * HEADING_SIZE_RATIO;
  const otherFace = line.font !== body.font && line.size >= body.size * 0.95;
  if (!bigger && !otherFace) return null;
  // A font change can be an inline emphasis inside prose. A lowercase opening
  // at ordinary text size is a continuation, not a new unnumbered heading.
  if (!numbered && !bigger && /^[‘“"'([{]*\p{Ll}/u.test(text)) return null;
  // An unnumbered heading is a word: "Abstract", "Discussion". A row of
  // symbols set in the maths face ("qe,ic0,1 ka,ic0,iqe,1") is an equation
  // the page happens to set apart.
  if (!/[A-Za-z]{4}/.test(text)) return null;
  // A phrase in another face with a sentence after it on the line is a paragraph's lead-in, not a heading.
  if (line.size < body.size * LEAD_IN_MAX_RATIO && opensWithLeadIn(text)) return null;
  return text;
}

/** A line, as a key that survives a copy of it: its page, its place and its words. */
const lineKey = (line: PdfLine): string => `${line.page}|${line.x}|${line.y}|${line.text}`;

/** A section number's groups: "2.10" is [2, 10]. */
const numberParts = (group: string): number[] => group.split(".").map(Number);

/** Whether the numbering `a` comes after `b` ([2, 1] after [2], [3] after [2, 4]; not [2] after [2, 1]). */
function numbersAfter(a: number[], b: number[]): boolean {
  for (let i = 0; i < Math.min(a.length, b.length); i++) if (a[i] !== b[i]) return a[i] > b[i];
  return a.length > b.length;
}

/** A top-level number this far past the last one is a heading that skipped some, and moves the numbering on;
 *  one further ("20. EXTRAS" after 3) is a heading, and leaves the numbering where it stood. */
const NUMBER_REACH = 3;

/** The words of the heading that opens a reference list. */
const REFERENCES_HEADING =
  /^(?:references?(?:\s+(?:and|&)\s+notes)?|references\s+cited|reference\s+list|list\s+of\s+references|bibliography|notes\s+and\s+references|literature\s+cited|works\s+cited)\s*[:.]?\s*$/i;

/**
 * Round 8 (C-8c, ruling 35): whether a heading is the references heading **by its own words** and nothing else: a contents
 * page's "References 14" (a page number, a dot leader) or a line that merely holds the word ("Reference electrodes") is not.
 * A heading the print letter-spaces ("R E F E R E N C E S", "R e f e r e n c e s", "RE FER EN CES") is read as the word.
 */
function isReferencesHeading(heading: string): boolean {
  const bare = heading.trim().replace(GLYPH_LEAD, "").replace(/\s+/g, " ");
  const numberless = bare.replace(SECTION_LEAD, "");
  return REFERENCES_HEADING.test(bare) || REFERENCES_HEADING.test(numberless) || REFERENCES_HEADING.test(unspaced(bare));
}

/** A row that opens a reference entry: a marker and a capital ("[3] Smith", "12. Lee", "(4) Kim", "1.K.Mizushima", "1 - J.J. Smith", "1 (a) Song"). */
const OPENS_ENTRY = /^\W*(?:\[\d{1,3}\]\s*|\(\d{1,3}\)\s*|\d{1,3}(?:\s*[.):\u2013-]\s*|\s+))(?:\p{Lu}|\([a-z]\))/u;

/**
 * Round 8 (C-8c, ruling 35): a references heading the size and face rules cannot see: it is set smaller than the body, in
 * the body's face, letter-spaced ("R E F E R E N C E S") or centred over the list. It is the heading by its own words
 * (`isReferencesHeading`) and by what stands under it: within the next ten rows (not furniture, not a figure's
 * text) three or more open an entry or hold a year. Returns the heading's words, or null.
 */
function bareReferencesHeadingOf(read: readonly PdfLine[], i: number, skip: (j: number) => boolean): string | null {
  const text = unspaced(read[i].text.trim().replace(/\s+/g, " "));
  if (text.length > 30 || !isReferencesHeading(text)) return null;
  let seen = 0;
  let listLike = 0;
  for (let j = i + 1; j < read.length && seen < 10; j++) {
    if (skip(j)) continue;
    seen += 1;
    const row = read[j].text.trim();
    if (OPENS_ENTRY.test(row) || PRINT_YEAR.test(row)) listLike += 1;
  }
  return listLike >= 3 ? text : null;
}

/** A line the print letter-spaced: every word is one to three letters ("R E F E R E N C E S", "RE FER EN CES"), joined. */
function unspaced(text: string): string {
  const words = text.split(" ");
  return words.length >= 3 && words.every((word) => /^\p{L}{1,3}$/u.test(word)) ? words.join("") : text;
}

/**
 * Whether a numbered line's words after its number are a **plain heading that names a part**: `tailPartOf`'s test
 * (P12-51) — at most `PLAIN_HEADING_WORDS` words, no comma, no year — and the words name a part of the argument
 * (methods above all) or an end-matter note. A reference entry has an author shape, a comma or a year.
 */
function namesAPart(head: string): boolean {
  const own = head.trim().replace(GLYPH_LEAD, "").replace(SECTION_LEAD, "");
  if (own.split(/\s+/).length > PLAIN_HEADING_WORDS || own.includes(",") || PRINT_YEAR.test(own)) return false;
  const canonical = canonicalizeHeading(head);
  const part = tailPartOf(head, canonical, endsTheArgument(head, canonical));
  return part === "argument" || part === "note";
}

/** The words that label a number: "Fig.", "Eq.", "Ref.", "Table", "Sect.", "No.", "Chap.", "Scheme". */
const LABEL_WORD_END = /(?:^|[\s(\[])(?:Figs?|Eqs?|Refs?|Tables?|Sect?|Chap|Nos?|Schemes?)\.[)\]]*$/;

/**
 * Round 5 (C-5b, A4 N4): whether the line above `lines[index]`, in the body's face and size, in the same column and directly
 * above it, ends on a label word with its full stop ("as shown in Fig."): the number the line opens with is the label's,
 * not a section's. (`endsSentence` takes the stop for a sentence's end, which is why `followsOpenProse` did not.)
 */
function followsLabelWord(
  lines: PdfLine[],
  index: number,
  pitch: number,
  body: { size: number; font: string },
  furniture: Set<string>,
): boolean {
  const line = lines[index];
  const above = index > 0 ? lines[index - 1] : undefined;
  if (!above || above.page !== line.page || above.block || isFurniture(above, furniture)) return false;
  const gap = above.y - line.y;
  if (gap <= 0 || gap > (pitch > 0 ? pitch : body.size * 1.2) * 1.5) return false;
  if (Math.abs(above.x - line.x) > body.size * SAME_COLUMN_EMS) return false;
  if (above.font !== body.font || Math.abs(above.size - body.size) > HEADING_WRAP_SIZE) return false;
  return LABEL_WORD_END.test(above.text.trim());
}

/** A sentence's end in the middle of a line: a word of three small letters (or a digit) and a full stop, then a capital.
 *  "et al. In" and "Fig. 3" are not one (two letters; a capital before the stop). */
const MID_LINE_SENTENCE_END = /(?:\b[a-z]{3,}|\d)[.!?]\s+\p{Lu}/u;
/** A first line this long (characters) is a line of a paragraph, not a short heading. */
const PARAGRAPH_FIRST_LINE = 50;
/** A numbered run-in title: the number, a capitalised title of a few words, a stop, then the paragraph's first words
 *  ("2.2.3.5. Electronic resistance. Resistance to electron flow can ..."): a heading with its paragraph on the line. */
const NUMBERED_RUN_IN = /^\d+(?:\.\d+)*\.?\s+\p{Lu}[^.]{2,60}\.\s+\p{Lu}/u;

/**
 * Round 5 (C-5b, A4 N4): whether the numbered line `lines[index]` (set in the body's face, not set apart) is the first line
 * of a numbered paragraph and not a heading (a run-in title, `NUMBERED_RUN_IN`, is a heading): it is long (`PARAGRAPH_FIRST_LINE`), does not end a sentence, and the line
 * right under it (same column, size and face, not a block) reaches as far to the right and holds a sentence's end in its
 * middle. A heading's second line is short, and a heading is not followed by a line of the same measure.
 */
function opensParagraph(lines: PdfLine[], index: number, pitch: number, body: { size: number; font: string }): boolean {
  const line = lines[index];
  const below = lines[index + 1];
  const text = line.text.trim();
  if (!below || below.page !== line.page || below.block || text.length < PARAGRAPH_FIRST_LINE || endsSentence(text)) return false;
  if (NUMBERED_RUN_IN.test(text)) return false;
  const gap = line.y - below.y;
  if (gap <= 0 || gap > (pitch > 0 ? pitch : body.size * 1.2) * 1.5) return false;
  if (Math.abs(below.x - line.x) > body.size * SAME_COLUMN_EMS) return false;
  if (below.font !== line.font || Math.abs(below.size - line.size) > HEADING_WRAP_SIZE) return false;
  if (rightOf(below) < rightOf(line) - body.size * 2) return false;
  return MID_LINE_SENTENCE_END.test(below.text);
}

/** Round 7 (C-7a, ruling 29): a manuscript's line numbers run in a gutter, one per line, down the page: this many lines in a row are a gutter. */
const GUTTER_RUN_MIN = 5;
const LINE_NUMBER_LEAD = /^(\d{1,4})(?:\s+\S|\s*$)/;

/**
 * Round 7 (C-7a, ruling 29, A5 D4): the lines that open with a manuscript's line number ("120 The depressed semicircle in the ...").
 * A review copy numbers every line of the page, so five or more lines in a row on one page whose leading numbers count up by one
 * are a gutter: their number is the line's, never a section's. A sub-heading in its own face among them is a gutter line too: its heading
 * is its words without the number (`withoutGutter`).
 */
function gutterLinesOf(lines: PdfLine[]): Set<PdfLine> {
  const out = new Set<PdfLine>();
  let run: PdfLine[] = [];
  let last = -1;
  const close = () => {
    if (run.length >= GUTTER_RUN_MIN) for (const line of run) out.add(line);
    run = [];
    last = -1;
  };
  for (const line of lines) {
    const m = LINE_NUMBER_LEAD.exec(line.text.trim());
    if (!m || line.block) {
      close();
      continue;
    }
    const n = Number(m[1]);
    if (run.length > 0 && (line.page !== run[run.length - 1].page || n !== last + 1)) close();
    run.push(line);
    last = n;
  }
  close();
  return out;
}

/** Round 7 (C-7a, ruling 29): a list item's own text runs on for at least this many characters on its first line. */
const LIST_ITEM_FIRST_LINE = 45;
/** ...and the lines under it are at least this many characters long. */
const LIST_ITEM_RUN_LINE = 25;

/**
 * Round 7 (C-7a, ruling 29, A5 D4): whether the numbered line `lines[index]` is the first line of a numbered list item ("1. AM enables
 * the production of complex-shaped porous" / "architectures with a precise control ..."), not a heading, though its face is not the
 * body's. A heading's face is its own: when the two lines under it are set in the same face and size as the line itself
 * (and that face is not the body's: the item is set apart by its face only), the face is the paragraph's, not a heading's. In a paper
 * whose headings are set apart already, a line in the body's own face is judged the same way. The line is long (`LIST_ITEM_FIRST_LINE`), does not end a sentence,
 * has a plain number (no point inside it: a sub-section's "2.1" stays), and the two lines under it stand in its column,
 * at the leading, each at least `LIST_ITEM_RUN_LINE` characters, and are not set larger than the body.
 */
function opensListItem(lines: PdfLine[], index: number, pitch: number, body: { size: number; font: string }, headingsAreSetApart: boolean): boolean {
  const line = lines[index];
  const text = line.text.trim();
  const number = sectionNumberOf(text);
  if (!number || number[1].includes(".") || text.length < LIST_ITEM_FIRST_LINE || endsSentence(text)) return false;
  // A line in the body's own face is a list item only in a paper whose headings are set apart (`headingsAreSetApart`): in a plain paper (a test's
  // fixture) a long numbered line is as likely a heading, and `opensParagraph` rules on it.
  if (line.size >= body.size * HEADING_SIZE_RATIO || (line.font === body.font && !headingsAreSetApart)) return false;
  let above = line;
  for (const below of [lines[index + 1], lines[index + 2]]) {
    if (!below || below.page !== line.page || below.block || below.text.trim().length < LIST_ITEM_RUN_LINE) return false;
    if (below.font !== line.font || Math.abs(below.size - line.size) > HEADING_WRAP_SIZE) return false;
    // The line under the item's last line of a column may stand at the top of the next column: then it stands higher up, not below.
    const gap = above.y - below.y;
    if (gap > 0 && (gap > (pitch > 0 ? pitch : body.size * 1.2) * 1.5 || Math.abs(below.x - above.x) > body.size * SAME_COLUMN_EMS * 2)) return false;
    if (gap <= 0 && above === line) return false;
    above = below;
  }
  return true;
}

/**
 * The numbered lines of a paper that are not its headings (P12-49, O3), as `lineKey`s. A numbered line is a
 * heading only when its number **continues the paper's numbering**: it comes after the last section number met
 * ([2, 1] after [2], [3] after [2, 4]), and the paper's numbering starts at its first named part, not on the cover.
 * A number that goes back is a list, an entry or a footnote: "1", "2", "3" under the references after a paper of
 * four sections. And **no line in a references section** is one — that section runs from its heading to the next
 * heading, which is a line set apart (larger, or in another face) or a plain numbered heading that names a part
 * (`namesAPart`: "5 Methods" after the references).
 *
 * The numbering is the headings that are set apart: they move it. A line in the body's own face is judged against
 * it and moves it only while no heading has (the plain fixtures of a test), so a paper's stray "2 Institute of ..."
 * in the footnote of page 1 neither takes the number of the real "2. Results" nor turns it away; and a set-apart
 * heading that goes back is taken only while the numbering is still the body-face lines' own.
 *
 * C P12-74 (R2): and a numbered line in the body's own face and size that follows open prose (`followsOpenProse`: the
 * line above is body prose in its column, one pitch up, and does not end a sentence) is the middle of that sentence,
 * not a heading, unless the line above is a heading candidate itself (stacked numbered headings).
 */
function numberedOut(lines: PdfLine[], body: { size: number; font: string }): Set<string> {
  const out = new Set<string>();
  const furniture = furnitureOf(lines, new Set(lines.map((line) => line.page)).size);
  const margin = marginPrintOf(lines, body);
  const heads: { line: PdfLine; head: string }[] = [];
  // C P12-74 (R2): where each line stands among the lines, and the pitch they are read at, for `followsOpenProse`.
  const placeOf = new Map(lines.map((line, i) => [line, i] as const));
  const pitch = linePitch(lines);
  // Round 7 (C-7a, ruling 29): the lines of a manuscript's line-number gutter are not numbered lines: out of the numbering and the headings.
  const gutter = gutterLinesOf(lines);
  for (const line of lines) {
    if (gutter.has(line) && !isSetApart(line, body)) {
      out.add(lineKey(line));
      continue;
    }
    if (isFurniture(line, furniture) || margin(line)) continue;
    const head = candidateOf(line, body);
    if (head !== null) heads.push({ line, head });
  }
  // Round 7 (C-7a): whether the paper sets its headings apart (two or more candidates are larger than the body or in a face of its own).
  const setApart = heads.filter(({ line }) => isSetApart(line, body)).length >= 2;
  // The paper starts at its first named part (as `buildOutline` reads it); above that is the cover.
  const start = Math.max(0, heads.findIndex(({ head }) => FRONT_MATTER_END.has(canonicalizeHeading(head))));
  let last: number[] = [];
  // Whether a heading set apart has moved the numbering.
  let set = false;
  // Round 6 (C-6b): the face (font and size) of the set-apart heading that last moved the numbering.
  let setFace: string | null = null;
  let inReferences = false;
  for (const { line, head } of heads.slice(start)) {
    // Round 7 (C-7a): a sub-heading among a gutter's line numbers carries no section number.
    if (gutter.has(line)) continue;
    const numbered = sectionNumberOf(head);
    if (!numbered) {
      inReferences = REFERENCES_HEADING.test(head.replace(GLYPH_LEAD, "").trim());
      continue;
    }
    const apart = isSetApart(line, body);
    // C P12-74 (R2, B P12-73 M1): a numbered line in the body's own face and size that goes on from a sentence the line
    // above did not finish is the middle of a paragraph ("... charged at" over "4 A g-1 and then held ..."), not a
    // heading. Unless the line above is itself a heading candidate: stacked numbered headings in plain fixtures
    // ("5 Methods" over "5.1 Cell assembly", both in the body's face) are headings.
    const at = placeOf.get(line) ?? 0;
    if (
      !apart &&
      line.font === body.font &&
      followsOpenProse(lines, at, pitch, body, furniture) &&
      candidateOf(lines[at - 1], body) === null
    ) {
      out.add(lineKey(line));
      continue;
    }
    // Round 5 (C-5b, A4 N4): ...nor a numbered line that stands after a label word ("... as shown in Fig." over "7. In
    // contrast, ..."): the number is the figure's, cut off at the line's end; nor the first line of a numbered
    // paragraph that runs on to a second full line holding a sentence's end.
    if (!apart && line.font === body.font && (followsLabelWord(lines, at, pitch, body, furniture) || opensParagraph(lines, at, pitch, body))) {
      out.add(lineKey(line));
      continue;
    }
    // Round 7 (C-7a, ruling 29): ...nor the first line of a numbered list item whose face is the one its own lines go on in.
    if (opensListItem(lines, at, pitch, body, setApart)) {
      out.add(lineKey(line));
      continue;
    }
    if (inReferences) {
      // A numbered line in the body's face is an entry, unless its words are a plain heading naming a part (a
      // journal that prints its Methods after the references, numbered: "5 Methods"): that ends the list.
      if (!apart && !namesAPart(head)) {
        out.add(lineKey(line));
        continue;
      }
      inReferences = false;
    }
    const parts = numberParts(numbered[1]);
    const continues = numbersAfter(parts, last);
    // Round 6 (C-6b, A5 D2, ruling 27): a set-apart heading that goes back is also taken when it is set in a face of its own, not
    // the one that moved the numbering so far: a book's preface numbers its notes 1 to 6 in one face and its chapter starts again at
    // "1.1" in another, so the chapter's "1.4.3" and "1.4.4" are headings, not entries gone back. Only a sub-section number (it has a point
    // in it) that is before the last one (not a second copy of the same number), whose words open with a capital: a bare "1 \u03BCm ..." or a
    // running head's "1 8 0 ..." is never a restart.
    const faceOf = `${line.font}|${Math.round(line.size)}`;
    const newFace = apart && set && !continues && parts.length >= 2 && numbersAfter(last, parts) && /^\p{Lu}/u.test(numbered[2]) && setFace !== null && faceOf !== setFace;
    if (!continues && !(apart && !set) && !newFace) {
      out.add(lineKey(line));
      continue;
    }
    // A number far ahead is a heading, and leaves the numbering where it stood.
    if ((apart || !set) && (!continues || parts[0] <= (last[0] ?? 0) + NUMBER_REACH)) {
      last = parts;
      set = set || apart;
      if (apart) setFace = faceOf;
    }
    inReferences = REFERENCES_HEADING.test(numbered[2].trim());
  }
  return out;
}

/** The heading this line is, or nothing. */
export function headingOf(line: PdfLine, body: BodyStyle): string | null {
  const head = candidateOf(line, body);
  if (head === null || body.notHeadings?.has(lineKey(line))) return null;
  // Round 7 (C-7a, ruling 29): a sub-heading in a manuscript's line-number gutter is its words, not the line's number ("86 Effect of ...").
  if (body.gutter?.has(lineKey(line))) {
    const bare = head.replace(/^\d{1,4}\s+/, "");
    return bare.length > 0 ? bare : null;
  }
  return head;
}

// ── Line ends: the document's own words decide a hyphen (P9-09, cluster C) ──────
//
// A line that ends in a hyphen is either a word the page broke ("archi-" / "tecture") or a compound
// that happens to break at its own hyphen ("deposition-" / "rate-limiting"), and the line alone does
// not say which. The document does: a paper that writes "cross-sectional" whole elsewhere has it with
// its hyphen at a line's end too, one that writes "degradation" whole has "degra-" / "dation". The old
// rule dropped every hyphen and glued the halves: right four times in five on the one real paper of
// the set, and "deposition-rate-limiting" became "depositionrate-limiting".

/** A real hyphen: U+002D, U+2010, U+2011, the soft hyphen. An en or em dash at a line's end is
 *  punctuation, not a broken word, and keeps the space after it. */
const HYPHEN_END = /[-\u2010\u2011\u00AD]$/;

/** Prefixes English writes closed ("nanowire", "nonequilibrium"). Used only for a document that never
 *  hyphenates the prefix itself: the one place the rule trusts an English prior over the page's words. */
const CLOSED_PREFIXES = new Set([
  "nano", "micro", "macro", "meso", "poly", "mono", "multi", "inter", "intra", "electro", "chemo",
  "hetero", "homo", "semi", "ultra", "sub", "super", "hyper", "pseudo", "photo", "thermo", "non",
]);

/** What a document writes whole, in lower case: its words, its hyphenated compounds, and the
 *  prefixes it hyphenates. A piece the page broke at a line's end is none of them. */
export interface Vocabulary {
  words: ReadonlySet<string>;
  compounds: ReadonlySet<string>;
  prefixes: ReadonlySet<string>;
}

const wordForm = (token: string) => token.toLowerCase().replace(/\u00AD/g, "").replace(/[\u2010\u2011]/g, "-");

export function vocabularyOf(lines: readonly PdfLine[]): Vocabulary {
  const words = new Set<string>();
  const compounds = new Set<string>();
  const prefixes = new Set<string>();
  const broken = (line: PdfLine | undefined) => !!line && !line.block && HYPHEN_END.test(line.text.trimEnd());
  lines.forEach((line, i) => {
    if (line.block) return;
    const tokens = line.text.split(/\s+/).filter(Boolean);
    if (broken(line)) tokens.pop(); // the left piece of a word the page broke...
    if (broken(lines[i - 1])) tokens.shift(); // ...and its right piece
    for (const raw of tokens) {
      const token = wordForm(raw.replace(/^[^\p{L}\p{N}]+|[^\p{L}\p{N}]+$/gu, ""));
      // A hyphen left hanging inside a line ("nano- and microstructure") elides the second word; it
      // says nothing about whether the paper hyphenates "nano" before "wire", so it is no prefix.
      if (/^\p{L}+$/u.test(token)) {
        words.add(token);
      } else if (/^\p{L}+(?:-\p{L}+)+$/u.test(token)) {
        const parts = token.split("-");
        compounds.add(token);
        for (const part of parts) words.add(part);
        for (const part of parts.slice(0, -1)) prefixes.add(part);
      }
    }
  });
  return { words, compounds, prefixes };
}

/**
 * `current` ends in a hyphen and `next` is the line that follows it: the two joined, by the first of
 * these that applies. With no evidence in the document (a one-page upload has none) every word-based
 * step falls to "join", which is what the old rule did, so a short text cannot get worse.
 *
 *  1. a digit before and a digit after is a range: keep the hyphen ("10-20");
 *  2. the next line opens with a bracket, a symbol or a digit: keep it ("non-⟨003⟩||ND");
 *  3. "and" / "or" after it is a suspended hyphen, as printed: keep it, and the space ("intra- and");
 *  4. no letter before it: after a digit keep ("3-dimensional", "CO2-free"), after a bracket join ("(de)-");
 *  5. the right token holds a digit, steps from lower to upper case twice (a formula), or opens with a
 *     capital (a Title-Case compound): keep it ("Li-NixCoyMnzO2", "Lithium-Ion");
 *  6. the joined form occurs whole in the document: join; the hyphenated form does: keep;
 *  7. either half is not a word of the document: join (a fragment of a word);
 *  8. a closed prefix the document never hyphenates: join ("nano-" + "wire");
 *  9. else both halves are words of the paper and the joined form never occurs: keep, no space.
 */
function mend(current: string, next: string, vocab: Vocabulary): string {
  const left = current.slice(0, -1);
  const joined = `${left}${next}`;
  const kept = `${left}-${next}`;
  if (/\p{N}$/u.test(left) && /^\p{N}/u.test(next)) return kept;
  if (!/^\p{L}/u.test(next)) return kept;
  const right = /^\S+/.exec(next)?.[0].replace(/[^\p{L}\p{N}]+$/u, "") ?? "";
  if (/^(?:and|or|nor)$/i.test(right)) return `${left}- ${next}`;
  const leftWord = /\p{L}+$/u.exec(left)?.[0];
  if (!leftWord) return /\p{N}$/u.test(left) ? kept : joined;
  // Round 8 (C-8b): a printer never leaves one letter before a hyphen ("τ-" / "acquisition"): that letter is a symbol or a label, and the hyphen is the paper's.
  if (leftWord.length === 1 && /^\p{L}{2,}/u.test(next)) return kept;
  if (/\p{N}/u.test(right) || (right.match(/\p{Ll}\p{Lu}/gu) ?? []).length >= 2 || /^\p{Lu}/u.test(right)) return kept;
  const l = wordForm(leftWord);
  const whole = wordForm(right);
  const leftToken = wordForm(/[\p{L}\u2010\u2011-]+$/u.exec(left)?.[0] ?? leftWord).replace(/^-+/, "");
  if (vocab.words.has(leftToken + whole) || vocab.compounds.has(leftToken + whole)) return joined;
  if (vocab.compounds.has(`${leftToken}-${whole}`)) return kept;
  // Round 8 (C-8b): the next token is itself a chain of hyphenated parts ("nanofiltration-electrodialysis-reverse"): its first part is a word of its own, not the tail of the broken one, unless the joined form of the broken word with that first part is a word of the document.
  const chainHead = /^\p{L}+(?=-\p{L})/u.exec(right)?.[0];
  if (chainHead !== undefined && !vocab.words.has(leftToken + wordForm(chainHead))) return kept;
  const r = /^\p{L}+/u.exec(whole)?.[0] ?? "";
  if (!vocab.words.has(r) || !vocab.words.has(l)) return joined;
  return CLOSED_PREFIXES.has(l) && !vocab.prefixes.has(l) ? joined : kept;
}

/** A line the page cut inside a token, not between two words (P9-09, cluster H): a unit or a plane
 *  family at its slash or double bar ("mA/" + "cm2", "⟨110⟩||" + "ND"), a range or a compound at the
 *  paper's own minus sign, U+2212 ("20−" + "30", "LiOH−" + "KOH"). A slash or a minus that stands
 *  apart ("either A /" + "B", "a −" + "b") is a word of its own and keeps its space. */
const CUT_TOKEN_END = /(?:\S[/\u2212]|\|\|)$/;
/** A range cut at its dash: a digit, a hyphen or a dash, and a digit opening the next line ("20–" + "30"). */
const RANGE_DASH_END = /\p{N}[-\u2010\u2011\u2013\u2014]$/u;

/** Two lines of one paragraph, joined the way the page wrote them: a cut token with no space and its
 *  mark kept, a hyphen by the document's words, anything else with a space. */
function joinLines(current: string, next: string, vocab: Vocabulary): string {
  if (CUT_TOKEN_END.test(current) || (RANGE_DASH_END.test(current) && /^\p{N}/u.test(next))) return `${current}${next}`;
  if (HYPHEN_END.test(current)) return mend(current, next, vocab);
  return `${current} ${next}`;
}

/** The parts of one caption (its first line, then the lines under it), folded the same way. */
function foldLines(parts: readonly string[], vocab: Vocabulary): string {
  let folded = "";
  for (const part of parts) if (part) folded = folded ? joinLines(folded, part, vocab) : part;
  return folded;
}

// ── Stacked rows: an equation the page set over several tight lines (P9-09, cluster F) ──────────
//
// A fraction is set over three rows, centred, so every row is "indented" for the paragraph rule and opens a
// paragraph of its own: on the one real paper, eleven scraps, none a sentence. The rows of such a stack are
// short fragments set tighter than the page's leading (a fraction's bar needs no more room than its rows).
// Two or more of them in a run are lifted as one unnumbered block when the stack stands between sentences,
// and rejoin the sentence they interrupt when it goes on below them. This is the one exception to the cheap
// rule of §1h.41 (c): a single line of symbols stays prose, and so does one line of prose, however short.
//
// P9-13a: P9-08's fold takes a numerator set within 7.5pt above a text row INTO that row, as its first, raised run,
// and leaves the denominator, lowered more than a subscript is, a fragment row of its own. That is a fraction set
// around a text row all the same, and it is written `numerator / denominator` in the sentence, like the three rows
// of the sandwich. The lone fragment row of the same family (the numerator is somewhere else, or nowhere) joins the
// sentence it stands in, too, and never opens a paragraph.

/** A line `foldStacks` made out of rows the page set tighter than its leading: it carries on the sentence
 *  before it, wherever those rows stood. */
export interface FlowLine extends PdfLine {
  continues?: true;
}

/** A row of a stack is at most this many characters: a fragment of notation, not a line of prose. */
const STACK_ROW_MAX = 40;
/** Rows of a stack are at most this share of the leading apart. */
const STACK_TIGHT = 0.8;
/** The leading is read from gaps of at least this share of the body size: tighter rows do not pull it down. */
const LEADING_MIN_GAP = 0.6;
/** What a text row set between a numerator and a denominator opens with ("× 100, and the share of…"): the
 *  operator is what tells a fraction in a sentence from a label set above and below a prose row. */
const STACK_OPERATOR = /^[×=+÷−·∑Σ/]/;
/** A raised run of only digits, separators and signs is an exponent, a charge, a footnote or a citation number
 *  ("2", "2+", "−1", "3−5", "12"), not a numerator: a numerator carries a variable or a bracket. */
const MARK_ONLY = /^[\d\s,+\u2013\u2212-]+$/;

/** The paper's leading: the median gap between consecutive same-page lines that are at least 0.6 of the
 *  body size apart. 0 when there is nothing to measure. */
export function leadingOf(lines: readonly PdfLine[], body: { size: number }): number {
  const gaps: number[] = [];
  for (let i = 1; i < lines.length; i++) {
    if (lines[i - 1].page !== lines[i].page) continue;
    const gap = lines[i - 1].y - lines[i].y;
    if (gap >= body.size * LEADING_MIN_GAP) gaps.push(gap);
  }
  if (gaps.length === 0) return 0;
  gaps.sort((a, b) => a - b);
  return gaps[Math.floor(gaps.length / 2)];
}

/** Short, no word of four letters, a letter or a digit in it: a fragment of notation, not a line of prose. */
const isFragment = (text: string) => text.length <= STACK_ROW_MAX && !/\p{L}{4,}/u.test(text) && /[\p{L}\p{N}]/u.test(text);
const isStackRow = (line: PdfLine) => !line.block && isFragment(line.text);

/**
 * What `foldStacks` needs of a row and the line's text no longer says (P9-13a): how far the row reaches, and
 * whether it opens with a raised run, which is the fold's `raised`, with the line's words after it. The head
 * is read as `lineOf` reads a line, so it is written as the line writes it; nothing is before it for it to be
 * a citation of or an exponent on, and it is kept as the PDF has it.
 */
function withStackFacts(line: PdfLine, row: Row, ordered: PdfTextItem[]): PdfLine {
  const reachOf = (runs: PdfTextItem[]) => round(Math.max(...runs.map((run) => run.x + (run.width || 0))) - ordered[0].x);
  let end = 0;
  while (end < ordered.length && row.raised?.has(ordered[end])) end++;
  const head = end > 0 && end < ordered.length ? lineOf(line.page, row.y, ordered.slice(0, end), row.raised) : null;
  const rest = head ? lineOf(line.page, row.y, ordered.slice(end), row.raised) : null;
  return {
    ...line,
    reach: reachOf(ordered),
    ...(head && rest ? { head: { text: head.text, rest: rest.text, reach: reachOf(ordered.slice(0, end)) } } : {}),
    // P9-15: a row that could be a row of an equation island keeps its runs, for the writer of the island.
    ...(isFragment(line.text) ? { runs: ordered, ...(row.raised ? { raised: row.raised } : {}), ...(row.lowered ? { lowered: row.lowered } : {}) } : {}),
  };
}

/** The numerator a text row opens with, when it is one: a short raised fragment with a variable or a bracket in
 *  it, and an operator opening the words after it ("× 100, and the share of…"). */
function numeratorOf(line: PdfLine): NonNullable<PdfLine["head"]> | null {
  const head = line.head;
  if (line.block || !head || isFragment(line.text) || !isFragment(head.text) || MARK_ONLY.test(head.text)) return null;
  return STACK_OPERATOR.test(head.rest) ? head : null;
}

/** Whether the row below a text row stands under its numerator: their x-ranges meet. */
const meets = (text: PdfLine, head: { reach: number }, below: PdfLine) =>
  below.x <= text.x + head.reach && text.x <= below.x + (below.reach ?? 0);

/**
 * Two or more consecutive same-page rows, each a short fragment and each within 0.8 of the leading below
 * the one before, are a stack. Between sentences (the line before ends one, or the line after opens with a
 * capital) the rows become one block, `lift`ed through the caller's equation list: the rows stay rows, and
 * the reader lifts the block out of its paragraph. Inside a sentence (the line before is unfinished and the
 * line after opens in lower case) the rows are joined into it. A fragment row, a text row that opens with an
 * operator and a fragment row, all tight, are a fraction set inside a sentence: `numerator / denominator`
 * and the row's text, one line of that sentence. Anything else is left as the page set it.
 *
 * P9-13a: the same fraction after P9-08's fold took the numerator into the text row (a text row that opens
 * with a raised fragment, then an operator) has the denominator for the next row: a fragment row, tight below
 * it, whose x-range meets the numerator's. The two are written `numerator / denominator` ahead of the row's
 * words, one line of the sentence above, which is unfinished. And a lone fragment row, tight below an
 * unfinished row that opens with no such numerator, with a lower-case line after it, is a half of the same
 * family and joins the sentence where it stands.
 */
export function foldStacks(lines: readonly PdfLine[], leading: number, lift: (text: string, rows?: readonly PdfLine[]) => string | null): FlowLine[] {
  if (leading <= 0) return [...lines];
  const tight = (a: PdfLine, b: PdfLine) => a.page === b.page && a.y > b.y && a.y - b.y <= STACK_TIGHT * leading;
  const unfinished = (line: PdfLine | undefined): line is PdfLine => !!line && !line.block && !SENTENCE_END.test(line.text.trim());
  const out: FlowLine[] = [];
  for (let i = 0; i < lines.length; ) {
    const before = out[out.length - 1];
    let j = i;
    if (isStackRow(lines[i])) while (j + 1 < lines.length && isStackRow(lines[j + 1]) && tight(lines[j], lines[j + 1])) j++;
    if (j > i) {
      const rows = lines.slice(i, j + 1);
      const after = lines[j + 1]?.text.trim() ?? "";
      const last = rows[rows.length - 1];
      if (!unfinished(before) || /^\p{Lu}/u.test(after)) {
        // P9-15: a display island is written on one line, left to right, where it holds a stack or a limit;
        // any other island keeps its rows, top to bottom.
        const text = writeIsland(rows, leading) ?? rows.map((row) => row.text).join("\n");
        const lifted = lift(text, rows);
        if (lifted !== null) out.push({ ...rows[0], text: lifted, y: last.y, block: true });
      } else if (/^\p{Ll}/u.test(after)) {
        out.push({ ...rows[0], text: rows.map((row) => row.text).join(" "), x: before.x, y: last.y, continues: true });
      } else {
        out.push(...rows);
      }
      i = j + 1;
      continue;
    }
    const [numerator, row, denominator] = [lines[i], lines[i + 1], lines[i + 2]];
    if (
      unfinished(before) && isStackRow(numerator) && row && !row.block && !isStackRow(row) && STACK_OPERATOR.test(row.text) &&
      denominator && isStackRow(denominator) && tight(numerator, row) && tight(row, denominator)
    ) {
      out.push({ ...row, text: `${numerator.text} / ${denominator.text} ${row.text}`, x: before.x, y: denominator.y, continues: true });
      i += 3;
      continue;
    }
    // P9-13a: the numerator is the text row's first run (the fold took it in), the denominator the row after it.
    const raised = numeratorOf(lines[i]);
    if (unfinished(before) && raised && row && isStackRow(row) && tight(lines[i], row) && meets(lines[i], raised, row)) {
      out.push({ ...lines[i], text: `${raised.text} / ${row.text} ${raised.rest}`, x: before.x, y: row.y, continues: true });
      i += 2;
      continue;
    }
    // P9-13a: a fragment row on its own, tight under the unfinished row it belongs to (no numerator above it).
    if (unfinished(before) && !before.head && isStackRow(lines[i]) && tight(before, lines[i]) && row && !row.block && /^\p{Ll}/u.test(row.text.trim())) {
      out.push({ ...lines[i], x: before.x, continues: true });
      i++;
      continue;
    }
    out.push(lines[i]);
    i++;
  }
  return out;
}

// ── A display island, written on one line (P9-15) ───────────────────────────────────────────────────
//
// The rows of a display island used to be written as the page stacks them, top to bottom, each row's runs left to
// right: a fraction read numerator, the line it belongs to, denominator ("I(ab) Q(ab) = × 100 m I(ab)"), which is
// no equation. It is written on one line now, left to right, the way the equation is read aloud.
//
// The island is cut into cells: the runs of each row, a new cell where two runs are more than 0.9 em apart. The base
// line is the text-size row that holds `=` (else the widest text-size row); its cells that stand on its baseline are
// the line's own text. Every cell above that baseline or below it (a row of its own, or a script the fold took into
// the base line and left a few points off it) is the material of a stack: the cells of one stretch of the line with
// no text of the line in it, an upper side and a lower side that meet in x, are written `upper / lower` where that
// stretch stands in the line. A side of several cells is parenthesised. A short script-size cell between the line and
// a text-size cell of its own side, near it, is a fraction inside the stack ("1" over "N": `1/N`). A short
// script-size cell below or above an operator run (Σ ∑ ∏ ∫ lim), over the operator's x-range, is its limit and is
// written right after it. An island with neither is left as the rows were.

/** Runs of a row more than this many ems of the island's text apart are cells of their own; nearer, they meet. */
const CELL_GAP_EM = 0.9;
/** A limit ("n", "n=1") or an inner numerator ("1") is at most this many characters. */
const SCRIPT_CELL_MAX = 3;
/** The rows of a stack, and a limit, stand within this many leadings of the line they belong to. */
const STACK_REACH = 1.2;
/** A run that is an operator: a sum, a product, an integral, a limit. Its limits are written right after it. */
const OPERATOR_RUN = /^(?:[∑Σ∏∫]|lim)$/;

/** The runs of one row that sit together, as the island's writer reads them. */
interface Cell {
  line: PdfLine;
  row: number;
  runs: PdfTextItem[];
  x0: number;
  x1: number;
  /** The baseline and the height of the cell's tallest run. */
  y: number;
  size: number;
  text: string;
  /** The limits that go right after the operator run at this index. */
  limits?: Map<number, string[]>;
}

/** A cell made of `runs` (all of a row's, or a part of them), or null when they hold nothing to read. */
function cellOf(line: PdfLine, row: number, runs: PdfTextItem[], whole = false): Cell | null {
  const seen = runs.filter((run) => run.str.trim());
  if (seen.length === 0) return null;
  const text = whole ? line.text : (lineOf(line.page, line.y, runs, line.raised, line.lowered)?.text ?? "");
  if (!text) return null;
  const tallest = seen.reduce((best, run) => (run.height > best.height ? run : best), seen[0]);
  return {
    line,
    row,
    runs,
    x0: Math.min(...seen.map((run) => run.x)),
    x1: Math.max(...seen.map((run) => run.x + (run.width || 0))),
    y: tallest.y,
    size: tallest.height,
    text,
  };
}

/** A script-size run set this many ems clear of the run before it, and off that run's baseline, is a cell of its own. */
const SCRIPT_APART_EM = 0.4;

/**
 * A row's cells, left to right: a new cell wherever the next run starts more than `gap` past the ones before it, and
 * before a script that stands apart (a numerator the fold took into a row it only half belongs to, as a raised run, is
 * set clear of the text beside it; an exponent or a subscript touches its base and is not).
 */
function cellsOf(line: PdfLine, row: number, gap: number): Cell[] {
  // A line made some other way than by `linesOfRow` has no runs: its text stands in for one.
  const alone: PdfTextItem = { str: line.text, height: line.size, width: line.reach ?? line.text.length * line.size * 0.5, fontName: line.font, x: line.x, y: line.y };
  const runs: PdfTextItem[] = line.runs ? [...line.runs] : [alone];
  const groups: PdfTextItem[][] = [];
  const tallest = Math.max(...runs.map((run) => run.height));
  let edge = Number.NEGATIVE_INFINITY;
  let previous: PdfTextItem | undefined;
  for (const run of runs) {
    const visible = run.str.trim() !== "";
    const apart =
      visible && !!previous && run.height < SCRIPT_RATIO * tallest && Math.abs(run.y - previous.y) > SUPERSCRIPT_RISE && run.x - edge > SCRIPT_APART_EM * tallest;
    if (groups.length === 0 || run.x - edge > gap || apart) groups.push([run]);
    else groups[groups.length - 1].push(run);
    edge = Math.max(edge, run.x + (run.width || 0));
    if (visible) previous = run;
  }
  return groups.flatMap((group) => cellOf(line, row, group, groups.length === 1) ?? []);
}

/** Cells top to bottom, and left to right within one level (baselines within a line's tolerance of each other). */
function readingOrder(cells: readonly Cell[]): Cell[] {
  const levels: Cell[][] = [];
  for (const cell of [...cells].sort((a, b) => b.y - a.y)) {
    const level = levels[levels.length - 1];
    if (level && level[0].y - cell.y <= LINE_TOLERANCE) level.push(cell);
    else levels.push([cell]);
  }
  return levels.flatMap((level) => level.sort((a, b) => a.x0 - b.x0));
}

const gapBetween = (a: Cell, b: Cell) => Math.max(a.x0 - b.x1, b.x0 - a.x1);
const isOperatorFirst = (cell: Cell) => OPERATOR_RUN.test(cell.runs.find((run) => run.str.trim())?.str.trim() ?? "");

/**
 * The rows of a display island as one line, or null when it holds neither a stack nor a limit (a two-line equation,
 * a column of figures, rows that share no span) and is to keep its rows. `rows` run top to bottom, one page.
 */
export function writeIsland(rows: readonly PdfLine[], leading: number): string | null {
  const largest = Math.max(...rows.map((row) => row.size));
  const small = (size: number) => size < SCRIPT_RATIO * largest;
  const near = CELL_GAP_EM * largest;

  // The base line: the text-size row that holds `=`; with none, the widest text-size row. Two rows that hold `=`
  // are an equation over several lines, not a fraction, and a block with no letter and no `=` a column of figures.
  const sized = rows.map((_, i) => i).filter((i) => !small(rows[i].size));
  const holding = sized.filter((i) => rows[i].text.includes("="));
  if (holding.length > 1 || (holding.length === 0 && !rows.some((row) => /\p{L}/u.test(row.text)))) return null;
  const width = (row: PdfLine) => row.reach ?? row.text.length;
  const base = holding[0] ?? sized.reduce((best, i) => (width(rows[i]) > width(rows[best]) ? i : best));
  const baseY = rows[base].y;
  const sideOf = (cell: Cell): "above" | "below" | "line" => {
    if (cell.row !== base) return cell.row < base ? "above" : "below";
    return cell.y > baseY + LINE_TOLERANCE ? "above" : cell.y < baseY - LINE_TOLERANCE ? "below" : "line";
  };

  let cells = rows.flatMap((row, i) => cellsOf(row, i, near));
  const textOf = (cell: Cell): string => {
    if (!cell.limits) return cell.text;
    let out = "";
    let from = 0;
    const add = (runs: PdfTextItem[]) => {
      const text = lineOf(cell.line.page, cell.y, runs, cell.line.raised, cell.line.lowered)?.text ?? "";
      out = out && text ? `${out} ${text}` : out || text;
    };
    for (const k of [...cell.limits.keys()].sort((a, b) => a - b)) {
      add(cell.runs.slice(from, k + 1));
      out += (cell.limits.get(k) ?? []).join(" ");
      from = k + 1;
    }
    add(cell.runs.slice(from));
    return out;
  };

  // A limit: a short script-size cell under or over an operator run, over the run's x-range, goes right after it.
  let limits = 0;
  for (const op of [...cells]) {
    for (let k = 0; k < op.runs.length; k++) {
      const run = op.runs[k];
      if (!OPERATOR_RUN.test(run.str.trim())) continue;
      const found = [-1, 1].flatMap((direction) => {
        let nearest: Cell | undefined;
        for (const cell of cells) {
          const rise = cell.y - run.y;
          if (cell === op || !small(cell.size) || cell.text.trim().length > SCRIPT_CELL_MAX) continue;
          if (Math.sign(rise) !== direction || Math.abs(rise) <= SUPERSCRIPT_RISE || Math.abs(rise) > STACK_REACH * leading) continue;
          if (cell.x0 > run.x + (run.width || 0) || cell.x1 < run.x) continue;
          if (!nearest || Math.abs(rise) < Math.abs(nearest.y - run.y)) nearest = cell;
        }
        return nearest ? [nearest] : [];
      });
      if (found.length === 0) continue;
      (op.limits ??= new Map()).set(k, found.map((cell) => cell.text));
      cells = cells.filter((cell) => !found.includes(cell));
      limits += found.length;
    }
  }

  // A fraction inside a side: a short script-size cell between the base line and a text-size cell of its own side,
  // within a cell gap of it, is set over (or under) that cell: "1" over "N" is `1/N`. A cell that opens with an
  // operator is not the one: the sign stands beside the fraction, not under it.
  for (const side of ["above", "below"] as const) {
    for (const inner of cells.filter((c) => sideOf(c) === side && small(c.size) && c.text.trim().length <= SCRIPT_CELL_MAX && !c.limits)) {
      let other: Cell | undefined;
      let best = near;
      for (const cell of cells) {
        if (cell === inner || sideOf(cell) !== side || small(cell.size) || isOperatorFirst(cell)) continue;
        const farther = side === "below" ? cell.y < inner.y - SUPERSCRIPT_RISE : cell.y > inner.y + SUPERSCRIPT_RISE;
        const gap = gapBetween(inner, cell);
        if (farther && gap <= best) [best, other] = [gap, cell];
      }
      if (!other) continue;
      const joined: Cell = {
        ...other,
        runs: [],
        x0: Math.min(inner.x0, other.x0),
        x1: Math.max(inner.x1, other.x1),
        text: side === "below" ? `${inner.text}/${textOf(other)}` : `${textOf(other)}/${inner.text}`,
        limits: undefined,
      };
      cells = cells.flatMap((cell) => (cell === other ? [joined] : cell === inner ? [] : [cell]));
    }
  }

  // The stretches of the line with none of the line's own text in them hold the stacks.
  const own = cells.filter((cell) => sideOf(cell) === "line");
  const ownRuns = own.flatMap((cell) => cell.runs.filter((run) => run.str.trim()));
  const clusters: Cell[][] = [];
  let edge = Number.NEGATIVE_INFINITY;
  const material = cells.filter((c) => sideOf(c) !== "line" && Math.abs(c.y - baseY) <= STACK_REACH * leading);
  for (const cell of material.sort((a, b) => a.x0 - b.x0)) {
    const apart = ownRuns.some((run) => run.x >= edge && run.x + (run.width || 0) <= cell.x0);
    if (clusters.length > 0 && !apart) {
      clusters[clusters.length - 1].push(cell);
      edge = Math.max(edge, cell.x1);
    } else {
      clusters.push([cell]);
      edge = cell.x1;
    }
  }
  const stacks = clusters.filter((cluster) => {
    const above = cluster.filter((c) => sideOf(c) === "above");
    const below = cluster.filter((c) => sideOf(c) === "below");
    return above.some((a) => below.some((b) => gapBetween(a, b) <= near));
  });
  if (stacks.length === 0 && limits === 0) return null;

  const sideText = (cluster: Cell[], which: "above" | "below") => {
    const group = readingOrder(cluster.filter((c) => sideOf(c) === which));
    const text = group.map(textOf).join(" ");
    return group.length > 1 ? `(${text})` : text;
  };
  const at = stacks.map((stack) => (Math.min(...stack.map((c) => c.x0)) + Math.max(...stack.map((c) => c.x1))) / 2);
  // The line's own cells stand either side of each stack; a stack that falls between two runs of one cell cuts it.
  const pieces = own.flatMap((cell) =>
    at.reduce<Cell[]>(
      (parts, cx) =>
        parts.flatMap((part) => {
          if (part.limits) return [part];
          const left = part.runs.filter((run) => run.x + (run.width || 0) / 2 < cx);
          const a = cellOf(part.line, part.row, left);
          const b = cellOf(part.line, part.row, part.runs.filter((run) => !left.includes(run)));
          return a && b ? [a, b] : [part];
        }),
      [cell],
    ),
  );
  const flow = [
    ...pieces.map((piece) => ({ at: (piece.x0 + piece.x1) / 2, text: textOf(piece) })),
    ...stacks.map((stack, k) => ({ at: at[k], text: `${sideText(stack, "above")} / ${sideText(stack, "below")}` })),
  ].sort((a, b) => a.at - b.at);
  // Whatever has no partner across the line stays after it, as the rows had it.
  const stacked = new Set(stacks.flat());
  const rest = cells.filter((c) => sideOf(c) !== "line" && !stacked.has(c)).sort((a, b) => a.row - b.row || a.x0 - b.x0);
  return [...flow.map((part) => part.text), ...rest.map(textOf)].filter(Boolean).join(" ");
}

/** A sentence ends at one of these, and a closing quote or bracket after it still ends it. */
const SENTENCE_END = /[.!?:;]["')\]”’]*$/;
/** A sentence that a page break may not cut (P10-33): a full stop, a question or an exclamation, with a closing
 *  quote or bracket after it. A colon or a semicolon at a page's foot leads on to the next page's line. */
const PAGE_END = /[.!?]["')\]”’]*$/;
/** ...but not when the full stop closes an abbreviation (P10-37): "et al.", "e.g.", "i.e.", "Fig.", "Eq.", "Ref.", or a
 *  single capital initial ("J."). What follows is the rest of the same sentence, so the block on the next page goes on. */
const ABBREVIATION_END = /(?:^|[\s(\[])(?:[Ee]t\s+al|e\.g|i\.e|[Ff]ig|[Ee]q|[Rr]ef|\p{Lu})\.["')\]”’]*$/u;
/** A line that opens a heading or a list item (P10-42): a bullet, "1." or "2)", "iv.", "a)" / "(A)"-style letter marker, a
 *  numbered heading ("3.2 Annealing"), or a line set in capitals alone ("MATERIALS AND METHODS"). It starts a block of its
 *  own, so a cut sentence above it is not carried on into it. */
const HEADING_OR_LIST_OPENER =
  /^(?:[•▪◦‣●■–—*-]\s|(?:\d{1,2}|[ivx]{1,4})[.)]\s|\p{L}\)\s|[IVX]{2,4}\)\s|\d+(?:\.\d+)+\.?\s+\p{Lu}\p{Ll}{2,}|\p{Lu}[\p{Lu}\d-]+(?:\s+[\p{Lu}\d&,:-]+)+$)/u;

/**
 * P10-33 (BACKLOG-84), widened by P10-42 (X-A9): whether the block on the next page carries the paragraph `current`
 * began on. It does when `current` stops short of a sentence's end (no `. ? !`, a closing quote or bracket allowed,
 * an abbreviation's stop not counted), whatever the block opens with (a technique's name, a symbol, a number, a
 * capital), unless that line opens a heading or a list item. Two paragraphs that happen to meet at a page break (the
 * foot of one, the head of the next) stay two: the first ends its sentence.
 */
function continuesAcrossPage(current: string, next: string): boolean {
  const before = current.trim();
  return (!PAGE_END.test(before) || ABBREVIATION_END.test(before)) && !HEADING_OR_LIST_OPENER.test(next.trim());
}
/** A run of one or two characters (a figure's axis letter) is no unfinished sentence for a float to interrupt. */
const BARE_LABEL_CHARS = 2;
/** A gap this many line pitches high is a float's, not a paragraph's (a real paragraph gap is 1.5-2). */
const FLOAT_GAP_PITCHES = 3;

// Round 9 (C-9b, ruling 39): what keeps the paragraph join from gluing a table, an equation row, a heading or a column's fragment into prose.
/** The size most of a line's characters are set in (a drop cap or one tall symbol does not set it). */
const sizeOfLine = (line: PdfLine): number => line.titleSize ?? line.size;
/** Two lines set in sizes this far apart (the larger over the smaller) are not one run of prose: a table's or a figure's text, a footnote, an equation row. */
const SIZE_JUMP_RATIO = 1.25;
/** Whether two sizes are this far apart (the larger over the smaller; a hair under the ratio, so 10 over 8 counts). */
const sizesApart = (a: number, b: number): boolean => Math.max(a, b) > Math.min(a, b) * (SIZE_JUMP_RATIO - 1e-6);
/** A gap of this many ems before a row's last run is a table's column gap or an equation's number at the margin; a justified word space is under one em. */
const TABLE_GAP_EMS = 3;
/** A gutter between two columns read as one row: more than this many ems before the last run. Under it is a word space. */
const GUTTER_EMS = 1.2;
/** Round 10 (C-10b, ruling 44): a line that reaches this share of the full measure (the measure of its own size) or more is a full line of prose (a justified line of a Methods paragraph, a patent's claim), not a table's row or a label. */
const FULL_LINE_SHARE = 0.8;
/** ...measured against the lines of its own column (same page, same left edge to within this many points, same size) when this many of them stand in the run. */
const COLUMN_EDGE_STEP = 8;
/** A justified or formula-carrying line of prose has a gap of at most this many ems before its last run; a table's cells stand further apart. */
const PROSE_GAP_EMS = 8;
/** A column of prose reaches at least this share of the run's widest measure. */
const COLUMN_OF_MEASURE_SHARE = 0.5;
/** Two columns' cells read as one row: a word cut at the end of a cell ("post- Pristine"), with a capital after it. Prose has no such word inside a line. */
const MID_LINE_CELL_CUT = /\p{Ll}{2,}- \p{Lu}/u;
/** A row that reaches less than this share of its column's measure, set smaller than the line under it by this much, is a raised fragment of the prose around it. */
const RAISED_FRAGMENT_SHARE = 0.5;
const RAISED_FRAGMENT_SIZE = 0.9;
const COLUMN_MEASURE_MIN_LINES = 6;
/** A line that reaches less than this share of the full measure is a paragraph's last line or a short label. */
const SHORT_LINE_SHARE = 0.7;
/** A gap of more than this many line pitches under a short line starts something new when a capital opens the line. */
const SHORT_LINE_GAP_PITCHES = 1.25;
/** A last run that is one short lower-case word ("ads", "ad") is an index the page left standing, not a cell. */
const STRAY_INDEX = /^\p{Ll}{1,4}$/u;
/** Prose, as a lead-in is: six words or more, most of them opening in lower case. */
const proseLike = (text: string): boolean => {
  const words = text.trim().split(/\s+/);
  return words.length >= 6 && words.filter((w) => /^\p{Ll}/u.test(w)).length >= words.length * 0.6;
};
/** A row of fewer characters than this is a fragment of notation (a charge, an index), not a line the rules about sizes, gaps and names apply to. */
const JOIN_FRAGMENT_CHARS = 8;
/** A row of charges and indices alone ("3 þ /4 þ", "2+ 2+ + +"): digits, spaces and signs (the PDF's own plus sign may come out as "þ"), at most seven characters that are not spaces, and a sign among them. */
const CHARGE_ROW = /^(?=(?:\s*\S){1,7}\s*$)(?=.*[þ+\u2212])[\d\s/þ+\u2212-]+$/u;
/** An equation's number at the margin: "(11)", "[3]". */
const EQUATION_NUMBER = /^[([]\d{1,3}[a-z]?[)\]]$/;
/** The exemption of a left edge that is not the page's (round 8) is for lines set in the body's size or larger: a line more than this share smaller is a table's or a figure's. */
const JOIN_BODY_SIZE_SLACK = 0.15;
/** A row that is all capitals, a part's or a section's name ("ASSOCIATED CONTENT"): two to eight words of capitals only (no digit, no bracket, no stop), eight letters or more.
 *  One word ("(SEM)", "STEM-EDX.") or a run of symbols and digits ("TSC 9%, (E) TSC 12%") is a continuation, not a name. */
const ALL_CAPS_ROW = /^(?=(?:\P{L}*\p{L}){8})\p{Lu}[\p{Lu}&'’-]*(?:\s+\p{Lu}[\p{Lu}&'’-]*){1,7}$/u;
/** A line that holds a word the page broke in its middle, followed by a lower-case word ("cost tar- lyte"): two columns' rows read as one. A suspended hyphen ("pre- and post-") is no such break. */
const MID_LINE_BROKEN_WORD = /\p{L}{2,}- (?!and\b|or\b|to\b|und\b|et\b|ou\b)\p{Ll}/u;

export interface JoinOptions {
  /** The document's own words; found from `lines` when the caller has no more than these. */
  vocab?: Vocabulary;
  /** The document's body size (odyStyle), when the caller knows it. */
  bodySize?: number;
}

/** Lines of prose, joined the way the page breaks them: a hyphen at a line's
 *  end is a broken word or a compound's own (the document's words say which), a
 *  change of rhythm or an indent starts a paragraph. */
export function joinProse(lines: readonly FlowLine[], options: JoinOptions = {}): string {
  const vocab = options.vocab ?? vocabularyOf(lines);
  const paragraphs: string[] = [];
  let current = "";
  let linesInCurrent = 0;
  let previous: PdfLine | null = null;
  const gaps = lines
    .map((line, i) => (i > 0 && lines[i - 1].page === line.page ? lines[i - 1].y - line.y : 0))
    .filter((gap) => gap > 0)
    .sort((a, b) => a - b);
  // The line pitch, not the average gap: a section with one paragraph break
  // in three lines has a median that IS the break, and then nothing breaks.
  const pitch = gaps.length > 0 ? gaps[Math.floor(gaps.length * 0.25)] : 0;
  // A page's usual left edge: the 10th percentile of its line starts, not the
  // leftmost one, so a margin label or one hanging line does not make every
  // other line read as indented. Under ten lines that is the minimum: too few
  // to tell an outlier from an edge. C P12-76 (M8): the page's own, not the
  // section's. A page set at another origin (its text starts at x = -26 where
  // the others' start at 40) is more than the tenth that sets the quantile when
  // taken over the whole section, and every line of every other page then read
  // as an indent and began a paragraph.
  const startsOf = new Map<number, number[]>();
  for (const l of lines) {
    const xs = startsOf.get(l.page);
    if (xs) xs.push(l.x);
    else startsOf.set(l.page, [l.x]);
  }
  const leftOf = new Map<number, number>();
  for (const [page, xs] of startsOf) {
    xs.sort((a, b) => a - b);
    leftOf.set(page, xs[Math.floor(LEFT_EDGE_QUANTILE * (xs.length - 1))]);
  }

  // Round 9 (C-9b, ruling 39): what the run's own prose looks like, read once. The size most lines are set in, and how far a full line reaches
  // to the right of its start (the 90th percentile of `reach`, so a few long lines of a table do not set it). Lines built by hand without
  // `reach` set no measure, and the rules that read it stay off.
  const sizeCounts = new Map<number, number>();
  const reaches: number[] = [];
  for (const l of lines) {
    if (l.block) continue;
    const s = Math.round(l.size * 2) / 2;
    sizeCounts.set(s, (sizeCounts.get(s) ?? 0) + 1);
    if (l.reach !== undefined && l.reach > 0) reaches.push(l.reach);
  }
  // The document's body size when the caller knows it (a section made mostly of one table would read its own small print as the body), else the section's own mode.
  let bodySize = options.bodySize ?? 0;
  let bodyCount = 0;
  if (bodySize === 0) for (const [s, n] of sizeCounts) if (n > bodyCount) [bodySize, bodyCount] = [s, n];
  reaches.sort((a, b) => a - b);
  const measure = reaches.length >= 8 ? reaches[Math.floor(reaches.length * 0.9)] : 0;
  // Round 10 (C-10b, ruling 44): the same, for the lines of one column and one size (small print stands in a column of its own, narrower than the page's
  // measure; a column beside a wide table is narrower than the table). A column is a page and a left edge (to the nearest few points).
  const columnKey = (l: PdfLine): string => `${l.page}|${Math.round(l.x / COLUMN_EDGE_STEP)}|${Math.round(l.size * 2) / 2}`;
  const reachesByColumn = new Map<string, number[]>();
  for (const l of lines) {
    if (l.block || l.reach === undefined || l.reach <= 0) continue;
    const key = columnKey(l);
    const known = reachesByColumn.get(key);
    if (known) known.push(l.reach);
    else reachesByColumn.set(key, [l.reach]);
  }
  for (const known of reachesByColumn.values()) known.sort((a, b) => a - b);
  const measureOfColumn = (l: PdfLine): number => {
    const known = reachesByColumn.get(columnKey(l));
    return known && known.length >= COLUMN_MEASURE_MIN_LINES ? known[Math.floor(known.length * 0.9)] : measure;
  };

  for (const line of lines) {
    if (line.block) {
      if (current.trim()) paragraphs.push(current.trim());
      paragraphs.push(line.text);
      current = "";
      linesInCurrent = 0;
      previous = line;
      continue;
    }
    const samePage = previous?.page === line.page;
    const gap = previous && samePage ? previous.y - line.y : 0;
    const bigGap = pitch > 0 && samePage && gap > pitch * 1.6;
    // P9-09 (cluster E): a gap of more than three pitches is a float the page left in the column (a
    // figure, a table, a box), not a paragraph, while the sentence above it is unfinished and the line
    // below goes on. P10-42 (X-A9): it goes on whatever it opens with (a capital too), unless it opens a
    // heading or a list item.
    // Round 10 (ruling 44): ...unless what stands above is a figure's lone letter (an axis label: one or two characters, the first row of its run), which no sentence of the prose is waiting on (an axis letter: "z", "J").
    const floatGap =
      bigGap && gap > pitch * FLOAT_GAP_PITCHES && current.trim() !== "" && !(linesInCurrent === 1 && current.trim().length <= BARE_LABEL_CHARS) && !SENTENCE_END.test(current.trim()) && !HEADING_OR_LIST_OPENER.test(line.text.trim());
    // Round 8 (C-8b, ruling 34): a line is no indent when it stands where the line above it stands (or, right under a paragraph's own indented first line,
    // at the edge the rest of the paragraph keeps) and opens nothing: the page's left edge is then a minority's (a box or a column at another origin, a
    // tenth of the page's lines or more), not this run's, and taking each of its lines for an indent cut the paragraph into single lines
    // ("gener-" / "ally" two paragraphs, the word left split). Up to ten lines on a page the edge is its minimum (too few to tell an outlier from an edge), as before.
    // Round 9 (C-9b, ruling 39): the second line of a table cell. The row above has a table's gap in it (a symbol, then its definition far right of it), and this line
    // stands under that last cell, a table gap right of the row's own left edge, in lower case, with no cell of its own (no table gap in it): it goes on from the row above, whatever the left edge says.
    const fullAbove =
      previous !== null &&
      previous.reach !== undefined &&
      measureOfColumn(previous) > 0 &&
      previous.reach >= measureOfColumn(previous) * FULL_LINE_SHARE &&
      // ...and a good part of the page's own measure: a table whose rows are all short is no column of prose
      previous.reach >= measure * COLUMN_OF_MEASURE_SHARE;
    const hangsUnderCell = (row: PdfLine): boolean =>
      previous !== null &&
      previous.page === row.page &&
      !previous.block &&
      previous.tail !== undefined &&
      previous.tail.gap >= previous.size * TABLE_GAP_EMS &&
      !STRAY_INDEX.test(previous.tail.text.trim()) &&
      // Round 10: a row that ends in an equation's number is an equation row, not a table's cell
      !EQUATION_NUMBER.test(previous.tail.text.trim()) &&
      (row.tail === undefined || row.tail.gap < row.size * TABLE_GAP_EMS) &&
      row.x >= previous.x + previous.size * TABLE_GAP_EMS &&
      Math.abs(previous.size - row.size) <= 0.5 &&
      /^\p{Ll}/u.test(row.text.trim());    const runsOnAtItsEdge = (row: PdfLine): boolean =>
      previous !== null &&
      previous.page === row.page &&
      (startsOf.get(row.page)?.length ?? 0) > 10 &&
      !previous.block &&
      !HEADING_OR_LIST_OPENER.test(row.text.trim()) &&
      // set in the same size (a footnote's smaller print under a prose line is another block), and an indented first line stands an indent's width (two ems) right of the lines under it, not a column away
      Math.abs(previous.size - row.size) <= 0.5 &&
      (Math.abs(previous.x - row.x) <= 2 || (previous.x > row.x && previous.x - row.x <= row.size * 2.5 && linesInCurrent === 1)) &&
      // ...and the sentence goes on: a hyphen cut the word (whatever the print's size: a reference list's or a Methods paragraph's small print still has its words cut at a line's end),
      // or the line above is a full prose line, no sentence ended on it, and this one opens in lower case (a table row, a list item ("(1)", "(ii1)"), a symbol key or a figure label opens another way and keeps its own paragraph).
      (HYPHEN_END.test(current) ||
        // Round 9: that second reading holds only in print as large as the run's own prose (a table's or a figure's text at an origin of its own is no body text; a pull quote set larger is still prose)
        // Round 10 (ruling 44): ...or the line above is a full line of the run's own measure (small print is prose too: Methods, a patent, a reference list; a table's or a figure's rows seldom fill the measure)
        ((bodySize === 0 || row.size >= bodySize * (1 - JOIN_BODY_SIZE_SLACK) || (fullAbove && !MID_LINE_CELL_CUT.test(previous.text))) &&
          previous.text.trim().length >= 30 &&
          !/[.:;?!]["')\]”’]*$/.test(current.trim()) &&
          /^\p{Ll}/u.test(row.text.trim())));
    // Round 9 (C-9b, ruling 39): a line that is not one run of prose with the line above it, whatever the left edge says. A bare fragment (a charge or an
    // index set on a row of its own: "+ +", "o 3") belongs to the sentence around it, whatever its size or gaps say, so no rule below applies to one.
    let setApart = false;
    const apart: Record<string, boolean> = {};
    // Round 10 (ruling 44): a row of a few characters ("+ +", "o 3", "3 þ /4 þ") is a fragment of notation, unless it carries an equation's number far right of it ("1 (11)": the stacked fraction's numerator and its number), which is an equation row.
    const isFragment = (row: PdfLine): boolean =>
      (row.text.trim().length < JOIN_FRAGMENT_CHARS || CHARGE_ROW.test(row.text.trim())) && !(row.tail !== undefined && row.tail.gap >= row.size * TABLE_GAP_EMS && EQUATION_NUMBER.test(row.tail.text.trim()));
    if (previous !== null && samePage && !previous.block && !isFragment(previous) && !isFragment(line)) {
      const plain = !previous.cap && !line.cap && !(previous as FlowLine).continues;
      const shortAbove = measure > 0 && previous.reach !== undefined && previous.reach < measure * SHORT_LINE_SHARE;
      // a lead-in set smaller than the prose under it (small capitals, "NICKEL OXIDE (NiO) is commonly used as the cathode material" / "for molten carbonate…"): prose that goes on in lower case
      const smallLeadIn = linesInCurrent === 1 && sizeOfLine(previous) < sizeOfLine(line) && proseLike(previous.text) && !SENTENCE_END.test(previous.text.trim()) && /^\p{Ll}/u.test(line.text.trim());
      // the far-off last run of a row is a table's cell, not a subscript left standing at the line's end ("ads").
      const cellGap = (row: PdfLine): boolean => row.tail !== undefined && row.tail.gap >= row.size * TABLE_GAP_EMS && !STRAY_INDEX.test(row.tail.text.trim());
      const wordCut = HYPHEN_END.test(current) && /^\p{Ll}/u.test(line.text.trim());
      // Round 10 (C-10b, ruling 44): prose that runs on. A full line of the run's measure, no sentence ended on it, the next an ordinary line pitch below it and opening in lower case (a Latin letter: a Greek one is a symbol's key): the line is prose
      // whatever sits beside it (another column's word, a justified line's wide gap, a formula's smaller or taller run), so the rules about sizes and gaps do not cut it.
      // ...or the row above is a raised fragment of that prose (a superscript's citation numbers, a charge: set smaller than this line and far shorter than the column's measure) standing under a line of the paragraph.
      const raisedFragment =
        linesInCurrent >= 2 && previous.reach !== undefined && measureOfColumn(line) > 0 && previous.reach < measureOfColumn(line) * RAISED_FRAGMENT_SHARE && previous.size < line.size * RAISED_FRAGMENT_SIZE;
      const proseRuns = (fullAbove || raisedFragment) && !previous.cap && !line.cap && !SENTENCE_END.test(current.trim()) && gap > 0 && !bigGap && /^[a-z]/.test(line.text.trim());
      apart.sizeJump = !proseRuns && plain && !smallLeadIn && sizesApart(previous.size, line.size) && sizesApart(sizeOfLine(previous), sizeOfLine(line));
      apart.tallRun = plain && shortAbove && sizesApart(previous.size, line.size);
      // ...but two rows that both have a table's gap in them are two rows of one table (a list of symbols and their meanings), whatever their width
      apart.cellAbove = !(proseRuns && !cellGap(line) && (previous.tail === undefined || previous.tail.gap < previous.size * PROSE_GAP_EMS)) && !wordCut && !hangsUnderCell(line) && cellGap(previous);
      apart.cellHere = !(proseRuns && !cellGap(previous)) && !wordCut && cellGap(line);
      apart.capsAbove = ALL_CAPS_ROW.test(previous.text.trim());
      apart.capsHere = ALL_CAPS_ROW.test(line.text.trim());
      apart.shortGap = shortAbove && pitch > 0 && gap > pitch * SHORT_LINE_GAP_PITCHES && /^\p{Lu}/u.test(line.text.trim()) && !HYPHEN_END.test(current);
      apart.gutter = HYPHEN_END.test(current) && line.tail !== undefined && line.tail.gap >= line.size * GUTTER_EMS && MID_LINE_BROKEN_WORD.test(line.text);
      setApart = Object.values(apart).some(Boolean);
    }
    const breaks =
      previous !== null &&
      !line.continues &&
      (setApart ||
        (bigGap && !floatGap) ||
        (samePage && line.x > (leftOf.get(line.page) ?? 0) + 6 && !runsOnAtItsEdge(line) && !hangsUnderCell(line)) ||
        previous?.block === true ||
        // Round 10: across a page break too, a table's or a footnote's small print does not run on into body text set in another size (Arif: a table's last cell, then the sentence it interrupted)
        (previous.page !== line.page &&
          !previous.block &&
          !previous.cap &&
          !line.cap &&
          previous.text.trim().length >= JOIN_FRAGMENT_CHARS &&
          line.text.trim().length >= JOIN_FRAGMENT_CHARS &&
          sizesApart(previous.size, line.size) &&
          sizesApart(sizeOfLine(previous), sizeOfLine(line))) ||
        (previous.page !== line.page && current.trim() !== "" && !continuesAcrossPage(current, line.text)));
    if (breaks && current.trim()) {
      paragraphs.push(current.trim());
      current = "";
      linesInCurrent = 0;
    }
    current = current ? joinLines(current, line.text, vocab) : line.text;
    linesInCurrent++;
    previous = line;
  }
  if (current.trim()) paragraphs.push(current.trim());
  return paragraphs.join("\n\n");
}

/**
 * A line that is a stamp, not a title: an arXiv identifier, a DOI, a URL.
 * arXiv's own stamp runs up the margin and never reaches here (`readPages`
 * drops sideways text); one set level and large still is not the title.
 * P0-03: the upload title used to come from the Python helper, which had this
 * guard; uploads are read here now. Same pattern as the upload route's own
 * `TITLE_STAMP_RE`.
 */
const STAMP = /^(?:arXiv:\d{4}\.\d{4,5}|10\.\d{4,9}\/|https?:\/\/)/i;

/** P12-64: the size a line is read at for the title: the size most of its characters are set in. */
const titleSizeOf = (line: PdfLine): number => line.titleSize ?? line.size;

/** P12-64: a row of one or two letters is a drop cap standing alone on its baseline, never a title. */
const CAP_ROW = /^\p{L}{1,2}$/u;

/** The first page's lines set larger than the body, in classes of one size (`TITLE_SIZE_JOIN`), the largest first. */
interface TitleClass {
  size: number;
  lines: PdfLine[];
  text: string;
  /** The class's words as `titleWords` reads them. */
  words: string[];
  /** Where its highest line stands on the page. */
  top: number;
}

/** P12-64: a word, for the title's comparisons: letters and digits, lower case, accents and ligatures folded. */
const titleWords = (text: string): string[] =>
  text.normalize("NFKD").replace(/\p{M}/gu, "").toLowerCase().match(/[\p{L}\p{N}]+/gu) ?? [];

function titleClassesOf(candidates: PdfLine[]): TitleClass[] {
  const anchors: number[] = [];
  for (const size of [...new Set(candidates.map(titleSizeOf))].sort((a, b) => b - a)) {
    if (anchors.length === 0 || size < anchors[anchors.length - 1] - TITLE_SIZE_JOIN) anchors.push(size);
  }
  const classes = anchors.map((size): TitleClass => ({ size, lines: [], text: "", words: [], top: -Infinity }));
  for (const line of candidates) {
    const at = anchors.findIndex((anchor) => titleSizeOf(line) >= anchor - TITLE_SIZE_JOIN);
    classes[at].lines.push(line);
    classes[at].top = Math.max(classes[at].top, line.y);
  }
  for (const cls of classes) {
    cls.text = cls.lines.map((line) => line.text).join(" ").replace(/\s+/g, " ").trim();
    cls.words = titleWords(cls.text);
  }
  return classes.filter((cls) => !cls.lines.every((line) => CAP_ROW.test(line.text.trim())));
}

/** P12-64: an embedded title is a witness only when it has at least this many words. */
const WITNESS_MIN_WORDS = 3;
/** …and the longest, in characters, a title field may be and still be read (a field that holds an abstract is no title). */
const WITNESS_MAX_CHARS = 300;
/** A file name, or the name an authoring tool gives a document it has no title for. */
const FILE_NAME_TITLE =
  /\.(?:pdf|docx?|dotx?|tex|dvi|ps|eps|rtf|odt|indd|pages|pptx?|xlsx?|html?|xml|txt|tmp)\b|^(?:microsoft\s+(?:word|powerpoint|excel)\b|untitled\b|powerpoint presentation\b)|^\S+$|_.*_/i;
/** A size class counts for the first page's words in an embedded title when this share of its words is in it… */
const WITNESS_INSIDE = 0.8;
/** …and at least this many words are. */
const WITNESS_MIN_MATCHES = 2;
/** A masthead stands over a title set at least this share of its own size; a smaller line below it is the authors'. */
const MASTHEAD_TITLE_RATIO = 0.7;
/** A masthead of fewer words than this, above a title block, is a name (a journal's), not a title. */
const MASTHEAD_MAX_WORDS = 3;
/** A line of a running head sits in this many of the first or last rows of a page, as `bandOf` counts them. */
const HEAD_ROWS = 3;

/** The words of an embedded title, or null when it is no witness: under three words, a file name, a stamp, too long. */
function witnessWords(raw: string): Set<string> | null {
  const text = raw.replace(/\s+/g, " ").trim();
  if (text.length > WITNESS_MAX_CHARS || STAMP.test(text) || FILE_NAME_TITLE.test(text)) return null;
  const words = titleWords(text);
  return words.length >= WITNESS_MIN_WORDS ? new Set(words) : null;
}

/** The words of the lines that stand in the first or last rows of the pages after the first, joined one string per
 *  line and with the pages that carry each: what a running head says. */
function runningHeads(lines: PdfLine[]): Map<string, Set<number>> {
  const rows = new Map<number, number[]>();
  for (const { page, y } of lines) {
    if (page === 1) continue;
    const row = Math.round(y / 3);
    const known = rows.get(page);
    if (!known) rows.set(page, [row]);
    else if (!known.includes(row)) known.push(row);
  }
  for (const known of rows.values()) known.sort((a, b) => b - a);
  const heads = new Map<string, Set<number>>();
  for (const line of lines) {
    const known = rows.get(line.page);
    if (!known || line.text.length > 120) continue;
    const at = known.indexOf(Math.round(line.y / 3));
    if (at >= HEAD_ROWS && at < known.length - HEAD_ROWS) continue;
    const words = titleWords(line.text).join(" ");
    if (words) heads.set(words, (heads.get(words) ?? new Set<number>()).add(line.page));
  }
  return heads;
}

/**
 * The paper's title: the largest words on its first page, above the body.
 *
 * P12-64 (rule 1): "largest" is by the size most of a line's characters are set in (`titleSize`), not by its
 * tallest run, so one oversized letter (a drop cap) no longer lifts the body line it stands on; and a row of
 * one or two letters that stands alone is a drop cap, not a title.
 *
 * P12-64 (rule 2): the first page's lines fall into classes of one size, and the PDF's own title (`embedded`: the
 * Info and XMP titles `readPages` found) is a witness to choose among them by. A witness counts when it has three
 * words or more and is not a file name, a stamp, or the journal's name; the class chosen is the one most of whose
 * words are in it (80%, and two at least), the most words in it winning, the larger size a tie. The title returned is
 * the page's own text, never the embedded string. With no witness, or none that matches, it is the largest class
 * that is not a masthead. A masthead is a class above a title block (a class of three words or more, set at 70% of
 * its size or more) that is a line the running heads repeat (a journal's name stands on every page), or is under three
 * words and matches no witness (a name, not a title). A paper whose masthead is neither, with no embedded title, still
 * reads its masthead. Within the class a witness chose, only the lines most of whose words are in the witness are the
 * title (an article-type label set at the title's size is not).
 */
function titleOf(lines: PdfLine[], body: { size: number }, embedded: readonly string[] = []): string | null {
  const first = lines.filter((line) => line.page === 1 && titleSizeOf(line) > body.size * 1.25 && !STAMP.test(line.text));
  const classes = titleClassesOf(first);
  if (classes.length === 0) return null;

  let heads: Map<string, Set<number>> | null = null;
  const pageCount = lines.reduce((n, line) => Math.max(n, line.page), 1);
  const repeated = (cls: TitleClass): boolean => {
    if (cls.words.length === 0) return false;
    heads ??= runningHeads(lines);
    const needle = ` ${cls.words.join(" ")} `;
    const pages = new Set<number>();
    for (const [head, on] of heads) if (` ${head} `.includes(needle)) for (const page of on) pages.add(page);
    return pages.size >= 2 && pages.size >= (pageCount - 1) * 0.4;
  };
  /** Whether a class of three words or more, below `cls` and not smaller than a title would be, is the title block. */
  const standsOver = (cls: TitleClass): boolean =>
    classes.some(
      (c) => c !== cls && c.top < cls.top && c.words.length >= MASTHEAD_MAX_WORDS && c.size >= cls.size * MASTHEAD_TITLE_RATIO && !repeated(c),
    );
  const isMasthead = (cls: TitleClass, witnessed: boolean): boolean =>
    standsOver(cls) && (repeated(cls) || (!witnessed && cls.words.length < MASTHEAD_MAX_WORDS));

  const matched = new Set<TitleClass>();
  let best: { cls: TitleClass; inside: number; witness: Set<string> } | null = null;
  for (const raw of embedded) {
    const witness = witnessWords(raw);
    if (!witness) continue;
    for (const cls of classes) {
      const inside = cls.words.filter((word) => witness.has(word)).length;
      if (inside < WITNESS_MIN_MATCHES || inside < cls.words.length * WITNESS_INSIDE) continue;
      matched.add(cls);
      // A witness that names a masthead is the journal's name, not the paper's.
      if (isMasthead(cls, true)) continue;
      if (!best || inside > best.inside) best = { cls, inside, witness };
    }
  }

  if (best) {
    // The class's own lines that are in the witness: an article-type label set at the title's size is not the title.
    const { cls, witness } = best;
    const inWitness = cls.lines.filter((line) => {
      const words = titleWords(line.text);
      const n = words.filter((word) => witness.has(word)).length;
      return n > 0 && n >= words.length / 2;
    });
    const text = (inWitness.length > 0 ? inWitness : cls.lines).map((line) => line.text).join(" ").replace(/\s+/g, " ").trim();
    return text.length >= 6 ? text : null;
  }
  const chosen = classes.find((cls) => !isMasthead(cls, matched.has(cls))) ?? classes[0];
  return chosen.text.length >= 6 ? chosen.text : null;
}

// ── The opening of a paper that names no abstract or introduction (P12-51, O6) ────────────────────────────
//
// The paper starts at its first named part, and the cover above it is cut. A paper that names neither
// (a journal that prints a summary paragraph and goes straight on, with no heading over its introduction)
// had no such part to start at: the cover stayed, every name and affiliation read as a heading of its own,
// and the introduction fell under the last of them. Its prose is found by its style instead: the first
// run of lines set in the body's size and face. What stands above the run is the cover, and the run is the
// paper's opening, which the first heading after it closes as a section with no heading of its own.

/** A line is in the body's style when it is set in the body's face within this many points of its size. */
const OPENING_SIZE_SLACK = 0.6;
/** The opening is a run of at least this many such lines: a name, a date or a note is not one. */
const OPENING_RUN_LINES = 3;
/** A line of this many characters or fewer, between the opening's lines, is a drop cap or a mark, not a break. */
const OPENING_MARK_MAX = 2;
/** The lines above the opening that are all headings, at least this many, are a paragraph set apart (a
 *  summary in another face), not a heading with prose under it. */
const COVER_HEADING_STACK = 3;

/**
 * Where the paper's opening starts, as an index into `lines`, or 0 when there is nothing to cut: no run of
 * body-style lines on the first page that has text, no cover above it, or a real heading standing directly
 * over it (then the prose belongs to that heading, and the paper is read as it always was). Furniture,
 * margin print and the dated box are not lines here, as they are not in the reading itself.
 */
function openingStart(
  lines: PdfLine[],
  body: { size: number; font: string },
  furniture: Set<string>,
  isMarginPrint: (line: PdfLine) => boolean,
): number {
  const dated = lines.map((line) => PUBLICATION_DATE.test(line.text.trim()));
  const live: number[] = [];
  lines.forEach((line, i) => {
    const inBox = dated[i] && (dated[i - 1] === true || dated[i + 1] === true);
    if (!isFurniture(line, furniture) && !isMarginPrint(line) && !inBox) live.push(i);
  });
  if (live.length === 0) return 0;
  const firstPage = lines[live[0]].page;
  // P12-70 (ruling §1h.444): a line is set in the body's size when its tallest run is, or when the only taller part is a
  // drop cap (one or two large letters, welded to the body-sized words of the first line) and the size most of its
  // characters are set in is the body's.
  const bodySized = (line: PdfLine): boolean =>
    Math.abs(line.size - body.size) <= OPENING_SIZE_SLACK ||
    (isDropCap(line, body) && Math.abs(titleSizeOf(line) - body.size) <= OPENING_SIZE_SLACK);
  const isProse = (i: number): boolean => {
    const line = lines[i];
    return (
      line.page === firstPage &&
      !line.block &&
      line.font === body.font &&
      bodySized(line) &&
      !captionOf(line) &&
      headingOf(line, body) === null
    );
  };
  let at = -1;
  for (let k = 0; k < live.length && lines[live[k]].page === firstPage; k++) {
    if (!isProse(live[k])) continue;
    let end = k;
    while (end + 1 < live.length && isProse(live[end + 1])) end++;
    if (end - k + 1 >= OPENING_RUN_LINES) {
      at = k;
      break;
    }
    k = end;
  }
  if (at < 0) return 0;
  // A drop cap sits between the first lines of the opening and the rest; the lines before it are the opening's.
  while (at > 0 && (isProse(live[at - 1]) || lines[live[at - 1]].text.trim().length <= OPENING_MARK_MAX)) at--;
  if (at === 0) return 0;
  const above = lines[live[at - 1]];
  // A numbered heading may wrap into a lowercase line in the same face. The
  // continuation is not itself a heading, but the prose still belongs below it.
  if (at >= 2) {
    const prior = lines[live[at - 2]];
    const priorHeading = headingOf(prior, body);
    if (priorHeading && sectionNumberOf(priorHeading) && above.font !== body.font && wrapsHeading(prior, above, above.text)) return 0;
  }
  if (headingOf(above, body) !== null) {
    let stack = 0;
    for (let k = at - 1; k >= 0 && headingOf(lines[live[k]], body) !== null; k--) stack++;
    if (stack < COVER_HEADING_STACK) return 0;
  }
  return live[at];
}

// ── Figure text (P12-51, O8) ─────────────────────────────────────────────────────────────────────────────
//
// A figure's panels are text in the PDF: panel letters, tick strings, axis labels. They arrive as lines of
// a few characters, and the outline read them as the paper's prose, as rows of their own when one has the
// shape of a heading ("5 Min"), and as an equation when they stand close enough to fold. The text next to a
// figure's caption that is nothing else is dropped: three or more lines in a row, each short, unpunctuated
// and either free of any word of four letters or set smaller than the body. P12-97 (R-B): a line set smaller than
// the body may be up to 60 characters; at the body's size the limit stays 25. P12-97 (R-A): the run is beside the
// caption when it stands within 8 body sizes of it or when only lines that are not body lines lie between them.

/** A line of figure text is at most this many characters. */
const PANEL_LINE_MAX = 25;
/** P12-97 (R-B): a line set smaller than the body (`SMALLER_THAN_BODY`) is figure text up to this many characters. An
 *  axis title, a legend entry or a panel title is set small in the figure's own face and runs to a line of a sentence;
 *  at 25 it was no panel line, and it cut the tick strings on either side of it into runs too short to be figure text.
 *  At the body's size the limit stays `PANEL_LINE_MAX`: a body line of 26 to 60 characters is a line of prose. */
const PANEL_SMALL_LINE_MAX = 60;
/** Fewer lines in a row than this are not figure text: the short last line of a paragraph is one. */
const PANEL_RUN_MIN = 3;
/** Figure text is "next to" a caption within this many body sizes of it on the page. */
const PANEL_REACH = 8;
/** A line is set smaller than the body below this share of its size. */
const SMALLER_THAN_BODY = 0.95;
/** P12-97 (R-A): a body line is set within this share of the body's size, in the body's measure... */
const BODY_LINE_SLACK = 0.05;
/** ...and is at least this many characters long: a paragraph's full line, not a label, a tick string or the short last
 *  line of a paragraph. The figure text of a tall figure stands beside its caption through lines that are not these. */
const BODY_LINE_MIN = 40;

function isPanelLine(line: PdfLine, body: { size: number }): boolean {
  const text = line.text.trim();
  const small = line.size < body.size * SMALLER_THAN_BODY;
  if (line.block || text.length === 0 || text.length > (small ? PANEL_SMALL_LINE_MAX : PANEL_LINE_MAX)) return false;
  if (SENTENCE_END.test(text) || captionOf(line) || equationOf(line)) return false;
  return !/\p{L}{4,}/u.test(text) || small;
}

/** Round 7 (C-7a, ruling 29): a number a plot's tick or a table's cell holds ("400", "-0.5", "1.0e3", ":50" the OCR joined to its colon, "10\u207B\u00B2"). */
const TICK_TOKEN = /^[-\u2212\u2013+:;~]?\(?\d[\d.,:;'~\u2070-\u2079\u207B\u00B2\u00B3\u00B9]*\)?%?$/;
/** Round 7 (C-7a): how many of the line's words are numbers, out of all its words (a lone mark is no word). */
function numberCount(line: PdfLine): { numeric: number; words: number } {
  const words = line.text.trim().split(/\s+/).filter((word) => /[\p{L}\p{N}]/u.test(word));
  return { numeric: words.filter((word) => TICK_TOKEN.test(word)).length, words: words.length };
}
/** Round 7 (C-7a): a plot's row of tick labels: two numbers or more and (nearly) nothing else. */
function isTickRow(line: PdfLine): boolean {
  const { numeric, words } = numberCount(line);
  return !line.block && numeric >= 2 && numeric >= words * 0.7;
}
/** Round 7 (C-7a): a row of a table's numbers: three numbers or more. */
function isNumberRow(line: PdfLine): boolean {
  return !line.block && numberCount(line).numeric >= 3;
}
/** Round 7 (C-7a): a label's most words / characters: "Temperature (\u00B0C)", "TWO THETA", "Zinc". */
const LABEL_WORDS_MAX = 6;
const LABEL_CHARS_MAX = 40;

/**
 * The indices into `read` of the lines that are figure text. `skipped` marks the lines the reading leaves
 * out anyway (furniture, margin print, the dated box); a caption and the lines it runs on to (the reading's
 * own `continuesCaption`) are the caption's and never figure text.
 */
function figureTextOf(
  read: PdfLine[],
  skipped: boolean[],
  body: { size: number; font: string },
  pitch: number,
  furniture: Set<string>,
): Set<number> {
  const captions: PdfLine[] = [];
  // Where each caption stands in `read`: its first line and the last line it runs on to.
  const spans: [number, number][] = [];
  const taken = new Set<number>();
  for (let i = 0; i < read.length; i++) {
    if (skipped[i] || !captionOf(read[i])) continue;
    captions.push(read[i]);
    taken.add(i);
    const first = i;
    const end = captionEnd(read, i, pitch, body, furniture);
    while (i < end) taken.add(++i);
    spans.push([first, i]);
  }
  const figure = new Set<number>();
  const near = pitch > 0 ? pitch : body.size * 1.2;
  /**
   * Round 7 (C-7a, ruling 29, A5 D4): the short labels a figure and a table print in their own words: an axis title ("TWO THETA",
   * "Temperature (\u00B0C)", "Cycle Number") under or beside a row of tick numbers, a table's column heads over rows of numbers ("Atom
   * Position x y"), and, in the stretch of a caption, a plot's one-word label ("Zinc") next to its figure text. Each is a short
   * unnumbered line that would be a heading but names no part of the paper (`canonicalizeHeading` finds a part's name: "Results", "Methods" stay).
   */
  const addLabels = (stretch: ReadonlySet<number>) => {
    for (let i = 0; i < read.length; i++) {
      const line = read[i];
      if (skipped[i] || figure.has(i) || taken.has(i) || line.block) continue;
      const text = line.text.trim();
      if (text.length > LABEL_CHARS_MAX || text.split(/\s+/).length > LABEL_WORDS_MAX || sectionNumberOf(text) !== null) continue;
      if (candidateOf(line, body) === null || canonicalizeHeading(text) !== "body") continue;
      // The last line of a heading that wraps ("layered oxides" under the title's two lines, over the authors' numbers) is the heading's.
      const above = read[i - 1];
      if (above && !skipped[i - 1] && candidateOf(above, body) !== null && wrapsHeading(above, line, text)) continue;
      // A neighbour counts when it stands over the label's own span (a column's tick row, a table's rows), not in the other column.
      const beside = (j: number, reachBy: number, over = true): PdfLine | null => {
        const other = read[j];
        if (!other || skipped[j] || taken.has(j) || other.page !== line.page || Math.abs(other.y - line.y) > near * reachBy) return null;
        return !over || (leftOf(other) < rightOf(line) && leftOf(line) < rightOf(other)) ? other : null;
      };
      const ticks = [beside(i - 1, 1.8), beside(i + 1, 1.8)].some((other) => other !== null && isTickRow(other));
      const first = beside(i + 1, 2.8);
      const second = first !== null && read[i + 2] && !skipped[i + 2] && read[i + 2].page === line.page && Math.abs(first.y - read[i + 2].y) <= near * 1.8 ? read[i + 2] : null;
      const columnHead = first !== null && first.y < line.y && second !== null && isNumberRow(first) && isNumberRow(second);
      const panelNeighbour = stretch.has(i) && [beside(i - 1, 4, false), beside(i + 1, 4, false)].some((other) => other !== null && isPanelLine(other, body));
      if (ticks || columnHead || panelNeighbour) figure.add(i);
    }
  };
  if (captions.length === 0) {
    addLabels(new Set());
    return figure;
  }
  const reach = body.size * PANEL_REACH;
  // P12-97 (R-A): the stretch of each caption: the lines of its page from its first line up, and from its last line
  // down, that no body line, no other caption and no page break cuts it off from. A figure is taller than the reach
  // (25 to 66 body sizes on the owner's papers), and what the reach left uncovered above its lowest 8 body sizes was
  // the figure's tick strings and panel words, read as the paper's paragraphs.
  const isBodyLine = (line: PdfLine): boolean =>
    Math.abs(line.size - body.size) <= body.size * BODY_LINE_SLACK && line.text.trim().length >= BODY_LINE_MIN;
  const stretch = new Set<number>();
  for (const [first, last] of spans) {
    const page = read[first].page;
    const walk = (from: number, step: 1 | -1) => {
      for (let j = from; j >= 0 && j < read.length && read[j].page === page; j += step) {
        if (skipped[j]) continue;
        if (taken.has(j) || isBodyLine(read[j])) break;
        stretch.add(j);
      }
    };
    walk(first - 1, -1);
    walk(last + 1, 1);
  }
  let run: number[] = [];
  const close = () => {
    if (run.length >= PANEL_RUN_MIN) {
      const page = read[run[0]].page;
      const beside =
        run.some((i) => stretch.has(i)) ||
        captions.some((c) => c.page === page && run.some((i) => Math.abs(c.y - read[i].y) <= reach));
      if (beside) for (const i of run) figure.add(i);
    }
    run = [];
  };
  for (let i = 0; i < read.length; i++) {
    if (skipped[i]) continue;
    if (taken.has(i) || !isPanelLine(read[i], body)) {
      close();
      continue;
    }
    if (run.length > 0 && read[run[0]].page !== read[i].page) close();
    run.push(i);
  }
  close();
  addLabels(stretch);
  return figure;
}

/**
 * P12-75 (B P12-73, M2): the whole heading names a part of the argument. A heading that is one of these, has no number and
 * no text of its own, only sub-headings under it, is the part's group row ("Methods" in a paper that numbers nothing).
 * Only the whole heading counts: a descriptive heading that holds one of the words is not a part name.
 */
const PART_NAME =
  /^(?:(?:online|extended)\s+)?(?:(?:materials?|experimental)\s+(?:and|&)\s+)?(?:methods?|methodology|experimental(?:\s+(?:section|procedures?|details?|methods?|part))?)$|^results(?:\s+(?:and|&)\s+discussions?)?$|^discussions?$|^conclusions?$|^introduction$/i;
/** P12-75: a sub-heading is smaller than its part's heading by more than this many points. */
const GROUP_STEP = 0.3;

/**
 * The whole reading: pages of text items in, a document out. `reason` is set
 * — and everything else left empty — when the PDF carries no text to read.
 * `prior` is the paper's usual column gutter, which a page too sparse to show
 * one of its own is read with; it is found from `pages` unless the caller has
 * it already.
 */
/**
 * 1-B2-01 (G2): a scan's OCR layer gets its own font object on every page (pdf.js names fonts by loaded object), so
 * "set in another face than the body" is true of every line on every page but one, and each paragraph-opening line
 * of a scan read as a heading. The reading is a scan's when fewer than a quarter of the characters are set in
 * fonts that more than one page uses (scans 0-6 %, born-digital papers 76-100 % in the owner's library). For a scan,
 * each page's dominant face among its body-size items is renamed to one shared id, so "the body's face" means the
 * same thing on every page. A born-digital paper is returned untouched.
 */
const SCAN_SHARED_FONT_SHARE = 0.25;
/** The sizes read as body size: within this share of the paper's heaviest size. */
const SCAN_BODY_WINDOW = 0.25;
const SCAN_BODY_FONT = "scan-body";

export function readAsScan(pages: readonly PdfPageText[]): boolean {
  const pagesOfFont = new Map<string, Set<number>>();
  const chars = new Map<string, number>();
  for (const page of pages) {
    for (const item of page.items) {
      const n = item.str.length;
      if (n === 0) continue;
      chars.set(item.fontName, (chars.get(item.fontName) ?? 0) + n);
      const seen = pagesOfFont.get(item.fontName) ?? new Set<number>();
      seen.add(page.page);
      pagesOfFont.set(item.fontName, seen);
    }
  }
  let total = 0;
  let shared = 0;
  for (const [font, n] of chars) {
    total += n;
    if ((pagesOfFont.get(font)?.size ?? 0) >= 2) shared += n;
  }
  // A paper of one page has no other page to share with: never a scan by this reading.
  return pages.length >= 2 && total > 0 && shared < total * SCAN_SHARED_FONT_SHARE;
}

export function withSharedBodyFont(pages: PdfPageText[]): PdfPageText[] {
  const bySize = new Map<number, number>();
  for (const page of pages) {
    for (const item of page.items) {
      const key = Math.round(item.height * 2) / 2;
      bySize.set(key, (bySize.get(key) ?? 0) + item.str.length);
    }
  }
  const body = [...bySize].sort((a, b) => b[1] - a[1])[0]?.[0];
  if (body === undefined) return pages;
  return pages.map((page) => {
    const byFont = new Map<string, number>();
    for (const item of page.items) {
      if (Math.abs(item.height - body) <= body * SCAN_BODY_WINDOW) {
        byFont.set(item.fontName, (byFont.get(item.fontName) ?? 0) + item.str.length);
      }
    }
    // A page with nothing near the paper's body size (a figure page, a plate) takes its own heaviest face.
    if (byFont.size === 0) for (const item of page.items) byFont.set(item.fontName, (byFont.get(item.fontName) ?? 0) + item.str.length);
    const dominant = [...byFont].sort((a, b) => b[1] - a[1])[0]?.[0];
    if (dominant === undefined) return page;
    return { ...page, items: page.items.map((item) => (item.fontName === dominant ? { ...item, fontName: SCAN_BODY_FONT } : item)) };
  });
}

/**
 * H-3 / H-4 (round 4), scans only: the printed hierarchy of a scan whose section titles are capitals ("ABSTRACT",
 * "THEORY OF ELECTROCRYSTALLIZATION", "APPLICATIONS") and whose subsection titles are mixed case. An unnumbered
 * mixed-case heading with a capitals heading somewhere before it AND somewhere after it is a sub-heading: level 2.
 * (After the last capitals heading nothing says where the part ends, so those stay as they were.) A level the heading already has is never changed.
 */
function nestScanHeadings(sections: OutlineSection[]): OutlineSection[] {
  // Capitals: at least 85 % of the letters are upper case ("IV. PROPERTIES OF MgO/Au" is a capitals title with a formula in it).
  const capitals = (s: OutlineSection) => {
    if (!s.heading || sectionNumberOf(s.heading) !== null) return false;
    // A title, not a running head or a figure's label: after a roman lead ("IV.") no digit and no full stop.
    const words = s.heading.replace(/^[IVX]+\.\s+/, "").replace(/\s*\[[^\]]*\]\s*$/, "");
    // A roman-numbered title ("V. PROPERTIES OF MgO/Ag and MgO/Ni") is a section title whatever its formula's case.
    if (/^[IVX]+\.\s/.test(s.heading) && /^\p{Lu}{3}/u.test(words)) return true;
    if (/[\d.]/.test(words)) return false;
    const upper = (words.match(/\p{Lu}/gu) ?? []).length;
    const lower = (words.match(/\p{Ll}/gu) ?? []).length;
    return upper >= 4 && upper >= (upper + lower) * 0.85;
  };
  const first = sections.findIndex(capitals);
  const last = sections.findLastIndex(capitals);
  const nest = (s: OutlineSection, i: number): OutlineSection => {
    if (s.level !== undefined || !s.heading || sectionNumberOf(s.heading) !== null) return s;
    if (capitals(s)) return s;
    return i > first && i < last ? { ...s, level: 2 as const } : s;
  };
  return sections.map((s, i) => {
    if (!s.group) return nest(s, i);
    // An empty row is a group row only as a sub-heading between two capitals titles; anywhere else it is a stray, as it was.
    const nested = nest(s, i);
    if (nested.level === 2 && !capitals(s)) return nested;
    const rest = { ...nested };
    delete rest.group;
    return rest;
  });
}

export function buildOutline(rawPages: PdfPageText[], priorIn?: Gutter | null): PdfOutline {
  // 1-B2-01: a scan's page-local font ids are made comparable first.
  const scan = readAsScan(rawPages);
  const pages = scan ? withSharedBodyFont(rawPages) : rawPages;
  const prior = priorIn === undefined ? gutterPrior(pages) : priorIn;
  const drawn = pages.flatMap((page) => linesOfPageWith(page, prior));
  if (drawn.length === 0 || drawn.reduce((n, l) => n + l.text.length, 0) < 200) {
    return { pageCount: pages.length, reason: "no-text-layer" };
  }
  const body = bodyStyle(drawn);
  // P12-70 (§1h.445): the capital of a drop cap that spans several lines goes to the start of the paragraph's first line.
  const lines = groupSideBySideCaptions(placeDropCaps(drawn, body), linePitch(drawn));
  const furniture = furnitureOf(lines, pages.length, body);
  const title = titleOf(lines, body, pages[0]?.embeddedTitles);
  // P9-09: the paper's own words, read once from every line, decide each hyphen a line ends in.
  const vocab = vocabularyOf(lines);

  // A first page opens with names, affiliations and a preprint stamp — set
  // in their own sizes, so every one of them reads as a heading. The paper
  // starts at its first named part; anything above that is the cover.
  const scanPitch = linePitch(drawn);
  const firstNamed = lines.findIndex((line, i) => {
    const head = headingOf(line, body) ?? smallCapsHeadingOf(line, lines[i - 1], lines[i + 1], body, scanPitch, !scan);
    return head !== null && FRONT_MATTER_END.has(canonicalizeHeading(head));
  });
  const marginPrint = marginPrintOf(lines, body, furniture, scan);
  // P12-51 (O6): a paper that names neither starts at its opening, found by its style; what stands above
  // it is the cover. The opening is read as text before the first heading, a section with no heading.
  const start = firstNamed > 0 ? firstNamed : firstNamed < 0 ? openingStart(lines, body, furniture, marginPrint) : 0;
  // 2-B7-04: the cover lines that stand at the head of the right column after the first named part are margin print too.
  const overhang = firstNamed > 0 && !scan ? coverOverhangOf(lines, firstNamed, body, furniture) : new Set<PdfLine>();
  const notation = notationRowsOf(lines, body);
  // Round 4 (C-E): the rows of an equation's display that are not prose (numerators, brackets, the first line of a
  // two-line display) are the equation's: out of the prose and the headings, and inside its box.
  const absorbed = new Set<PdfLine>();
  const isMarginPrint = (line: PdfLine): boolean => marginPrint(line) || overhang.has(line) || notation.has(line) || absorbed.has(line);
  const read = start > 0 ? lines.slice(start) : lines;
  const leading = leadingOf(read, body);
  const wall = (line: PdfLine): boolean => isFurniture(line, furniture) || marginPrint(line) || overhang.has(line);
  const byPage = new Map<number, PdfLine[]>();
  for (const line of lines) byPage.set(line.page, [...(byPage.get(line.page) ?? []), line]);
  const bandContext: BandContext = { byPage, body, leading, wall, notation };
  const labelRows = new Set(lines.filter((line) => !line.block && ORPHAN_LABEL.test(line.text.trim()) && !wall(line) && !equationOf(line)));
  const isEquationRow = (line: PdfLine): boolean => labelRows.has(line) || equationOf(line) !== null;
  const bands = new Map<PdfLine, EquationBand | null>();
  const orphans = new Map<PdfLine, { number: string; text: string }>();
  for (const line of lines) {
    if (line.block || wall(line)) continue;
    const label = labelRows.has(line);
    if (!label && equationOf(line) === null) continue;
    const band = displayBandOf([line], bandContext, isEquationRow);
    if (label) {
      // A number standing alone at the right margin: the equation is the rows of the band beside it, when they hold a symbol.
      if (!band || band.rows.length === 0 || band.rows.length > 6 || !band.rows.some((row) => /[=\u2248\u2261\u221d]/.test(row.text))) continue;
      if (leftOf(line) < Math.max(...band.rows.map(rightOf)) - 6) continue;
      const text = [...band.rows].sort((a, b) => b.y - a.y || a.x - b.x).map((row) => row.text.trim()).join(" ").replace(/\s+/g, " ").trim();
      orphans.set(line, { number: `(${line.text.trim().replace(/[()\s]/g, "")})`, text });
    }
    bands.set(line, band);
    for (const row of band?.rows ?? []) absorbed.add(row);
  }
  const boxOf = (rows: readonly PdfLine[]): { page: number; box: [number, number, number, number] } | Record<string, never> => {
    const band = rows.length === 1 && bands.has(rows[0]) ? bands.get(rows[0]) : displayBandOf(rows, bandContext, isEquationRow);
    return band ? { page: band.page, box: band.box } : {};
  };

  const sections: OutlineSection[] = [];
  const figureCaptions: OutlineCaption[] = [];
  const equations: OutlineEquation[] = [];
  let heading: string | null = null;
  let canonical = "body";
  let page = (firstNamed < 0 && start > 0 ? read[0]?.page : undefined) ?? pages[0]?.page ?? 1;
  let held: PdfLine[] = [];
  // P12-51 (O5): the first end-matter heading closes the argument (`tail`); what the lines under a heading
  // are is read by what the heading names (`tailPartOf`), and they are read (`reading`) or not. P12-62: the
  // first end-matter heading is named the same way, as a note, the references or an appendix. `resumed`: the
  // current stretch is a part of the argument, whose sub-headings are read; `opensTail`: the heading that
  // closed the argument, which stays closed when a wrapped second line joins it (and is named again by the
  // joined words); `appendix`: an appendix has begun (P12-62: the first end-matter heading may be one), and
  // no heading after it opens a part of the argument again.
  let tail = false;
  let reading = true;
  let resumed = false;
  let opensTail = false;
  let appendix = false;
  // Ruling 32 (round 7): the lines under the references heading, kept apart from the sections (`referenceEntriesOf`).
  let refs: { heading: string; page: number; size: number; lines: PdfLine[]; bare?: true } | null = null;
  let inRefs = false;
  // P12-75 (M2): the part an unnumbered, empty named heading opens ("Methods", then at once its first sub-heading): the
  // bucket it gives and the size its heading was set in. The unnumbered headings that follow it, set smaller, are its
  // sub-headings and take the bucket (as numbered ones take their parent's); a heading as large, a numbered one or one
  // that names a structural bucket (limitations, references, acknowledgments, supplementary, abstract) ends it.
  let group: { canonical: string; size: number } | null = null;
  let headingSize = 0;
  // H-5 (round 4): the heading now open is a run-in title (a scan's printed subsection title in front of its paragraph).
  let headingRunIn = false;

  // P7-18 (F3): every heading takes its place in the numbering, a heading with nothing under it
  // too ("2. RESULTS AND DISCUSSION" holds only its subsections and is no section), so "2.1 …"
  // takes `results` from a parent that is not in the output.
  const inherit = bucketInheritor();
  // P9-09 (cluster F): the paper's leading, against which rows set tighter are a stack (an equation's rows).
  const flush = () => {
    if (heading !== null) canonical = inherit(heading, canonical);
    const lifted = foldStacks(held, leading, (rows, source) => {
      // Round 9 (C-9c, ruling 40): the rows of a figure's labels (its ticks, its caption's opening, its axis and the title beside it) are no
      // equation, boxed or not: they are left out of the prose and of the equations.
      const verdict = { figure: false };
      const band = source && source.length > 0 ? displayBandOf(source, bandContext, isEquationRow, verdict) : null;
      if (verdict.figure) return null;
      equations.push({ text: rows, ...(band ? { page: band.page, box: band.box } : {}) });
      return blockMarker(equations.length - 1);
    });
    const text = joinProse(lifted, { vocab, bodySize: body.size });
    let level: 1 | 2 | undefined;
    // P12-75 (item 2, §1h.452): a heading whose own words are a part name starts a part, whatever its size; it is never
    // a sub-heading of the part before it ("Discussion" set smaller than an empty "Results" is not a results child).
    const partName = heading !== null && PART_NAME.test(heading.replace(GLYPH_LEAD, "").trim());
    if (heading === null || headingNumber(heading) !== null) {
      group = null;
    } else if (group !== null && !partName && !STRONG_BUCKETS.has(canonical) && headingSize < group.size - GROUP_STEP) {
      canonical = group.canonical;
      level = 2;
    } else {
      group = null;
      if (text.trim().length === 0 && reading && headingSize > 0 && partName) {
        group = { canonical, size: headingSize };
        level = 1;
      }
    }
    // H-5 (round 4): a run-in title under an ordinary heading is a sub-heading of it.
    if (headingRunIn && level === undefined && sections.some((section) => section.heading !== undefined)) level = 2;
    if (text.trim().length > 0) {
      sections.push({ heading: heading ?? undefined, canonical, page, text, ...(level === 2 ? { level } : {}) });
    } else if (heading !== null && reading && level === 1) {
      // P12-75: the group row, with no words. `dropStrayHeadings` keeps it only when a sub-heading with text follows.
      sections.push({ heading, canonical, page, text: "", level });
    } else if (scan && heading !== null && reading && sectionNumberOf(heading) === null) {
      // H-3 (round 4): on a scan, an unnumbered heading with nothing of its own under it ("Validation of the diagrams ...",
      // then at once its sub-heading) is written empty and marked `group`; `nestScanHeadings` gives it its level, and
      // `dropStrayHeadings` keeps it only when a heading follows it.
      sections.push({ heading, canonical, page, text: "", group: true });
    } else if (heading !== null && reading && headingNumber(heading) !== null) {
      // P10-04 (review 3.3): a numbered heading with nothing under it may be the paper's own group
      // heading ("2. RESULTS AND DISCUSSION", then "2.1 …"). Kept here with empty text; `dropStrayHeadings`
      // below keeps it if the next section's number is its child, and drops it (a stray) if not. Never one
      // whose text is not read (the references, the first end-matter heading).
      sections.push({ heading, canonical, page, text: "" });
    }
    held = [];
  };

  // The line pitch across the paper — the gap between consecutive lines of
  // one block — so a caption's second line can be told from the prose that
  // resumes under the figure by the space above it.
  const pitch = linePitch(read);
  // The Received / Revised / Accepted / Published box: two or more consecutive
  // lines that each open with one of those words and a date are the journal's
  // furniture, wherever they stand (on the owner's paper, inside the
  // Introduction). One such line is a sentence or a note, and stays.
  const dated = read.map((line) => PUBLICATION_DATE.test(line.text.trim()));
  const inDateBox = (i: number) => dated[i] && (dated[i - 1] === true || dated[i + 1] === true);
  // P12-51 (O8): the text of a figure's panels is the figure's, not a section's: out of the prose and never a heading.
  const skipped = read.map((line, i) => isFurniture(line, furniture) || isMarginPrint(line) || inDateBox(i));
  const figureText = figureTextOf(read, skipped, body, pitch, furniture);
  // P7-18 (F2): where the body's last numbered section stands. A heading that is end matter only
  // after the body ("Funding": some templates print it on page 1, under the abstract) ends the
  // argument only past this line; a paper with no numbered section has no such line, and there
  // those headings stay sections, as they were.
  let lastNumbered = -1;
  for (let i = read.length - 1; i >= 0 && lastNumbered < 0; i--) {
    const line = read[i];
    if (skipped[i] || figureText.has(i)) continue;
    const head = headingOf(line, body);
    // A numbered end-matter heading ("6. Funding", "7. Acknowledgements") is not the body's.
    if (head && sectionNumberOf(head) && !endsTheArgument(head, canonicalizeHeading(head), true)) lastNumbered = i;
  }
  let lastHeading: PdfLine | null = null;

  // Round 7 (C-7a, ruling 29): the paper's own title printed again on a later page (a journal's citation block, a cover sheet) is neither a
  // heading nor a paragraph: a line of the title's words, all of them and no other (a sub-heading that starts with most of the title's words
  // and goes on, or leaves one out, is a heading of its own).
  const titleText = title ? titleWords(title).join(" ") : "";
  const copiesTitle = (line: PdfLine): boolean =>
    titleText.split(" ").length >= 4 && line.page > 1 && !line.block && titleWords(line.text).join(" ") === titleText;

  for (let i = 0; i < read.length; i++) {
    const line = read[i];
    if (skipped[i] || figureText.has(i) || copiesTitle(line)) continue;
    const caption = captionAt(read, i, pitch, body, furniture, (j) => skipped[j] || figureText.has(j));
    if (caption) {
      // A caption belongs to the figure pool, not to the prose it interrupts.
      // It is as many lines as it was printed on: the lines under it at the
      // line pitch, in its own size, until the gap opens or the prose's size
      // returns. The old reading took the first line and stopped, and a
      // caption arrived as "Medical image analysis pipeline showing
      // preprocessing," — a clause with its sentence cut off.
      const end = captionEnd(read, i, pitch, body, furniture);
      const rest = read.slice(i + 1, end + 1).map((l) => l.text.trim());
      i = end;
      const full = foldLines([caption.caption ?? "", ...rest], vocab).replace(/\s+/g, " ").trim().slice(0, CAPTION_MAX);
      if (full.length > 0) figureCaptions.push({ ...caption, caption: full });
      continue;
    }
    // H-5 (round 4): a scan's paragraph that opens with a printed run-in title.
    const wrappedRunIn = scan && !skipped[i + 1] && !figureText.has(i + 1) ? wrappedRunInOf(line, read[i + 1]) : null;
    const runIn = scan ? (runInTitleOf(line.text) ?? wrappedRunIn) : null;
    let next = runIn?.title ?? headingOf(line, body) ?? smallCapsHeadingOf(line, read[i - 1], read[i + 1], body, pitch, !scan);
    // Round 8 (C-8c, ruling 35): the references heading by its words, where its size and face say nothing.
    const bare = next === null && runIn === null ? bareReferencesHeadingOf(read, i, (j) => skipped[j] || figureText.has(j)) : null;
    if (bare !== null) next = bare;
    if (next && !sectionNumberOf(next) && opensLowercase(next) && !(heading !== null && wrapsHeading(lastHeading, line, next))) next = null;
    // H-1 (round 4): on a scan, a row that reads as a piece of a sentence is prose, not a heading.
    if (next && scan && !runIn && !sectionNumberOf(next) && readsAsFragment(line, next, read[i - 1], read[i + 1], pitch, body) && !(heading !== null && wrapsHeading(lastHeading, line, next))) next = null;
    // A long, ordinary-size line in an alternate font immediately following
    // prose is usually a continuation with inline emphasis, not a heading.
    const previousProse = held.at(-1);
    if (next && !runIn && !sectionNumberOf(next) && next.length > 40 && line.size < body.size * HEADING_SIZE_RATIO && previousProse?.page === line.page && previousProse.font === body.font && previousProse.y > line.y && previousProse.y - line.y <= body.size * 1.35) next = null;
    // Round 6 (C-6b, A5 D2): nor is a long line set at the body's size, in a face of its own (a paragraph's italic opening words), that stands
    // directly under a heading set larger, that ends on a word no title ends on and goes on in the face below it: it is the text the heading heads. Taken as a heading it flushed the heading above it empty.
    if (next && !runIn && !sectionNumberOf(next) && next.length > 40 && line.size < body.size * HEADING_SIZE_RATIO && lastHeading !== null && lastHeading.page === line.page && lastHeading.size >= line.size * 1.1 && lastHeading.y > line.y && lastHeading.y - line.y <= body.size * 3.2 && FRAGMENT_END.test(next.trim()) && continuesInBodyFace(line, read[i + 1])) next = null;
    // Round 8 (C-8a, ruling 36): a line in the middle of a paragraph set in a face of its own, and a short line among a figure's labels, are not headings.
    if (next && !runIn && !sectionNumberOf(next) && (inParagraphRun(read, i, skipped, body) || standsAmongLabels(read, i, skipped, body, pitch))) next = null;
    if (next && !runIn && sectionNumberOf(next) && numberedSentenceInParagraph(read, i, body)) next = null;
    // Round 10 (C-10a, ruling 43): the paper ends where another article begins — a title set far larger than the body, on a later page,
    // with a list of authors under it — and what follows is that article's, not a section of this one.
    if (next && !runIn && line.page > 1 && line.size >= body.size * FOREIGN_TITLE_SIZE && startsAnotherArticle(read, i)) break;
    // Round 10 (C-10a): an author line of the article printed on this page ("S.PrimdahIandM.Mogensen*") is no heading; it and the lines up
    // to the Abstract heading that follows within three lines are that article's cover.
    if (next && !runIn && AUTHOR_LINE.test(next.trim())) {
      let found = -1;
      for (let j = i + 1; j <= i + 3 && j < read.length && found < 0; j++) {
        const head = headingOf(read[j], body) ?? smallCapsHeadingOf(read[j], read[j - 1], read[j + 1], body, pitch, !scan);
        if (head !== null && canonicalizeHeading(head) === "abstract") found = j;
      }
      if (found > 0) i = found - 1;
      lastHeading = null;
      continue;
    }
    // Round 10 (C-10a, ruling 43): an abstract ends where it ends — at the heading of the part that follows it, however the print set it.
    if (!next && !runIn && heading !== null && canonical === "abstract" && reading && !headingRunIn) {
      const end = abstractEndOf(line, held, read[i + 1], pitch, body.size);
      if (end === "heading") {
        next = line.text.trim();
      } else if (end === "plain") {
        flush();
        heading = null;
        canonical = "body";
        headingSize = 0;
        lastHeading = null;
        page = line.page;
      }
    }
    // A numbered heading can wrap onto a lowercase line in the same face.
    if (!next && heading !== null && sectionNumberOf(heading) && line.font !== body.font && wrapsHeading(lastHeading, line, line.text)) {
      heading = joinLines(heading, line.text.trim(), vocab);
      lastHeading = line;
      canonical = canonicalizeHeading(heading);
      continue;
    }
    if (next) {
      if (heading !== null && !runIn && bare === null && wrapsHeading(lastHeading, line, next)) {
        heading = joinLines(heading, next, vocab);
      } else {
        flush();
        heading = next;
        headingSize = line.size;
        headingRunIn = runIn !== null;
        page = line.page;
        opensTail = false;
      }
      lastHeading = runIn ? null : line;
      // H-5: what follows the title on its line is the paragraph's first words; nothing of the line is lost.
      // Round 6 (C-6b): a title that wrapped ends on the second line, which holds those words and is not read again.
      if (wrappedRunIn && runIn === wrappedRunIn) i++;
      if (runIn && runIn.rest.length > 0 && next === runIn.title) held.push({ ...(wrappedRunIn && runIn === wrappedRunIn ? read[i] : line), text: runIn.rest });
      canonical = canonicalizeHeading(heading);
      // The argument ends at the references, the acknowledgements or an
      // appendix, or at the end matter a journal prints after it (associated
      // content, author information, data availability, funding past the
      // body ...); what follows is apparatus. P12-51 (O5): the first of them
      // closes the argument and the outline reads on; a heading after it that
      // names an argument part or another end-matter part opens a section of
      // its own. P12-62: so does the first of them, as a note: a data
      // statement, the acknowledgements, a supporting-information line open
      // their sections and their text is read; the references, and an appendix
      // (the bulky apparatus), stay out as they do later.
      const ends = endsTheArgument(heading, canonical, lastNumbered >= 0 && i > lastNumbered);
      if (!tail && ends) {
        tail = true;
        opensTail = true;
      }
      if (tail) {
        // The heading that closed the argument ends it by definition, and is named like the ones after it.
        let part = tailPartOf(heading, canonical, opensTail || ends);
        if (part === "appendix") appendix = true;
        else if (part === "argument" && appendix) part = null;
        // Ruling 32: the list opens at the references heading and closes at any other part's heading, or at a numbered
        // or larger plain heading (a book's next chapter). A heading no bucket names inside it is a sub-heading label
        // ("Books", "Further reading") unless it reads as an entry (long, a comma, a year), which the page set as a heading.
        if (part === "out") {
          // Round 8 (C-8c, ruling 35): a line that holds the word but is not the heading (a contents page's "References 14") opens no list.
          if (!isReferencesHeading(heading)) {
            inRefs = false;
          } else {
            if (refs === null) refs = { heading, page: line.page, size: bare !== null ? Math.max(headingSize, body.size) : headingSize, lines: [], ...(bare !== null ? { bare: true as const } : {}) };
            else if (refs.lines.length === 0) refs.heading = heading;
            inRefs = true;
          }
        } else if (part !== null) {
          inRefs = false;
        } else if (inRefs && refs !== null) {
          const own = heading.trim().replace(GLYPH_LEAD, "").replace(SECTION_LEAD, "");
          const entryLike = own.split(/\s+/).length > PLAIN_HEADING_WORDS || own.includes(",") || PRINT_YEAR.test(own);
          // Round 9 (C-9c, ruling 40): a list found by its words alone, then a heading set well larger than the list (a title:
          // the next article of a bound volume, on the page the list ends) is no entry. The list is closed, and the text
          // under it is read, as it was before the list was found.
          if (refs.bare === true && headingSize > refs.size * NEW_ARTICLE_SIZE) {
            inRefs = false;
            reading = true;
            resumed = true;
            continue;
          }
          if (entryLike) refs.lines.push(line);
          else if (sectionNumberOf(heading) !== null || headingSize > refs.size * 1.05) inRefs = false;
        }
        if (part !== null) {
          reading = part === "note" || part === "argument";
          resumed = part === "argument";
        } else {
          reading = resumed;
        }
        // An end-matter part no bucket names ("Associated content") is the apparatus bucket's, as its notes are.
        if (part === "note" && canonical === "body") canonical = "acknowledgments";
      }
      continue;
    }
    lastHeading = null;
    if (!reading) {
      if (inRefs && refs !== null) refs.lines.push(line);
      continue;
    }
    if (title && line.page === 1 && titleSizeOf(line) > body.size * 1.25) continue;
    const orphan = orphans.get(line);
    if (orphan) {
      equations.push({ text: orphan.text, number: orphan.number, ...boxOf([line]) });
      held.push({ ...line, text: blockMarker(equations.length - 1), block: true });
      continue;
    }
    const equation = equationOf(line);
    if (equation) {
      // The equation keeps its place in the prose as a marker paragraph,
      // and its symbols go beside the sections rather than into them.
      equations.push({ ...equation, ...boxOf([line]) });
      held.push({ ...line, text: blockMarker(equations.length - 1), block: true });
      continue;
    }
    held.push(line);
  }
  flush();
  // 2-B5-05: the cover's one unlabelled summary, ahead of the Introduction that ended the cover.
  const summary = firstNamed > 0 ? unlabelledAbstractOf(lines, firstNamed, body, furniture, isMarginPrint) : null;
  if (summary !== null) {
    const text = joinProse(summary, { vocab, bodySize: body.size });
    if (text.trim().length > 0) sections.unshift({ heading: "Abstract", canonical: "abstract", page: summary[0].page, text, unlabeled: true });
  }

  const kept = dropStrayHeadings(scan ? nestScanHeadings(sections) : sections);
  const entries = refs !== null ? referenceEntriesOf(refs.lines, vocab, refs.bare === true) : [];
  return {
    title,
    sections: kept,
    ...(refs !== null && entries.length > 0 ? { references: { heading: refs.heading.trim().replace(GLYPH_LEAD, ""), page: refs.page, entries } } : {}),
    figureCaptions,
    ...(equations.length > 0 ? { equations } : {}),
    pageCount: pages.length,
    reason: kept.length === 0 ? "no-sections" : null,
  };
}

// ── The reference list (ruling 32, round 7) ─────────────────────────────────────────────────────────────
//
// The text under a "References" heading never went into a section: it stays out of the argument, so it stays out of
// the model's input, the concepts, the routing and the word counts. The owner asked to read it all the same, as the
// last part of the reading. So the outline keeps the lines it used to drop, apart from the sections, and writes them
// as entries in `PdfOutline.references`; nothing that reads `sections` can see them.

/** The most entries, and the most characters in one entry, a list keeps (a book's index is not a reference list). */
export const REFERENCE_ENTRIES_MAX = 600;
export const REFERENCE_ENTRY_CHARS = 900;

/** A reference number as the print gives it: "[12]", "(12)", "12." or "12)", or the bare number ("12 Smith", "12Smith": a superscript). */
const MARKER = new RegExp(
  String.raw`\[\s*(\d{1,3})\s*\]|\((\d{1,3})\)|(?<![\d.,/\u2013])(\d{1,3})(?:\s*[.)]\s*|\s+|(?=\p{Lu}|https?:))` +
    // What follows the number: a capital ("12 Smith"), a quote or bracket, and (round 8, C-8c) a name's particle ("11. de Leon"), a
    // lone small letter the OCR gave a capital's place ("3. d. Barton"), a lettered part ("6 (a) Kumar") or an address ("12http://...").
    String.raw`(?=["\u201C(\[]?\p{Lu}|["\u201C]|(?:de|van|von|der|den|la|le|del|di|da|ter|dos)\s+\p{Lu}|\p{Ll}\.\s+\p{Lu}|\(\p{Ll}\)|https?:)`,
  "gu",
);
/** What ends an entry the next marker may follow on the same line. */
const ENTRY_END = /[.;)\]"”’']$/;
/** A line that reads as the opening of an author-year entry: "Surname, A." / "Surname A." / "Surname, Given". */
const AUTHOR_START = /^\p{Lu}[\p{L}'’-]+(?:\s+(?:de|van|von|der|den|la|le|del|di|da|ter|dos)\b)*,?\s+(?:\p{Lu}\.|\p{Lu}\p{Ll}+|\p{Lu}{1,3}\b)/u;

/**
 * Where a numbered list's entries begin in `text`: the markers that count up from 1 in order. A marker counts when it
 * opens a line of the print (`lineStarts`), or when the entry before it is finished (it ends on a full stop, a bracket,
 * a quote) and is a plausible length; a number that is a volume or a year inside an entry is not the next number in
 * the count, and this refuses it twice over. A marker may skip one or two numbers only at a line's start.
 */
function numberedStartsOf(text: string, lineStarts: ReadonlySet<number>): { at: number; end: number }[] {
  type Candidate = { at: number; end: number; n: number | null; digits?: ReadonlySet<string> };
  const candidates: Candidate[] = [];
  for (const m of text.matchAll(MARKER)) candidates.push({ at: m.index ?? 0, end: (m.index ?? 0) + m[0].length, n: Number(m[1] ?? m[2] ?? m[3]) });
  // Round 8 (C-8c, ruling 35): a number the text layer misread ("1°" for 10, "lb" for 16, "I I" for 11, "[S]" for [8], "[141" for [14]).
  // It is a marker only as the very next number of the count, so a misread that spells no such number is not one.
  const taken = new Set(candidates.map((c) => c.at));
  for (const m of text.matchAll(OCR_MARKER)) {
    const at = m.index ?? 0;
    if (taken.has(at)) continue;
    const digits = m[1] !== undefined ? new Set([m[1]]) : ocrDigits(m[2] ?? m[3] ?? "");
    if (digits.size > 0) candidates.push({ at, end: at + m[0].length, n: null, digits });
  }
  candidates.sort((a, b) => a.at - b.at || b.end - a.end);
  const found: { at: number; end: number }[] = [];
  let last = 0;
  let lastAt = -1;
  for (const candidate of candidates) {
    const at = candidate.at;
    if (at < lastAt + 1 && found.length > 0) continue;
    const atLine = lineStarts.has(at);
    const afterEntry = at === 0 || ENTRY_END.test(text.slice(0, at).trimEnd());
    let n = candidate.n;
    if (n === null) {
      // A misread marker only where an entry begins, and only as the next number.
      if (!(atLine || afterEntry) || !candidate.digits?.has(String(last + 1))) continue;
      n = last + 1;
    }
    // The first marker is 1, or 2 or 3 when the print's own "[1]" was misread by the text layer ("[l]").
    if (found.length === 0 ? n > 3 : atLine ? n < last + 1 || n > last + 3 : n !== last + 1) continue;
    if (found.length > 0) {
      if (at - lastAt < 20) continue;
      if (!atLine && !afterEntry) continue;
    } else if (at > 0 && !atLine && !afterEntry) {
      continue;
    }
    found.push({ at, end: candidate.end });
    last = n;
    lastAt = at;
  }
  return found;
}

/** What an OCR reads in the place of a digit: "l", "I", "|" for 1; "O", "o", the degree sign for 0; "S" for 5 or 8; "B" for 8; "b" for 6. */
const OCR_DIGIT: Readonly<Record<string, string>> = { l: "1", I: "1", "|": "1", O: "0", o: "0", "\u00B0": "0", S: "58", s: "5", B: "8", b: "6" };

/** The numbers a token of misread digits can spell ("1\u00B0" = 10, "lb" = 16, "I I" = 11); empty when no character of it is a misread. */
function ocrDigits(token: string): Set<string> {
  const chars = [...token.replace(/\s+/g, "")];
  let spellings: string[] = [""];
  let misread = false;
  for (const char of chars) {
    const options = /\d/.test(char) ? char : OCR_DIGIT[char];
    if (options === undefined) return new Set();
    if (!/\d/.test(char)) misread = true;
    spellings = spellings.flatMap((spelling) => [...options].map((digit) => spelling + digit));
  }
  return misread ? new Set(spellings) : new Set();
}

/**
 * Round 8 (C-8c): a marker the text layer misread. A closing bracket read as a "1", "l", "I" or "|" ("[141 R. Hoppe" is [14]; group 1
 * holds the number); a bracketed token of look-alikes ("[S]", group 2); or, unbracketed, a short token that holds a digit or a lower-case
 * look-alike or is two I/l strokes ("1° F. R. Duke", "lb J. Goret", "I I Eichkorn": group 3) with an author's name after it. A lone
 * capital ("S. C. Kolluru") is an initial, never a marker. `numberedStartsOf` takes one only as the next number of the count.
 */
const OCR_MARKER = /\[\s*(\d{1,3})[1lI|]\s+(?=\p{Lu})|\[\s*([0-9lI|OoSsBb\u00B0]{1,3})\s*\]\s+(?=\p{Lu})|(?<![\p{L}\d])((?:[0-9]{1,2}[lI|Oo\u00B0Ssb]|[lI|Oo\u00B0Ssb][0-9lI|Oo\u00B0Ssb]|[0-9][0-9lI|Oo\u00B0Ssb]{1,2}|I I|l l))\s+(?=\p{Lu}\p{Ll}*,|\p{Lu}\.\s)/gu;

/** The left edges the columns of a page's list start from: the left-most x with a share of the lines, and a second one
 *  a column's width to its right. An entry's hanging indent sits a few points right of an edge, never a column away. */
function columnEdgesOf(xs: readonly number[]): number[] {
  const sorted = [...xs].sort((a, b) => a - b);
  const clusters: { x: number; n: number }[] = [];
  for (const x of sorted) {
    const last = clusters[clusters.length - 1];
    if (last && x - last.x <= 3) last.n += 1;
    else clusters.push({ x, n: 1 });
  }
  const need = Math.max(2, Math.ceil(sorted.length * 0.12));
  const edges: number[] = [];
  for (const cluster of clusters) {
    if (cluster.n < need) continue;
    if (edges.length === 0 || cluster.x - (edges[edges.length - 1] ?? 0) > 100) edges.push(cluster.x);
  }
  return edges.length > 0 ? edges : [sorted[0] ?? 0];
}

/** The words a sentence of prose has and a reference entry (names, initials, a journal, a year) does not. */
const PROSE_WORDS = /\b(?:the|are|is|was|were|which|that|these|those|this|and|of|to|in|with|for)\b/gi;

/**
 * Past the last entry a page may carry more text under the list: a figure's legend, a table's note. Two cues, both applied
 * to the end of the list only: the rows after the last one set in the list's own size are not the list's (smaller print: a
 * legend, a note), and an entry that goes on into a sentence of prose ends before it.
 */
function withoutSmallPrintTail(rows: readonly PdfLine[]): PdfLine[] {
  if (rows.length < 6) return [...rows];
  const sizes = new Map<number, number>();
  for (const row of rows) sizes.set(Math.round(row.size * 2) / 2, (sizes.get(Math.round(row.size * 2) / 2) ?? 0) + 1);
  const [modal] = [...sizes.entries()].sort((a, b) => b[1] - a[1])[0] ?? [rows[0].size];
  let end = rows.length;
  while (end > 3 && Math.abs(rows[end - 1].size - modal) > 0.9) end -= 1;
  return rows.slice(0, end);
}

/** A last numbered entry longer than this may hold entries the print did not number. */
const UNNUMBERED_TAIL_MIN = 450;

/**
 * Round 8 (C-8c, ruling 35): the rows of a numbered list's last entry, which go on into an author-year run the print did not number
 * ("26. Radovici O, ... (1974) ..." then "Survila A, ... (2017) ..." with no numbers after it). Split when two or more rows open like
 * an entry (author names, the row above ended an entry, a year in the row or the next) at one left edge, and that edge is left of the
 * rows that carry on (a hanging indent). Returns the entries (the first keeps its number), or null.
 */
function unnumberedRunOf(rows: readonly PdfLine[], words: Vocabulary): string[] | null {
  const looksLikeOpening = rows.map((row, i) => {
    if (i === 0) return false;
    const text = row.text.trim();
    const years = PRINT_YEAR.test(text) || (rows[i + 1] !== undefined && PRINT_YEAR.test(rows[i + 1].text));
    return AUTHOR_START.test(text) && /[.\d)\]]$/.test(rows[i - 1].text.trim()) && years;
  });
  // The entries open at one left edge: the edge most such rows stand at (a stray row that reads like a name, elsewhere, is not one).
  const edges = new Map<number, number>();
  rows.forEach((row, i) => {
    if (looksLikeOpening[i]) edges.set(Math.round(row.x), (edges.get(Math.round(row.x)) ?? 0) + 1);
  });
  const [edge, count] = [...edges.entries()].sort((a, b) => b[1] - a[1])[0] ?? [0, 0];
  if (count < 2) return null;
  const opens = rows.map((row, i) => looksLikeOpening[i] && Math.abs(row.x - edge) <= 1.5);
  const others = rows.filter((_, i) => !opens[i] && i > 0).map((row) => row.x).sort((a, b) => a - b);
  if (others.length === 0 || others[Math.floor(others.length / 2)] < edge + 3) return null;
  const entries: string[] = [];
  let current = "";
  rows.forEach((row, i) => {
    if (opens[i] && current !== "") {
      entries.push(current);
      current = "";
    }
    const text = row.text.trim();
    current = current === "" ? text : joinLines(current, text, words);
  });
  if (current !== "") entries.push(current);
  return entries;
}

/**
 * Round 8 (C-8c, ruling 35): a manuscript's line numbers inside the list ("482 (1) Goodenough ...", "483 2010, 22, ..."): nearly every
 * row opens with a whole number, the numbers count up by one from row to row, and the first is past the list's own numbering
 * (a list's counts start at 1; line numbers run on from the pages before). Taken off every row that carries the number it should.
 */
function withoutLineNumbers(rows: PdfLine[]): PdfLine[] {
  const lead = rows.map((row) => /^(\d{1,4})\s+(?=\S)/.exec(row.text.trim())?.[1]);
  const numbered = lead.filter((n): n is string => n !== undefined);
  if (rows.length < 6 || numbered.length < rows.length * 0.8 || Number(numbered[0]) <= 10) return rows;
  let steps = 0;
  let ups = 0;
  for (let i = 1; i < lead.length; i++) {
    const a = lead[i - 1];
    const b = lead[i];
    if (a === undefined || b === undefined) continue;
    steps += 1;
    if (Number(b) === Number(a) + 1) ups += 1;
  }
  if (steps === 0 || ups < steps * 0.9) return rows;
  return rows.map((row, i) => (lead[i] === undefined ? row : { ...row, text: row.text.trim().replace(/^\d{1,4}\s+/, "") }));
}

/** What no reference entry opens with: the journal's history box, an author's address block, a chapter's label (a book's lists run on, chapter after chapter). */
/**
 * A publisher's rights line. It also runs as a footer between the entries of a list that goes on over the page, so it ends the
 * list only when no row after it opens an entry of its own.
 */
const RIGHTS_ROW = /^\W*(?:springer\s+nature\s+or\s+its\s+licensor|publisher.s\s+note|this\s+article\s+is\s+licensed|open\s+access\b|creative\s+commons|\u00A9)/i;

const NOT_A_REFERENCE_ROW =
  /^\W*(?:received|accepted|revised|published|available\s+online|corresponding\s+author|e-?\s?mail|tel\.?|fax|address|(?:department|faculty|school|laboratory|institute|centre|center)\s+of)\b|^\W*c\s?h\s?a\s?p\s?t\s?e\s?r\s+(?:\d+|[ivx]+)\b/i;
/** An e-mail address. */
const EMAIL = /[\w.+-]+@[\w-]+(?:\.[\w-]+)+/;

/** The opening of an entry, or a line of one: a marker with a word after it ("[3] Smith", "12. Lee", "(4) Kim"), or a year or a page range. */
const READS_AS_REFERENCE = /^\W*(?:\[\s*\d{1,3}\s*\]|\(\s*\d{1,3}\s*\)|\d{1,3}\s*[.):\u2013-]\s*)\s*\S|\b(?:1[5-9]|20)\d\d\b/;

/**
 * Round 8 (C-8c, ruling 35): where the list stops looking like one. The rows from the first that opens like something no entry
 * opens with (the journal's history box, an address, an e-mail line, a chapter's label; a capital letter first, so a footer's
 * "accepted manuscript version ..." wrapped onto a row of its own is left where it was), and the rows of a page that follows
 * the last entry in another size and holds no marker and no year (a table, a cover letter), are not entries. Judged from the
 * fourth row on.
 */
function untilNotReference(rows: readonly PdfLine[]): PdfLine[] {
  const sizes = new Map<number, number>();
  for (const row of rows) sizes.set(Math.round(row.size * 2) / 2, (sizes.get(Math.round(row.size * 2) / 2) ?? 0) + 1);
  const [modal] = [...sizes.entries()].sort((a, b) => b[1] - a[1])[0] ?? [0];
  for (let i = 3; i < rows.length; i++) {
    const text = rows[i].text.trim();
    if (RIGHTS_ROW.test(text) && !rows.slice(i + 1).some((row) => OPENS_ENTRY.test(row.text.trim()))) return rows.slice(0, i);
    if (/^\W*\p{Lu}/u.test(text) && (NOT_A_REFERENCE_ROW.test(text) || (EMAIL.test(text) && !READS_AS_REFERENCE.test(text)))) return rows.slice(0, i);
    if (rows[i].page !== rows[i - 1].page && /[.)\]"\u201D]$/.test(rows[i - 1].text.trim()) && Math.abs(rows[i].size - modal) >= 0.5) {
      const opening = rows.slice(i, i + 6).filter((row) => row.page === rows[i].page);
      if (!opening.some((row) => READS_AS_REFERENCE.test(row.text.trim()))) return rows.slice(0, i);
    }
  }
  return [...rows];
}

/**
 * Round 8 (C-8c, ruling 35): the check a list found only by its heading's words must pass (nothing else vouches for it): it opens
 * with an entry, and its rows are one size (a column of body text running between the entries is set in another).
 */
function looksLikeOneList(rows: readonly PdfLine[]): boolean {
  if (rows.length === 0) return false;
  const opening = rows.slice(0, 3).map((row) => row.text.trim());
  if (!/^\W*[\p{Lu}\d]/u.test(opening[0])) return false;
  if (!opening.some((row) => OPENS_ENTRY.test(row) || READS_AS_REFERENCE.test(row)) && !AUTHOR_START.test(opening[0])) return false;
  // A scan's sizes wander by a point or so; a column of body text between the entries is two points off.
  const sizes = rows.map((row) => row.size).sort((a, b) => a - b);
  const median = sizes[Math.floor(sizes.length / 2)];
  return rows.filter((row) => Math.abs(row.size - median) > 1.2).length <= rows.length * 0.1;
}

/** An entry that runs on into prose (the legend of a figure the page set under the list) ends before the prose. */
function untilProse(entry: string): string {
  if (entry.length < 220) return entry;
  const sentences = entry.split(/(?<=[.)\]])\s+(?=\p{Lu})/u);
  let kept = "";
  for (const sentence of sentences) {
    const words = sentence.split(/\s+/).length;
    const prose = (sentence.match(PROSE_WORDS) ?? []).length;
    if (kept.length >= 25 && words >= 7 && prose >= 3 && !/\b(?:1[5-9]|20)\d\d\b/.test(sentence)) break;
    kept = kept === "" ? sentence : `${kept} ${sentence}`;
  }
  return kept;
}

/** The print's end-of-article mark after the last entry (a filled square, read as U+FFFD or the square itself). */
const END_MARK = /\s+[\uFFFD\u25A0\u25A1\u25AA\u25FC\u25FB]+$/u;

function finishEntries(entries: readonly string[]): string[] {
  return entries
    .map((entry) => untilProse(entry.replace(/\s+/g, " ").trim()))
    .map((entry, i, all) => (i === all.length - 1 ? entry.replace(END_MARK, "") : entry))
    .filter((entry) => entry.replace(/[^\p{L}]/gu, "").length >= 4)
    .map((entry) => (entry.length > REFERENCE_ENTRY_CHARS ? `${entry.slice(0, REFERENCE_ENTRY_CHARS).replace(/\s+\S*$/, "")}…` : entry))
    .slice(0, REFERENCE_ENTRIES_MAX);
}

/**
 * The entries of a reference list, one string each, from the lines the outline kept under the heading.
 *
 * - A list the print numbers ("[1]", "1.", "(1)", a superscript) breaks at each marker that counts up from 1, wherever
 *   on a line it stands (some prints run their entries on, one after the other, in the column). A volume or a year
 *   inside an entry is not the next number. The marker stays in the entry, as printed.
 * - Any other list breaks by the print's own layout: at the line set flush with its column when the entry's later
 *   lines hang indented under it (or at the indented line when the first line is the indented one), and at a gap
 *   wider than the list's line pitch.
 * - With neither mark, a line opens an entry when it reads as authors' names and the line above ends its entry.
 * The words of a wrapped entry are joined as a paragraph's are (a hyphen at a line's end by the document's words).
 */
export function referenceEntriesOf(lines: readonly PdfLine[], vocab?: Vocabulary, strict = false): string[] {
  const printed = lines.filter((line) => /\p{L}|\d/u.test(line.text));
  if (printed.length === 0) return [];
  const rows = withoutLineNumbers(withoutSmallPrintTail(untilNotReference(printed)));
  if (strict && !looksLikeOneList(rows)) return [];
  const words = vocab ?? vocabularyOf(rows);

  const lineStarts = new Set<number>();
  const rowStarts: number[] = [];
  let all = "";
  for (const row of rows) {
    const text = row.text.trim();
    all = all === "" ? text : joinLines(all, text, words);
    lineStarts.add(Math.max(0, all.length - text.length));
    rowStarts.push(Math.max(0, all.length - text.length));
  }
  const marks = numberedStartsOf(all, lineStarts);
  if (marks.length >= 3) {
    const numbered = marks.map((mark, i) => {
      const label = all.slice(mark.at, mark.end).trim();
      const rest = all.slice(mark.end, marks[i + 1]?.at ?? all.length).trim();
      return `${label} ${rest}`;
    });
    // Round 8 (C-8c): a numbered list whose last entry runs on into entries the print did not number (an author-year run).
    const last = numbered[numbered.length - 1];
    if (last.length > UNNUMBERED_TAIL_MIN) {
      const from = rowStarts.findLastIndex((start) => start <= marks[marks.length - 1].at);
      const run = unnumberedRunOf(rows.slice(Math.max(0, from)), words);
      if (run !== null) numbered.splice(numbered.length - 1, 1, ...run);
    }
    // What stands before the first counted marker is an entry whose own number the text layer misread ("[l]"), when it is one.
    const prefix = all.slice(0, marks[0].at).trim();
    if ((!strict || OPENS_ENTRY.test(prefix)) && prefix.replace(/[^\p{L}]/gu, "").length >= 20) numbered.unshift(prefix);
    const mean = all.length / numbered.length;
    if (mean >= 30 && mean <= 900) return finishEntries(numbered);
  }

  // Layout: each page's column edges, then each line's indent from the edge of its own column.
  const byPage = new Map<number, number[]>();
  for (const row of rows) byPage.set(row.page, [...(byPage.get(row.page) ?? []), row.x]);
  const edgesOf = new Map<number, number[]>();
  for (const [page, xs] of byPage) edgesOf.set(page, columnEdgesOf(xs));
  const indents = rows.map((row) => {
    const edges = edgesOf.get(row.page) ?? [0];
    let edge = edges[0] ?? 0;
    for (const candidate of edges) if (candidate <= row.x + 4) edge = candidate;
    return row.x - edge;
  });
  const indented = indents.filter((d) => d > 3.5 && d < 60).length;
  const gaps = rows
    .map((row, i) => (i > 0 && rows[i - 1].page === row.page && rows[i - 1].y > row.y ? rows[i - 1].y - row.y : 0))
    .filter((gap) => gap > 0)
    .sort((a, b) => a - b);
  const pitch = gaps.length > 0 ? gaps[Math.floor(gaps.length * 0.25)] : 0;
  const authorShare = (pick: (d: number) => boolean): number => {
    const group = rows.filter((_, i) => pick(indents[i]));
    return group.length === 0 ? 0 : group.filter((row) => AUTHOR_START.test(row.text.trim())).length / group.length;
  };
  const hasIndent = indented >= rows.length * 0.18 && indented <= rows.length * 0.85;
  // Which group opens the entries: the flush lines (a hanging indent) or the indented ones (an indented first line).
  const startsFlush = authorShare((d) => d <= 3.5) >= authorShare((d) => d > 3.5);
  const entries: string[] = [];
  let current = "";
  rows.forEach((row, i) => {
    const text = row.text.trim();
    const previous = rows[i - 1];
    let opens = i === 0;
    if (!opens && previous) {
      const samePage = previous.page === row.page;
      const gap = samePage ? previous.y - row.y : 0;
      if (hasIndent) opens = startsFlush ? indents[i] <= 3.5 : indents[i] > 3.5 && indents[i] < 60;
      if (!opens && samePage && pitch > 0 && gap > pitch * 1.35) opens = true;
      if (!opens && !hasIndent && AUTHOR_START.test(text) && /[.\d)\]]$/.test(previous.text.trim())) opens = true;
    }
    if (opens && current !== "") {
      entries.push(current);
      current = "";
    }
    current = current === "" ? text : joinLines(current, text, words);
  });
  if (current !== "") entries.push(current);
  return finishEntries(entries);
}
