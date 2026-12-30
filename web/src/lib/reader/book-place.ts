// The reader's place in Book view survives a re-flow (the owner, 2026-12-29: opening a figure in the margin "跳到别的页去").
//
// A card that opens beside the text narrows it, and the book is paged again: 21 spreads became 24. The book was held by its scroll offset, and the browser's own snapping
// holds it by the number of the spread, so spread 16 of 21 became spread 16 of 24, which is other words. What is kept here is a place in the text, and after a re-flow the
// book is put where that place is now.
//
//   A card beside the book. The pages are narrower and hold less, and the old spread's first words can stand anywhere on the new ones: a book that can only open at every
//   second column would often show them at its foot, with all that followed them a page further on (measured: 5 % of the words that were on show stayed). So beside a card
//   the book may open at ANY column: at the one the old spread now begins in, or the next where it begins in that one's lower half — more than half of what was on show
//   stays, always. The odd columns are reached by a blank first page (`shift`), which moves every column on by one and changes no line. What the reader pressed — the
//   figure they open, the words they select — is kept on show with it, wherever on the spread it stood.
//
//   A figure that is opened leaves the text for as long as its card stands, and the text takes its room. Its place is then where it was taken from (`blockBox`).
//
//   No card. The book opens at its own spreads: the one that holds the words that were pressed, else the one that holds most of what was on show (a figure that was
//   pressed gives way to it: it comes back between words, and those are what is being read). But a spread that
//   still begins with the words it began with is the same spread: a picture that came in late on it has only pushed what follows, and the reader who has just turned to it
//   must not be carried on with that.
//
// The place is read where the READER goes — a press, a page turned, a link followed, a word found — and never where a re-flow went, so a card that closes again gives back
// the very spread it was opened from, and a divider dragged to and fro does not drift. A scroll still under way is the reader's: it is never put back.
//
// What was pressed is also kept in the WINDOW: a column is most of a window high, and words that stood low on one page can stand at the top of another, under the masthead of
// a reader who had scrolled the book half away. The book is then scrolled to its own place, and back again when the re-flow is undone.
//
// One column keeps its place by `keep-place.ts`; this is the same rule along the other axis.

import { caretAt, type CaretSource } from "./keep-selection";
import { PLACE_BLOCKS as BLOCKS, blockBox, characterBox as boxOf, findTextPlace, textPlaceOf, type TextPlace, type TextSpot } from "./text-place";

/** Those whose words run from column to column: a place in them is a character. */
const TEXT = "p, h3, li";

interface BookPlace {
  block: Element;
  /** The character, by its node and the text it had, and by its place in the paper's words for when the paragraph has been drawn again (a note taken there does that).
   *  Null where the place is a figure or a formula. */
  character: { node: Text; data: string; offset: number; words: TextPlace | null } | null;
}

/** The first character of `block` that stands at or right of `edge`: a paragraph's words run from column to column, so all before it are on the spreads before. */
function firstFrom(block: Element, edge: number): { node: Text; offset: number } | null {
  const walker = block.ownerDocument.createTreeWalker(block, 4 /* SHOW_TEXT */);
  for (let node = walker.nextNode() as Text | null; node; node = walker.nextNode() as Text | null) {
    /** The first drawn character from `at` on, and whether it stands on this spread or after it; past the node's end there is none. */
    const from = (at: number) => {
      for (let i = at; i < node!.length; i++) {
        const box = boxOf(node!, i);
        if (box) return { offset: i, here: box.left >= edge };
      }
      return null;
    };
    let low = 0;
    let high = node.length;
    while (low < high) {
      const middle = (low + high) >> 1;
      const found = from(middle);
      if (!found || found.here) high = middle;
      else low = found.offset + 1;
    }
    const found = from(low);
    if (found) return { node, offset: found.offset };
  }
  return null;
}

const placeAt = (block: Element, found: { node: Text; offset: number } | null): BookPlace => ({
  block,
  character: found && { ...found, data: found.node.data, words: textPlaceOf(found.node, found.offset) },
});

/** The first block that reaches `edge` (in the window's pixels) or stands right of it, the first of its characters that does, and its order among the blocks. */
function startFrom(pages: Element, edge: number): (TextSpot & { order: number }) | null {
  const blocks = Array.from(pages.querySelectorAll(BLOCKS));
  const order = blocks.findIndex((block) => {
    const fragments = block.getClientRects();
    return fragments.length > 0 && fragments[fragments.length - 1].left >= edge;
  });
  if (order < 0) return null;
  const block = blocks[order];
  const character = block.matches(TEXT) ? firstFrom(block, edge) : null;
  return { block, character, order: character ? order + characterShare(block, character) : order };
}

/** How far into its block a character stands, from 0 to 1: two places in one long paragraph have an order too. */
function characterShare(block: Element, { node, offset }: { node: Text; offset: number }): number {
  const walker = block.ownerDocument.createTreeWalker(block, 4 /* SHOW_TEXT */);
  let before = 0;
  let all = 0;
  for (let text = walker.nextNode() as Text | null; text; text = walker.nextNode() as Text | null) {
    if (text === node) before = all + offset;
    all += text.length;
  }
  return before / (all + 1);
}

