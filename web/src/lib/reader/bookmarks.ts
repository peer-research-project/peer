// A bookmark on the page: read from the spread on show, found on it, and gone to (`store/bookmarks.ts` keeps it, `components/reader/bookmark-list.tsx` lists it, with the
// paper's highlights).

import { domTextEnv } from "@/components/notes/block-marks";
import { settleOnSection } from "@/components/reader/evidence-quote";
import { highlightMarks } from "@/components/notes/note-tags";
import { readBlockText } from "@/lib/notes/anchor-blocks";
import type { PassageSegment } from "@/lib/notes/types";
import type { Bookmark, BookmarkedPlace } from "@/store/bookmarks";
import { bringIntoWindow } from "./book-window";
import { spreadStart } from "./book-place";
import { scrollBehavior } from "./scroll-motion";
import { findTextPlace, quoteFrom, rangesOfPlace, spotBox, textPlaceOf, type TextPlace } from "./text-place";

/** The name the words arrived at are lit under, for a moment; `globals.css` gives it its colours. */
export const ARRIVAL_HIGHLIGHT = "peer-bookmark-arrival";
const LIT_MS = 1500;
/** How far under the window's top the words come to stand in one column: `scroll-mt-20`, as every jump into the paper. */
const LANDING_PX = 80;
const SAME_PX = 2;

const wordsOf = (block: Element) => readBlockText(block, domTextEnv()).text.trim();

/** The place the spread on show begins at, with the heading it stands under. Null when nothing stands on it. */
export function readBookmark(pages: Element): BookmarkedPlace | null {
  const start = spreadStart(pages);
  const place = start && (start.character ? textPlaceOf(start.character.node, start.character.offset, { wholeWord: true }) : textPlaceOf(start.block));
  if (!start || !place) return null;
  const heading = start.block.closest("section")?.querySelector("h3");
  return { place, section: heading ? wordsOf(heading) : "", order: start.order };
}

/** The ids of the bookmarks that stand on the spread on show. */
export function bookmarksOnShow(pages: Element, bookmarks: readonly Bookmark[]): string[] {
  const { left, width } = pages.getBoundingClientRect();
  return bookmarks
    .filter(({ place }) => {
      const spot = findTextPlace(place, pages.ownerDocument);
      const box = spot && spotBox(spot);
      return box ? box.left >= left - SAME_PX && box.left < left + width : false;
    })
    .map((one) => one.id);
}

let unlight: (() => void) | null = null;

/** Lights the words for a moment, so the eye finds them on the page. A browser without highlight painting shows the page alone. */
function light(place: TextPlace, doc: Document): void {
  unlight?.();
  if (typeof Highlight !== "function" || typeof CSS === "undefined" || !CSS.highlights) return;
  const ranges = rangesOfPlace(place, doc);
  if (ranges.length === 0) return;
  CSS.highlights.set(ARRIVAL_HIGHLIGHT, new Highlight(...ranges));
  const timer = setTimeout(() => unlight?.(), LIT_MS);
  unlight = () => {
    clearTimeout(timer);
    CSS.highlights.delete(ARRIVAL_HIGHLIGHT);
    unlight = null;
  };
}

/** Goes to the place: to its spread in Book view, to its line in one column. False when the paper on the page has not those words. */
export function goToPlace(place: TextPlace, doc: Document = document): boolean {
  return goToBox(place, doc, () => {
    const spot = findTextPlace(place, doc);
    return spot && spotBox(spot);
  });
}

/** Goes to a highlight of the paper: to the first of its marks, or to its words where none is drawn. */
export function goToMark(id: string, { paragraphId, start, quote }: PassageSegment, doc: Document = document): boolean {
  const place = { id: paragraphId, offset: start, quote: quoteFrom(quote, 0) };
  return goToBox(place, doc, () => {
    const mark = doc.querySelector(`#paper-body :is(${highlightMarks(id)})`)?.getClientRects()[0];
    if (mark) return mark;
    const spot = findTextPlace(place, doc);
    return spot && spotBox(spot);
  });
}

function goToBox(place: TextPlace, doc: Document, boxNow: () => DOMRect | null): boolean {
  const box = boxNow();
  if (!box) return false;
  const book = doc.querySelector<HTMLElement>('.reader-book[data-active="true"]');
  const pages = book?.querySelector<HTMLElement>(".reader-book-pages");
  const columns = pages?.querySelector("#paper-body > section");
  if (book && pages && columns) {
    const step = pages.clientWidth + (parseFloat(getComputedStyle(columns).columnGap) || 0);
    const from = pages.getBoundingClientRect();
    pages.scrollTo({ left: Math.max(0, Math.floor((box.left - from.left + pages.scrollLeft + SAME_PX) / step)) * step, behavior: "instant" });
    bringIntoWindow(book, pages, box.top, box.bottom);
  } else {
    const scroll = (behavior: ScrollBehavior) => {
      const now = boxNow();
      if (now) window.scrollBy({ top: now.top - LANDING_PX, behavior });
    };
    scroll(scrollBehavior());
    // The pictures above it load as the page passes them: the landing is looked at again until they have.
    settleOnSection(() => (boxNow() ? { getBoundingClientRect: () => ({ top: boxNow()?.top ?? 0 }), scrollIntoView: () => scroll("instant") } : null));
  }
  light(place, doc);
  return true;
}
