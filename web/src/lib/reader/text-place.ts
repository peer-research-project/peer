// A place in the paper's words, for as long as the paper has those words: a bookmark's (`store/bookmarks.ts`), and the one Book view keeps through a re-flow
// (`book-place.ts`).
//
// `TextPosition` (`reading-position.ts`) is one offset into everything a block's markup holds, and is lost by any change of it. A note's tag, a highlight's mark or
// a plain rewrite each change it, and each is what a reader does at the very place that is being kept. So a place here is counted in the block's WORDS, as the
// notes' own anchors are (`readBlockText`: no tag, no hidden text), and carries the words that stand there. Where they have moved they are looked for: in their own block
// first, the nearest of them, then in the rest of the paper — but only where the quote is long enough to be that place and no other. Words that are gone give null.

import { domTextEnv } from "@/components/notes/block-marks";
import { boundaryOf, rawSpanOf, readBlockText } from "@/lib/notes/anchor-blocks";

export interface TextPlace {
  /** The block's id. */
  id: string;
  /** Where in the block's words, and the words from there on. A figure or a formula is a place as a whole: 0. */
  offset: number;
  quote: string;
}

/** Where a place stands now: its block, and the character in it (null for a figure or a formula). */
export interface TextSpot {
  block: Element;
  character: { node: Text; offset: number } | null;
}

export const QUOTE_CHARS = 90;
/** A shorter quote (a heading's "Results") can stand in more than one place: it is looked for in its own block only. */
export const OWN_WORDS_CHARS = 40;

const BLOCK = "#paper-body [id]";
/** The blocks a place can be in, in reading order; the reference list's entries too, which fill the last spreads of most papers. */
export const PLACE_BLOCKS = "#paper-body :is(p, h3, figure, .reader-equation, #paper-references li)";
/** What is a place as a whole. */
const WHOLE = "figure, .reader-equation";

/** A block's words. A figure's are its caption's: its other text is the frame's own ("Click to enlarge"). */
const wordsOf = (block: Element) => readBlockText((block.matches("figure") && block.querySelector("figcaption")) || block, domTextEnv());

/** The words from `at` on that are kept with a place, to the end of a word where they are cut. */
export function quoteFrom(text: string, at: number): string {
  const quote = text.slice(at, at + QUOTE_CHARS);
  const cut = at + QUOTE_CHARS < text.length && text[at + QUOTE_CHARS] !== " " ? quote.lastIndexOf(" ") : -1;
  return cut >= OWN_WORDS_CHARS ? quote.slice(0, cut) : quote;
}

/** The longest rest of a word that is stepped over: a language written without spaces has no word to end. */
const WORD_REST_CHARS = 30;

/** The first word that begins at or after `at`: a page can begin in the middle of a hyphenated one. */
export function wordFrom(text: string, at: number): number {
  if (at === 0 || /[\s\u0000]/.test(text[at - 1])) return at;
  const space = text.indexOf(" ", at);
  return space >= 0 && space - at < WORD_REST_CHARS && space + 1 < text.length ? space + 1 : at;
}

/** The place of a character of the paper, or of the block `node` is; null outside the paper. `wholeWord`: of the first word that begins there. */
export function textPlaceOf(node: Node, offset = 0, { wholeWord = false } = {}): TextPlace | null {
  const element = node.nodeType === 1 ? (node as Element) : node.parentElement;
  const block = element?.closest?.(BLOCK);
  if (!block) return null;
  const words = wordsOf(block);
  if (node.nodeType === 1) return { id: block.id, offset: 0, quote: quoteFrom(words.text, 0) };
  if (words.runs.length === 0) return { id: block.id, offset: 0, quote: "" };
  // A page can begin inside a formula, or with a note's tag, whose text is not the block's words: the place is that of the first word after it, or of the last before it.
  const run = words.runs.find((one) => (one.node as unknown) === node || node.compareDocumentPosition(one.node as unknown as Node) & 4 /* FOLLOWING */);
  const last = words.runs[words.runs.length - 1];
  const from = !run ? last.to - 1 : (run.node as unknown) === node ? boundaryOf(run, offset) : run.from;
  const at = wholeWord ? wordFrom(words.text, from) : from;
  return { id: block.id, offset: at, quote: quoteFrom(words.text, at) };
}

