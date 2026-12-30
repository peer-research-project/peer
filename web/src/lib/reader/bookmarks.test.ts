import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

// Going to a bookmark or a highlight, and finding which bookmarks stand on the spread on show (`bookmarks.ts`). The page is a stand-in: words at places in a book of
// 1,000-px spreads with a 40-px gap, or in one column. Every word is invented.

type Spot = { x: number; y: number } | null;
const spots = new Map<string, Spot>();
const page = { left: 100, top: 150, scrollLeft: 0, book: true };
const box = (spot: Spot) => spot && { left: page.left + spot.x - page.scrollLeft, top: page.top + spot.y, bottom: page.top + spot.y + 20, width: 8 };

vi.mock("./text-place", () => ({
  findTextPlace: (place: { id: string }) => (spots.get(place.id) ? { id: place.id } : null),
  spotBox: (spot: { id: string }) => box(spots.get(spot.id)!),
  rangesOfPlace: (place: { id: string }) => (spots.get(place.id) ? [place.id] : []),
  quoteFrom: (text: string) => text,
  textPlaceOf: (node: { name: string }, offset?: number, options?: { wholeWord?: boolean }) => ({ id: node.name, offset: offset ?? 0, quote: options?.wholeWord ? "whole word" : "block" }),
}));
vi.mock("./book-place", () => ({ spreadStart: vi.fn() }));
vi.mock("@/components/notes/block-marks", () => ({ domTextEnv: () => ({}) }));
vi.mock("@/components/notes/note-tags", () => ({ highlightMarks: (id: string) => `mark-${id}`, noteMarks: (n: number) => `mark-note${n}` }));
vi.mock("@/lib/notes/anchor-blocks", () => ({ readBlockText: (block: { words: string }) => ({ text: block.words }) }));
vi.mock("@/components/reader/evidence-quote", () => ({ settleOnSection: vi.fn() }));
vi.mock("./scroll-motion", () => ({ scrollBehavior: () => "smooth" }));

import { settleOnSection } from "@/components/reader/evidence-quote";
import type { Bookmark } from "@/store/bookmarks";
import { WINDOW_MOVED } from "./book-window";
import { spreadStart } from "./book-place";
import { ARRIVAL_HIGHLIGHT, BOOK_ARRIVAL, bookmarksOnShow, goToMark, goToNoteMark, goToPlace, readBookmark } from "./bookmarks";

const lit = new Map<string, unknown>();
const rolled: { top: number; behavior: string }[] = [];
const marks = new Map<string, Spot>();
/** What the window was told. */
const told: string[] = [];
const arrivals: { type: string; detail: unknown; at: number }[] = [];
const pages = {
  clientWidth: 1000,
  get scrollLeft() { return page.scrollLeft; },
  scrollTo: ({ left }: { left: number }) => void (page.scrollLeft = left),
  querySelector: () => ({}),
  dispatchEvent: ({ type, detail }: CustomEvent) => void arrivals.push({ type, detail, at: page.scrollLeft }),
  getBoundingClientRect: () => ({ left: page.left, top: page.top, width: 1000 }),
} as unknown as HTMLElement;
const book = {
  querySelector: (selector: string) => (selector === ".reader-book-pages" ? pages : { getBoundingClientRect: () => ({ bottom: 120 }) }),
  scrollIntoView: () => void (page.top = 130),
};
const doc = {
  querySelector: (selector: string) => {
    if (selector.startsWith(".reader-book[data-active")) return page.book ? book : null;
    const mark = [...marks].find(([id]) => selector.includes(`mark-${id}`))?.[1];
    return mark ? { getClientRects: () => [box(mark)] } : null;
  },
} as unknown as Document;
const place = (id: string) => ({ id, offset: 0, quote: "Some words." });