/** What the spread on show begins with: what a bookmark of it is (`lib/reader/bookmarks.ts`). Null when nothing stands on it. */
export const spreadStart = (pages: Element) => startFrom(pages, pages.getBoundingClientRect().left - 1);

/** The first place at or right of `edge`, in the window's pixels. */
function placeFrom(pages: Element, edge: number): BookPlace | null {
  const start = startFrom(pages, edge);
  return start && placeAt(start.block, start.character);
}

/** What was pressed: the figure or the formula under it, else the character under the pointer. Null for a press beside the text. */
function pressedPlace(pages: Element, press: BookPress): BookPlace | null {
  const target = (press.target as Element | null)?.closest?.(BLOCKS) ?? null;
  if (target && !target.matches(TEXT)) return placeAt(target, null);
  const caret = caretAt(pages.ownerDocument as CaretSource, press.clientX, press.clientY);
  if (!caret || caret.node.nodeType !== 3 || !pages.contains(caret.node)) return null;
  const node = caret.node as Text;
  const block = node.parentElement?.closest(BLOCKS);
  // A caret at a line's or a text's end has no character after it: the one before it was pressed.
  const offset = [caret.offset, caret.offset - 1].find((at) => at >= 0 && at < node.length && boxOf(node, at) !== null);
  return block && offset !== undefined ? placeAt(block, { node, offset }) : null;
}

/** Where the place stands now: from the book's first page, and from the top of its pages. Null when its words have left the page. */
function spotOf({ block, character }: BookPlace, pages: Element): { x: number; y: number; height: number } | null {
  let box: DOMRect | null = null;
  if (character) {
    const same = character.node.isConnected && character.node.data === character.data;
    const now = same ? character : character.words && findTextPlace(character.words, block.ownerDocument)?.character;
    box = now ? boxOf(now.node, now.offset) : null;
  }
  box ??= block.isConnected ? blockBox(block) : null;
  const from = pages.getBoundingClientRect();
  return box && { x: box.left - from.left + pages.scrollLeft, y: box.top - from.top, height: box.height };
}

export interface BookPress {
  target: EventTarget | null;
  clientX: number;
  clientY: number;
}

/** How the book is laid out at the moment, and how to lay it out again. */
export interface BookLayout {
  /** The width of a spread and the gap after it: two columns. */
  step: number;
  /** The height of a column. */
  height: number;
  /** A card stands beside the book. */
  beside: boolean;
  /** The first page is blank, and every column stands one further on. */
  shifted: boolean;
  /** Moves the snap points to the new spreads. Called before the book is put back, or the browser would snap it to an old one. */
  paged(): void;
  /** Lays the book out with a blank first page, or without; the snap points with it. */
  shift(on: boolean): void;
  /** Scrolls the window so that this line of the pages (its top and its foot, in the window) is in view, if it is not. */
  show(top: number, bottom: number): void;
  /** Scrolls the window by this much. */
  scrollBy(dy: number): void;
}

export interface BookPlaceKeeper {
  /** Takes the place from the spread on show: the reader has gone there. */
  hold(pages: HTMLElement, layout: Pick<BookLayout, "step">): void;
  /** The reader pressed something on the spread: that is the place now. */
  press(pages: HTMLElement, layout: Pick<BookLayout, "step">, press: BookPress): void;
  /** The reader was brought to these words (a bookmark, a highlight, a note): the same. */
  arrive(pages: HTMLElement, layout: Pick<BookLayout, "step">, spot: TextSpot): void;
  /** After a scroll or a re-flow: takes the reader's own move as the new place, or puts the book back at the place it has. */
  follow(pages: HTMLElement, layout: BookLayout): void;
  /** Forgets the place: the book is closed. */
  clear(): void;
}

/** How far a place may be off and still be where it was: the browser rounds offsets. */
const SAME_PX = 2;