/** Where in `text` the quote stands: at its own offset, else the nearest to it, else −1. */
export function findQuote(text: string, { offset, quote }: Pick<TextPlace, "offset" | "quote">): number {
  if (!quote) return -1;
  if (text.startsWith(quote, offset)) return offset;
  let nearest = -1;
  for (let at = text.indexOf(quote); at >= 0; at = text.indexOf(quote, at + 1)) {
    if (nearest < 0 || Math.abs(at - offset) < Math.abs(nearest - offset)) nearest = at;
  }
  return nearest;
}

function spotIn(block: Element, place: TextPlace, words = wordsOf(block)): TextSpot | null {
  const at = findQuote(words.text, place);
  if (at < 0) return null;
  if (block.matches(WHOLE)) return { block, character: null };
  for (const run of words.runs) {
    const span = rawSpanOf(run, at, at + 1);
    if (span) return { block, character: { node: run.node as unknown as Text, offset: span.start } };
  }
  // The place begins with a formula, which has no character of its own: the block is where it is.
  return { block, character: null };
}

/** Where the place stands in the paper on the page, or null when the paper has not those words. */
export function findTextPlace(place: TextPlace, doc: Document): TextSpot | null {
  const own = doc.getElementById(place.id);
  const home = own?.closest(BLOCK) ? own : null;
  const spot = home && (place.quote === "" ? { block: home, character: null } : spotIn(home, place));
  if (spot || place.quote === "") return spot;
  // A paper that was read again can have numbered its blocks anew. A long quote is found wherever it stands; a short one only where it is all the block says (a heading), once.
  const long = place.quote.length >= OWN_WORDS_CHARS;
  const found: TextSpot[] = [];
  for (const block of doc.querySelectorAll(`${BLOCK}:not(section)`)) {
    const words = wordsOf(block);
    const there = long || words.text.trim() === place.quote.trim() ? spotIn(block, place, words) : null;
    if (there && long) return there;
    if (there) found.push(there);
  }
  return found.length === 1 ? found[0] : null;
}

/** The place's words as ranges of the page, one for each text node; none for a figure or a formula, or where the paper has not those words. */
export function rangesOfPlace(place: TextPlace, doc: Document): Range[] {
  const spot = findTextPlace(place, doc);
  if (!spot?.character) return [];
  const words = wordsOf(spot.block);
  const at = findQuote(words.text, place);
  return words.runs.flatMap((run) => {
    const span = rawSpanOf(run, at, at + place.quote.length);
    if (!span) return [];
    const range = doc.createRange();
    range.setStart(run.node as unknown as Node, span.start);
    range.setEnd(run.node as unknown as Node, span.end);
    return [range];
  });
}

/** The box of one character, or null where it draws nothing (white space at a line's end) or is not there. */
export function characterBox(node: Text, offset: number): DOMRect | null {
  if (offset < 0 || offset >= node.length) return null;
  const range = node.ownerDocument.createRange();
  range.setStart(node, offset);
  range.setEnd(node, offset + 1);
  const box = range.getBoundingClientRect();
  return box.width > 0 ? box : null;
}

/** Where a block begins. A figure that is away, shown beside the text, is where it was taken from: at the block after it, or the end of the one before. */
export function blockBox(block: Element): DOMRect | null {
  const own = block.getClientRects()[0];
  if (own || !block.isConnected) return own ?? null;
  const blocks = Array.from(block.ownerDocument.querySelectorAll(PLACE_BLOCKS));
  const at = blocks.indexOf(block);
  if (at < 0) return null;
  const after = blocks.slice(at + 1).find((one) => one.getClientRects().length > 0);
  if (after) return after.getClientRects()[0];
  const before = blocks.slice(0, at).reverse().find((one) => one.getClientRects().length > 0);
  return before ? Array.from(before.getClientRects()).pop()! : null;
}

/** Where the spot is drawn, in the window: its character — or the next one, where that is a space at a line's end — else the first part of its block. */
export function spotBox({ block, character }: TextSpot): DOMRect | null {
  const box = character && (characterBox(character.node, character.offset) ?? characterBox(character.node, character.offset + 1));
  return box ?? blockBox(block);
}