beforeEach(() => {
  vi.useFakeTimers();
  for (const map of [spots, lit, marks]) map.clear();
  rolled.length = arrivals.length = told.length = 0;
  Object.assign(page, { left: 100, top: 150, scrollLeft: 0, book: true });
  vi.mocked(settleOnSection).mockClear();
  vi.stubGlobal("getComputedStyle", () => ({ columnGap: "40px" }));
  vi.stubGlobal("window", { innerHeight: 900, dispatchEvent: (event: Event) => void told.push(event.type), scrollBy: (by: { top: number; behavior: string }) => { rolled.push(by); page.top -= by.top; } });
  vi.stubGlobal("Highlight", class { ranges: unknown[]; constructor(...ranges: unknown[]) { this.ranges = ranges; } });
  vi.stubGlobal("CSS", { highlights: lit });
});
afterEach(() => {
  vi.runAllTimers();
  vi.useRealTimers();
  vi.unstubAllGlobals();
});

describe("goToPlace in Book view", () => {
  it("opens the spread the words stand on, whichever of its two pages they are on, and lights them for a moment", () => {
    for (const [x, spread] of [[0, 0], [530, 0], [1040, 1], [1570, 1], [1038.5, 1], [5190, 4]] as const) {
      page.scrollLeft = 3 * 1040;
      spots.set("a", { x, y: 300 });
      expect(goToPlace(place("a"), doc)).toBe(true);
      expect(page.scrollLeft, `words at ${x}`).toBe(spread * 1040);
    }
    expect(lit.has(ARRIVAL_HIGHLIGHT)).toBe(true);
    vi.advanceTimersByTime(1500);
    expect(lit.size).toBe(0);
    // The whole book is in the window: it is not moved.
    expect([rolled, page.top]).toEqual([[], 150]);
  });

  it("brings the book into the window where the reader has scrolled it away", () => {
    page.top = -500;
    spots.set("a", { x: 1100, y: 40 });
    goToPlace(place("a"), doc);
    expect(page.top).toBe(130);
    // A window too low for the book: the line itself is brought to its middle.
    spots.set("b", { x: 1100, y: 1000 });
    goToPlace(place("b"), doc);
    expect(page.top + 1000).toBe(450);
  });

  it("keeps the later arrival lit when two follow each other", () => {
    spots.set("a", { x: 0, y: 0 });
    spots.set("b", { x: 0, y: 0 });
    goToPlace(place("a"), doc);
    vi.advanceTimersByTime(1000);
    goToPlace(place("b"), doc);
    vi.advanceTimersByTime(1000);
    expect((lit.get(ARRIVAL_HIGHLIGHT) as { ranges: unknown[] }).ranges).toEqual(["b"]);
  });

  it("says so, and moves nothing, when the paper has not those words", () => {
    page.scrollLeft = 1040;
    expect(goToPlace(place("gone"), doc)).toBe(false);
    expect([page.scrollLeft, rolled, lit.size]).toEqual([1040, [], 0]);
  });

  it("goes there in a browser that cannot light words", () => {
    vi.stubGlobal("Highlight", undefined);
    spots.set("a", { x: 1100, y: 0 });
    expect(goToPlace(place("a"), doc)).toBe(true);
    expect(page.scrollLeft).toBe(1040);
  });
});

describe("goToPlace in one column", () => {
  it("brings the line under the masthead, and looks at it again as the pictures above it load", () => {
    page.book = false;
    spots.set("a", { x: 0, y: 4000 });
    expect(goToPlace(place("a"), doc)).toBe(true);
    expect(rolled).toEqual([{ top: 4070, behavior: "smooth" }]);
    const find = vi.mocked(settleOnSection).mock.calls[0][0];
    // A picture above it has loaded since: it stands 300 further down.
    spots.set("a", { x: 0, y: 4300 });
    expect(find()!.getBoundingClientRect().top).toBe(380);
    find()!.scrollIntoView();
    expect(rolled[1]).toEqual({ top: 300, behavior: "instant" });
    spots.delete("a");
    expect(find()).toBeNull();
    // Each of the two said so: a card that opens with the jump makes the text narrower, and the place kept is then the one gone to.
    expect(told).toEqual([WINDOW_MOVED, WINDOW_MOVED]);
  });

  it("goes to a note at once, where a highlight is scrolled to: the note opens with it", () => {
    page.book = false;
    const words = { paragraphId: "a", start: 0, quote: "a claim" };
    spots.set("a", { x: 0, y: 4000 });
    goToNoteMark(3, words, doc);
    page.top = 150;
    goToMark("h1", words, doc);
    expect(rolled).toEqual([{ top: 4070, behavior: "instant" }, { top: 4070, behavior: "smooth" }]);
  });
});