export function keepBookPlace(): BookPlaceKeeper {
  /** What the spread began with, and where on it that stood. */
  let first: { place: BookPlace; x: number; y: number } | null = null;
  /** The top of the right-hand page; null where that page is empty (the book's last spread). It is the measure where nothing comes after the spread. */
  let middle: BookPlace | null = null;
  /** What came after the spread; null where nothing did. */
  let after: BookPlace | null = null;
  let pressed: BookPlace | null = null;
  /** Where the book was left. Another offset is the reader's doing: a re-flow alone does not move it before its snap points move. */
  let left = 0;
  /** It was left on a whole spread, and not in the middle of a scroll. */
  let whole = true;
  /** The width of the spread at the last look: another one is a re-flow. */
  let step = 0;
  /** The window was scrolled to show what was pressed: where the book's top stood before, and where it was put. */
  let brought: { from: number; to: number } | null = null;

  /** After a re-flow: a window that was scrolled for the last one is put back, and scrolled again where what was pressed is still out of it. The width can change more than
   *  once as a card opens, and only the last look says whether the re-flow was undone. */
  const keepInWindow = (el: HTMLElement, layout: BookLayout) => {
    if (layout.step === step) return;
    step = layout.step;
    if (brought) {
      const { from, to } = brought;
      const now = el.getBoundingClientRect().top;
      brought = null;
      // Unless the reader has scrolled since.
      if (Math.abs(now - to) > SAME_PX) return;
      layout.scrollBy(now - from);
    }
    const top = el.getBoundingClientRect().top;
    const kept = pressed && spotOf(pressed, el);
    if (!kept) return;
    layout.show(top + kept.y, top + kept.y + kept.height);
    const to = el.getBoundingClientRect().top;
    if (to !== top) brought = { from: top, to };
  };

  const hold = (el: HTMLElement, { step: now }: Pick<BookLayout, "step">) => {
    const box = el.getBoundingClientRect();
    const start = placeFrom(el, box.left - 1);
    const spot = start && spotOf(start, el);
    left = el.scrollLeft;
    whole = Math.abs(left - Math.round(left / now) * now) <= SAME_PX;
    step = now;
    first = start && spot && { place: start, x: spot.x - left, y: spot.y };
    middle = placeFrom(el, box.left + box.width / 2);
    after = placeFrom(el, box.left + now - 1);
    pressed = null;
  };

  /** How much of what was on show stands on the two columns from `column` on, in columns. `begin` is where its first words stand; `columns` counts from the book's first page. */
  const share = (el: HTMLElement, { step, height }: BookLayout, begin: { x: number; y: number }, column: number): number => {
    const at = ({ x, y }: { x: number; y: number }) => Math.floor((x + SAME_PX) / (step / 2)) + y / height;
    const end = after && spotOf(after, el);
    return Math.min(end ? at(end) : Infinity, column + 2) - Math.max(at(begin), column);
  };

  /** Beside a card: the column the book opens at, counted from the paper's first. Null when the words are gone. */
  const columnBeside = (el: HTMLElement, layout: BookLayout): number | null => {
    const { step, height, shifted } = layout;
    const columnOf = ({ x }: { x: number }) => Math.max(0, Math.floor((x + SAME_PX) / (step / 2)) - (shifted ? 1 : 0));
    const begin = first && spotOf(first.place, el);
    const kept = pressed && spotOf(pressed, el);
    if (!begin) return kept && columnOf(kept);
    // Where nothing followed the first page, the next column can be empty.
    const at = Math.floor((begin.x + SAME_PX) / (step / 2));
    const later = middle && begin.y > height / 2 && share(el, layout, begin, at + 1) > share(el, layout, begin, at);
    const column = columnOf(begin) + (later ? 1 : 0);
    return kept ? Math.min(Math.max(column, columnOf(kept) - 1), columnOf(kept)) : column;
  };

  /** With no card: the spread the book opens at. Null when the words are gone. */
  const spreadAlone = (el: HTMLElement, layout: BookLayout): number | null => {
    const { step } = layout;
    const spreadOf = (x: number) => Math.max(0, Math.floor((x + SAME_PX) / step));
    const begin = first && spotOf(first.place, el);
    const stays = begin && first && Math.abs(begin.x - spreadOf(begin.x) * step - first.x) <= SAME_PX && Math.abs(begin.y - first.y) <= SAME_PX;
    if (stays) return spreadOf(begin.x);
    const kept = pressed?.character ? spotOf(pressed, el) : null;
    if (kept) return spreadOf(kept.x);
    if (begin && after && spotOf(after, el)) {
      const from = spreadOf(begin.x);
      // A larger text makes three spreads of one.
      return [from + 1, from + 2].reduce((best, one) => (share(el, layout, begin, 2 * one) > share(el, layout, begin, 2 * best) ? one : best), from);
    }
    const spot = (middle && spotOf(middle, el)) ?? begin ?? (pressed && spotOf(pressed, el));
    return spot && spreadOf(spot.x);
  };

  const keep = (el: HTMLElement, layout: Pick<BookLayout, "step">, place: BookPlace) => {
    hold(el, layout);
    pressed = place;
    brought = null;
  };

  return {
    hold,
    press(el, layout, press) {
      const place = pressedPlace(el, press);
      if (place) keep(el, layout, place);
    },
    arrive: (el, layout, { block, character }) => keep(el, layout, placeAt(block, character)),
    follow(el, layout) {
      // A shorter book can end before the offset it was left at; the browser then moves it to its end.
      const cut = el.scrollLeft < left && el.scrollLeft >= el.scrollWidth - el.clientWidth - SAME_PX;
      if (!first || !whole || (Math.abs(el.scrollLeft - left) > SAME_PX && !cut)) return hold(el, layout);
      layout.paged();
      const column = layout.beside ? columnBeside(el, layout) : null;
      const shift = column !== null && column % 2 === 1;
      if (shift !== layout.shifted) layout.shift(shift);
      const spread = column === null ? spreadAlone(el, layout) : Math.ceil(column / 2);
      if (spread === null) return hold(el, layout);
      const target = spread * layout.step;
      if (Math.abs(el.scrollLeft - target) > 1) el.scrollTo({ left: target, behavior: "instant" });
      left = el.scrollLeft;
      keepInWindow(el, layout);
    },
    clear() {
      brought = null;
      first = middle = pressed = null;
    },
  };
}