describe("goToMark", () => {
  const segment = { paragraphId: "p1", start: 5, end: 12, quote: "a claim" };

  it("goes to the first mark of the highlight, on the spread that mark is on and not where its paragraph begins", () => {
    spots.set("p1", { x: 0, y: 0 });
    marks.set("h1", { x: 1600, y: 60 });
    expect(goToMark("h1", segment, doc)).toBe(true);
    expect(page.scrollLeft).toBe(1040);
  });

  it("goes to its words where no mark is drawn, and says so when they are gone too", () => {
    spots.set("p1", { x: 2100, y: 60 });
    expect(goToMark("h1", segment, doc)).toBe(true);
    expect(page.scrollLeft).toBe(2080);
    spots.clear();
    expect(goToMark("h1", segment, doc)).toBe(false);
  });

  it("goes to a note's words in the same way, by the note's number", () => {
    spots.set("p1", { x: 0, y: 0 });
    marks.set("note3", { x: 1600, y: 60 }).set("note1", { x: 2700, y: 60 });
    expect(goToNoteMark(3, segment, doc)).toBe(true);
    expect(page.scrollLeft).toBe(1040);
    marks.clear();
    expect([goToNoteMark(3, segment, doc), page.scrollLeft]).toEqual([true, 0]);
    spots.clear();
    expect(goToNoteMark(3, segment, doc)).toBe(false);
  });

  it("tells the book which words were gone to, once it is at their spread; one column has no book to tell", () => {
    spots.set("p1", { x: 1600, y: 60 });
    goToNoteMark(3, segment, doc);
    expect(arrivals).toEqual([{ type: BOOK_ARRIVAL, detail: { id: "p1" }, at: 1040 }]);
    page.book = false;
    goToNoteMark(3, segment, doc);
    expect(arrivals).toHaveLength(1);
  });
});

describe("the spread on show", () => {
  it("holds the bookmarks whose words are on its two pages, and no others", () => {
    page.scrollLeft = 1040;
    const all = { before: 1036, first: 1040, rounded: 1038.5, right: 1900, after: 2080 };
    for (const [id, x] of Object.entries(all)) spots.set(id, { x, y: 0 });
    const bookmarks = [...Object.keys(all), "gone"].map((id) => ({ id, place: place(id) }) as Bookmark);
    expect(bookmarksOnShow(pages, bookmarks)).toEqual(["first", "rounded", "right"]);
  });

  it("is read as its first whole word and the heading above it; a figure as a whole", () => {
    const section = { querySelector: () => ({ words: " 2 Methods " }) };
    const block = { name: "figure", closest: () => section };
    vi.mocked(spreadStart).mockReturnValue({ block, character: { node: { name: "text" }, offset: 7 }, order: 4.5 } as never);
    expect(readBookmark(pages)).toEqual({ place: { id: "text", offset: 7, quote: "whole word" }, section: "2 Methods", order: 4.5 });
    vi.mocked(spreadStart).mockReturnValue({ block, character: null, order: 5 } as never);
    expect(readBookmark(pages)).toEqual({ place: { id: "figure", offset: 0, quote: "block" }, section: "2 Methods", order: 5 });
    vi.mocked(spreadStart).mockReturnValue({ block: { name: "f", closest: () => null }, character: null, order: 0 } as never);
    expect(readBookmark(pages)?.section).toBe("");
    vi.mocked(spreadStart).mockReturnValue(null);
    expect(readBookmark(pages)).toBeNull();
  });
});
