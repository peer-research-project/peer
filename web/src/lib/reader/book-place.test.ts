import { describe, expect, it, vi } from "vitest";

// The owner, 2026-12-29: opening a figure in Book view must not move the reader to other pages. `keepBookPlace` over a stand-in book: every character and every figure has a
// place in a run of columns, two columns make a spread, and a narrower book holds fewer characters in a column — which is all a re-flow is. Every text and number is invented.
vi.mock("./text-place", async (original) => ({
  ...(await original<typeof import("./text-place")>()),
  textPlaceOf: (node: { data?: string; id?: string }, offset = 0) => ({ id: node.id ?? "p", offset, quote: node.data ?? "" }),
  findTextPlace: (place: { offset: number; quote: string }, doc: { redrawn?: { words: string } }) => (doc.redrawn?.words === place.quote ? { block: {}, character: { node: doc.redrawn, offset: place.offset } } : null),
}));

import { keepBookPlace, spreadStart } from "./book-place";

const GAP = 40;
const LEFT = 100;
type Kind = "p" | "figure";

/** A book of paragraphs (their length in characters) and figures (the characters they take the room of), `perColumn` characters to a column. */
function book(parts: Array<[Kind, number]>, width: number, perColumn: number) {
  const lengths = parts.map((part) => part[1]);
  const state = { width, perColumn, scrollLeft: 0, moves: [] as number[], drawnTo: Infinity, beside: false, shifted: false, top: 40, rolled: [] as number[] };
  const doc: Record<string, unknown> = {};
  const startOf = (index: number) => lengths.slice(0, index).reduce((sum, length) => sum + length, 0);
  const columnTop = (at: number) => state.top + 10 + (at % state.perColumn) / 2;
  const columnLeft = (at: number) => LEFT - state.scrollLeft + (Math.floor(at / state.perColumn) + (state.shifted ? 1 : 0)) * ((state.width - GAP) / 2 + GAP);
  const blocks = parts.map(([kind, length], index) => {
    const block: Record<string, unknown> = {
      isConnected: true,
      id: `block-${index}`,
      ownerDocument: doc,
      matches: () => kind === "p",
      getClientRects: () => {
        const rects = [];
        const from = startOf(index);
        const length = lengths[index];
        for (let column = Math.floor(from / state.perColumn); column <= Math.floor((from + length - 1) / state.perColumn); column++) rects.push({ left: columnLeft(column * state.perColumn), top: columnTop(Math.max(from, column * state.perColumn)) });
        return rects;
      },
    };
    block.closest = () => block;
    const node = { nodeType: 3, data: `paragraph ${index} `.padEnd(length, "word "), length, isConnected: true, ownerDocument: doc, parentElement: block, get from() { return startOf(index); } };
    return { block, node: kind === "p" ? node : null };
  });
  Object.assign(doc, {
    createTreeWalker: (root: unknown) => {
      const nodes = blocks.filter((one) => one.block === root && one.node).map((one) => one.node);
      return { nextNode: () => nodes.shift() ?? null };
    },
    createRange: () => {
      let node: { from: number; data: string } | null = null;
      let offset = 0;
      return {
        setStart: (n: typeof node, o: number) => void ((node = n), (offset = o)),
        setEnd: () => {},
        // White space at the end of a column draws nothing, as in a browser.
        getBoundingClientRect: () => {
          const at = node!.from + offset;
          if (offset >= node!.data.length) throw new Error("IndexSizeError");
          return { left: columnLeft(at), top: columnTop(at), height: 20, width: /\s/.test(node!.data[offset]) && (at + 1) % state.perColumn === 0 ? 0 : 8 };
        },
      };
    },
    caretPositionFromPoint: (x: number) => {
      const hit = blocks.find((one) => one.node && x >= one.node.from && x < one.node.from + one.node.length);
      return hit ? { offsetNode: hit.node, offset: x - hit.node!.from } : null;
    },
  });
  const el = {
    ownerDocument: doc,
    get clientWidth() { return state.width; },
    clientHeight: 700,
    get scrollLeft() { return state.scrollLeft; },
    get scrollWidth() { return Math.max(state.width, state.drawnTo); },
    contains: () => true,
    getBoundingClientRect: () => ({ left: LEFT, top: state.top, width: state.width }),
    querySelectorAll: () => blocks.map((one) => one.block),
    scrollTo: ({ left }: { left: number }) => {
      state.scrollLeft = left;
      state.moves.push(left);
    },
  } as unknown as HTMLElement;
  const step = () => state.width + GAP;
  let marks = step();
  /** The snap points move to the new spreads: the browser keeps the spread it was on, by its number. */
  const paged = () => {
    if (state.scrollLeft % marks === 0) state.scrollLeft = (state.scrollLeft / marks) * step();
    marks = step();
  };
  return {
    el, state, doc, blocks, step,
    page: () => state.scrollLeft / step() + 1,
    open: (page: number) => void (state.scrollLeft = (page - 1) * step()),
    /** The book is as wide as this now, and its offset is what it was; narrower than it was made, a card stands beside it. */
    resize: (nextWidth: number, nextPerColumn: number) => {
      state.beside = nextWidth < width;
      state.width = nextWidth;
      state.perColumn = nextPerColumn;
    },
    /** A picture came in: this part takes the room of so many characters now. */
    grow: (index: number, length: number) => void (lengths[index] = length),
    layout: () => ({
      step: step(), height: state.perColumn / 2, beside: state.beside, shifted: state.shifted, paged, shift: (on: boolean) => void ((state.shifted = on), paged()),
      /** A window that shows from 100 down, and a book whose own place in it is 110. */
      show: (top: number) => void (top < 100 && (state.rolled.push(110 - state.top), (state.top = 110))),
      scrollBy: (dy: number) => void (state.rolled.push(dy), (state.top -= dy)),
    }),
    /** The characters on show, first and past the last. */
    shown: () => [0, 2].map((column) => ((state.scrollLeft / step()) * 2 + column - (state.shifted ? 1 : 0)) * state.perColumn),
  };
}

// Twenty spreads of 2 x 1,000 characters; beside a card a column holds 700, so there are 29.
const WIDE = [1340, 1000] as const;
const NARROW = [960, 700] as const;
const paper = () => book(Array.from({ length: 40 }, () => ["p", 1000] as [Kind, number]), ...WIDE);
const press = (target: unknown, clientX = 0) => ({ target: target as EventTarget, clientX, clientY: 300 });

describe("keepBookPlace — a re-flow (a card opened beside the book, a divider, the text's size)", () => {
  it("keeps the words on show, not the number of the spread", () => {
    for (let page = 1; page <= 20; page++) {
      const b = paper();
      const place = keepBookPlace();
      b.open(page);
      place.hold(b.el, b.layout());
      const [from, to] = b.shown();
      b.resize(...NARROW);
      place.follow(b.el, b.layout());
      const [nowFrom, nowTo] = b.shown();
      const kept = Math.min(to, nowTo) - Math.max(from, nowFrom);
      // At least half of the 2,000 characters that were on show still are.
      expect(kept, `page ${page}`).toBeGreaterThanOrEqual(1000);
      expect(Number.isInteger(b.page())).toBe(true);
    }
  });

  it("gives back the very spread when the card closes again, and does not drift through a divider dragged to and fro", () => {
    for (let page = 1; page <= 20; page++) {
      const b = paper();
      const place = keepBookPlace();
      b.open(page);
      place.hold(b.el, b.layout());
      for (const size of [NARROW, [900, 610], [1100, 830], NARROW, WIDE] as const) {
        b.resize(...(size as [number, number]));
        place.follow(b.el, b.layout());
      }
      expect(b.page()).toBe(page);
    }
  });

  it("stays on a spread whose picture comes in late and pushes the rest of it on", () => {
    for (const page of [1, 5]) {
      const start = (page - 1) * 2000;
      const b = book([["p", start || 1], ["p", 300], ["figure", 20], ["p", 200], ["figure", 20], ["p", 30000]], ...WIDE);
      const place = keepBookPlace();
      b.open(page);
      place.hold(b.el, b.layout());
      // Together they push the top of the right-hand page past the end of the spread.
      b.grow(2, 640);
      b.grow(4, 640);
      place.follow(b.el, b.layout());
      expect(b.page(), `page ${page}`).toBe(page);
    }
  });

  it("opens at its own spreads when the window is narrower and no card stands, at the one that holds the middle of what was on show", () => {
    const b = paper();
    const place = keepBookPlace();
    b.open(2);
    place.hold(b.el, b.layout());
    b.resize(...NARROW);
    b.state.beside = false;
    place.follow(b.el, b.layout());
    // The spread that still holds the first words, 1,400 to 2,800, has less of the old one.
    expect([b.state.shifted, ...b.shown()]).toEqual([false, 2800, 4200]);
  });

  it("goes with its words when a picture comes in on a page before it", () => {
    const b = book([["p", 700], ["figure", 20], ["p", 30000]], ...WIDE);
    const place = keepBookPlace();
    b.open(5);
    place.hold(b.el, b.layout());
    b.grow(1, 5020);
    place.follow(b.el, b.layout());
    const [from, to] = b.shown();
    expect(from <= 14000 && 14000 < to).toBe(true);
  });

  it("does not move a book that stands at its place", () => {
    const b = paper();
    const place = keepBookPlace();
    b.open(4);
    place.hold(b.el, b.layout());
    place.follow(b.el, b.layout());
    expect(b.state.moves).toEqual([]);
  });

  it("keeps the last spread when its right-hand page is empty", () => {
    const b = book([["p", 5000]], ...WIDE);
    const place = keepBookPlace();
    b.open(3);
    place.hold(b.el, b.layout());
    b.resize(...NARROW);
    place.follow(b.el, b.layout());
    const [from, to] = b.shown();
    expect(from <= 4000 && 4000 < to).toBe(true);
    b.resize(...WIDE);
    place.follow(b.el, b.layout());
    expect(b.page()).toBe(3);
  });
});

describe("keepBookPlace — what the reader pressed", () => {
  it("keeps the figure that was opened on show, wherever on the spread it stood", () => {
    for (const before of [8000, 8400, 9000, 9500]) {
      const b = book([["p", before], ["figure", 400], ["p", 12000]], ...WIDE);
      const place = keepBookPlace();
      b.open(5);
      place.hold(b.el, b.layout());
      place.press(b.el, b.layout(), press(b.blocks[1].block));
      b.resize(...NARROW);
      place.follow(b.el, b.layout());
      const [from, to] = b.shown();
      expect(from <= before && before < to, `figure at ${before}`).toBe(true);
      b.resize(...WIDE);
      place.follow(b.el, b.layout());
      expect(b.page()).toBe(5);
    }
  });

  it("keeps the words the reader was brought to as it keeps words that were pressed, on the spread and in the window", () => {
    const went = (way: "press" | "arrive" | "hold") => {
      const b = paper();
      const place = keepBookPlace();
      b.open(3);
      b.state.top = -300;
      // Character 5,900 of the paper, near the foot of the third spread: 900 into its sixth paragraph.
      if (way === "press") place.press(b.el, b.layout(), press(null, 5903));
      else if (way === "arrive") place.arrive(b.el, b.layout(), { block: b.blocks[5].block as unknown as Element, character: { node: b.blocks[5].node as unknown as Text, offset: 903 } });
      else place.hold(b.el, b.layout());
      b.resize(...NARROW);
      place.follow(b.el, b.layout());
      return { shown: b.shown(), rolled: b.state.rolled };
    };
    const arrived = went("arrive");
    expect(arrived).toEqual(went("press"));
    expect(arrived.shown[0] <= 5903 && 5903 < arrived.shown[1]).toBe(true);
    // Without it the narrower book, held by its first words alone, would leave them on the next spread.
    expect(went("hold").shown[1]).toBeLessThanOrEqual(5903);
  });

  it("shows the figure with what stood round it: the spread's first words too, unless the figure stood too far down for both", () => {
    // The figure begins the old spread: it begins the new one, wherever the narrower columns happen to break.
    for (const before of [2000, 4000, 6000, 8000]) {
      const b = book([["p", before], ["figure", 400], ["p", 20000]], ...WIDE);
      const place = keepBookPlace();
      b.open(before / 2000 + 1);
      place.hold(b.el, b.layout());
      place.press(b.el, b.layout(), press(b.blocks[1].block));
      b.resize(...NARROW);
      place.follow(b.el, b.layout());
      const [from, to] = b.shown();
      // A column at least: the figure can stand no higher than the narrower columns let it.
      expect(Math.min(to, before + 2000) - Math.max(from, before), `figure at ${before}`).toBeGreaterThanOrEqual(700);
      expect(from <= before && before < to).toBe(true);
    }
  });

  it("opens at an odd column by a blank first page, and takes that page away with the card", () => {
    const b = paper();
    const place = keepBookPlace();
    b.open(3);
    place.hold(b.el, b.layout());
    // 4,000 stands low in the narrower book's sixth column, so it opens at the seventh; the third spread's 700 characters each: 4,200 to 5,600.
    b.resize(...NARROW);
    place.follow(b.el, b.layout());
    expect([b.state.shifted, ...b.shown()]).toEqual([false, 4200, 5600]);
    b.resize(960, 780);
    place.follow(b.el, b.layout());
    expect([b.state.shifted, ...b.shown()]).toEqual([true, 3900, 5460]);
    b.resize(961, 800);
    place.follow(b.el, b.layout());
    expect([b.state.shifted, ...b.shown()]).toEqual([true, 4000, 5600]);
    b.resize(...WIDE);
    place.follow(b.el, b.layout());
    expect([b.state.shifted, b.page()]).toEqual([false, 3]);
  });

  it("goes on from what was on show at the press, not from the spread the card was opened on", () => {
    const b = paper();
    const place = keepBookPlace();
    b.open(3);
    place.hold(b.el, b.layout());
    b.resize(...NARROW);
    place.follow(b.el, b.layout());
    place.press(b.el, b.layout(), press(null, 4603));
    b.resize(1200, 900);
    place.follow(b.el, b.layout());
    // It showed 4,200 to 5,600. The column that holds 4,200 keeps 1,200 of them, the next one 1,100.
    expect(b.shown()).toEqual([3600, 5400]);
  });

  it("opens at the spread that keeps most of what was on show when a card closes, wherever the reader had gone beside it", () => {
    for (let page = 1; page <= 28; page++) {
      const b = paper();
      const place = keepBookPlace();
      b.resize(...NARROW);
      b.open(page);
      place.hold(b.el, b.layout());
      const [from, to] = b.shown();
      b.resize(...WIDE);
      place.follow(b.el, b.layout());
      const [nowFrom, nowTo] = b.shown();
      const kept = Math.min(to, nowTo) - Math.max(from, nowFrom);
      expect(kept, `page ${page}`).toBeGreaterThanOrEqual((to - from) / 2);
    }
  });

  it("keeps the words that are being read when the card of a figure closes, though the figure comes back at the foot of the spread before them", () => {
    const b = book([["p", 3500], ["figure", 500], ["p", 6000]], ...WIDE);
    const place = keepBookPlace();
    b.resize(...NARROW);
    b.state.shifted = true;
    b.open(4);
    expect(b.shown()).toEqual([3500, 4900]);
    place.press(b.el, b.layout(), press(b.blocks[1].block));
    b.resize(...WIDE);
    place.follow(b.el, b.layout());
    expect(b.shown()).toEqual([4000, 6000]);
  });

  it("goes by the room of what was on show, not by its middle, when a figure comes back among it", () => {
    const b = book([["p", 700], ["p", 299], ["figure", 1], ["p", 8000]], ...WIDE);
    const place = keepBookPlace();
    b.resize(...NARROW);
    b.state.shifted = true;
    b.open(2);
    expect(b.shown()).toEqual([700, 2100]);
    place.hold(b.el, b.layout());
    b.resize(...WIDE);
    b.grow(2, 601);
    place.follow(b.el, b.layout());
    // From 700 to 2,700 now, its middle at 2,000: the first spread holds 1,300 of it, the second 700.
    expect(b.shown()).toEqual([0, 2000]);
  });

  it("goes with what was pressed at the foot of the book's first spread, though that spread still begins as it did", () => {
    const b = paper();
    const place = keepBookPlace();
    place.hold(b.el, b.layout());
    place.press(b.el, b.layout(), press(null, 1903));
    b.resize(...NARROW);
    place.follow(b.el, b.layout());
    expect(b.page()).toBe(2);
    b.resize(...WIDE);
    place.follow(b.el, b.layout());
    expect(b.page()).toBe(1);
  });

  it("keeps the words that were selected on show, at any point of the spread", () => {
    for (const at of [8003, 8650, 9320, 9988]) {
      const b = paper();
      const place = keepBookPlace();
      b.open(5);
      place.hold(b.el, b.layout());
      place.press(b.el, b.layout(), press(null, at));
      b.resize(...NARROW);
      place.follow(b.el, b.layout());
      const [from, to] = b.shown();
      expect(from <= at && at < to, `words at ${at}`).toBe(true);
    }
  });

  it("keeps the place it had when the press was beside the text", () => {
    const b = paper();
    const place = keepBookPlace();
    b.open(5);
    place.hold(b.el, b.layout());
    place.press(b.el, b.layout(), press(null, -1));
    b.resize(...NARROW);
    place.follow(b.el, b.layout());
    const [from, to] = b.shown();
    expect(from <= 9000 && 9000 < to).toBe(true);
  });
});

describe("keepBookPlace — the reader goes somewhere else", () => {
  it("takes the new spread as the place: a link followed or a word found while a card stands", () => {
    const b = paper();
    const place = keepBookPlace();
    b.open(16);
    place.hold(b.el, b.layout());
    b.resize(...NARROW);
    place.follow(b.el, b.layout());
    b.open(3);
    place.follow(b.el, b.layout());
    expect(b.page()).toBe(3);
    const middle = b.shown()[0] + 700;
    b.resize(...WIDE);
    place.follow(b.el, b.layout());
    const [from, to] = b.shown();
    expect(from <= middle && middle < to).toBe(true);
  });

  it("never puts back a scroll that is under way, whatever is paged again meanwhile", () => {
    const b = paper();
    const place = keepBookPlace();
    b.open(16);
    place.hold(b.el, b.layout());
    for (const x of [15310, 9310, 4300.5]) {
      b.state.scrollLeft = x;
      place.follow(b.el, b.layout());
      b.resize(...NARROW);
      place.follow(b.el, b.layout());
      b.resize(...WIDE);
      place.follow(b.el, b.layout());
      expect(b.state.scrollLeft).toBe(x);
    }
    b.open(3);
    place.follow(b.el, b.layout());
    b.resize(...NARROW);
    place.follow(b.el, b.layout());
    const [from, to] = b.shown();
    expect(from <= 5000 && 5000 < to).toBe(true);
  });

  it("does not take it for a move of the reader's when the book has become too short for its offset", () => {
    const b = paper();
    const place = keepBookPlace();
    b.open(20);
    place.hold(b.el, b.layout());
    b.resize(1340, 2000);
    b.state.drawnTo = 10 * b.step() - GAP;
    b.state.scrollLeft = b.state.drawnTo - 1340;
    place.follow(b.el, b.layout());
    expect(b.page()).toBe(10);
    b.resize(...WIDE);
    b.state.drawnTo = Infinity;
    place.follow(b.el, b.layout());
    expect(b.page()).toBe(20);
  });

  it("finds the place again in a paragraph that was drawn again; with its words gone it goes by what the spread began with, and with that gone too it stays", () => {
    const run = (gone: number[], redrawn: boolean) => {
      const b = paper();
      const place = keepBookPlace();
      b.open(16);
      place.hold(b.el, b.layout());
      for (const index of gone) {
        const old = b.blocks[index].node!;
        if (redrawn) b.doc.redrawn = { ...old, from: old.from, words: old.data, isConnected: true };
        old.isConnected = false;
        b.blocks[index].block.isConnected = false;
      }
      b.resize(...NARROW);
      place.follow(b.el, b.layout());
      return b;
    };
    const holds = (b: ReturnType<typeof paper>, at: number) => b.shown()[0] <= at && at < b.shown()[1];
    expect(holds(run([31], true), 31000)).toBe(true);
    expect(holds(run([31], false), 30500)).toBe(true);
    expect(run([30, 31], false).page()).toBe(16);
  });

  it("finds the pressed words again where their own text has been cut short in place: a note's mark takes them out of it", () => {
    for (const length of [100, 640]) {
      const b = paper();
      const place = keepBookPlace();
      b.open(5);
      place.hold(b.el, b.layout());
      place.press(b.el, b.layout(), press(null, 9640));
      const node = b.blocks[9].node!;
      b.doc.redrawn = { ...node, from: node.from, words: node.data };
      // The same node, still on the page, with what stood before the mark only.
      Object.assign(node, { data: node.data.slice(0, length), length });
      b.resize(...NARROW);
      place.follow(b.el, b.layout());
      const [from, to] = b.shown();
      expect(from <= 9640 && 9640 < to, `cut to ${length}`).toBe(true);
    }
  });

  it("forgets the place when the book is closed: it opens again where it stands", () => {
    const b = paper();
    const place = keepBookPlace();
    place.hold(b.el, b.layout());
    place.press(b.el, b.layout(), press(null, 1903));
    place.clear();
    b.resize(...NARROW);
    place.follow(b.el, b.layout());
    expect(b.page()).toBe(1);
  });
});

describe("keepBookPlace — the window", () => {
  /** Words low on their page, in a book scrolled half out of the window; beside the card they stand at the head of a column. */
  const pressedLow = (at: number, top: number) => {
    const b = paper();
    const place = keepBookPlace();
    b.open(5);
    b.state.top = top;
    place.hold(b.el, b.layout());
    place.press(b.el, b.layout(), press(null, at));
    b.resize(...NARROW);
    place.follow(b.el, b.layout());
    return { b, place };
  };

  it("brings the pressed words back into it when the re-flow has put them out of its top, and gives it back when the card closes", () => {
    const { b, place } = pressedLow(8450, -60);
    expect([b.state.top, b.state.rolled]).toEqual([110, [170]]);
    // A picture that comes in late moves nothing more.
    place.follow(b.el, b.layout());
    expect(b.state.rolled).toEqual([170]);
    b.resize(...WIDE);
    place.follow(b.el, b.layout());
    expect([b.state.top, b.page()]).toEqual([-60, 5]);
  });

  it("brings them back again where the text is made narrower twice before the card stands, and still gives the window back when it closes", () => {
    const { b, place } = pressedLow(8450, -60);
    // Low on their page for a moment, then at the head of a column in two widths after each other.
    b.resize(1100, 800);
    place.follow(b.el, b.layout());
    expect(b.state.top).toBe(-60);
    for (const [width, perColumn] of [NARROW, [900, 650]] as const) {
      b.resize(width, perColumn);
      place.follow(b.el, b.layout());
      expect(b.state.top).toBe(110);
    }
    b.resize(...WIDE);
    place.follow(b.el, b.layout());
    expect(b.state.top).toBe(-60);
  });

  it("does not put the window back over a scroll of the reader's own", () => {
    const { b, place } = pressedLow(8450, -60);
    b.state.top = 20;
    b.resize(...WIDE);
    place.follow(b.el, b.layout());
    expect([b.state.top, b.state.rolled]).toEqual([20, [170]]);
  });

  it("leaves it alone where the words are in it, and where nothing was pressed", () => {
    expect(pressedLow(8450, 100).b.state.rolled).toEqual([]);
    expect(pressedLow(-1, -60).b.state.rolled).toEqual([]);
  });
});

describe("spreadStart — what a bookmark of a spread is", () => {
  it("is the first words on it, in the middle of a paragraph too, and the figure or formula that begins it", () => {
    const b = book([["p", 3000], ["p", 1000], ["figure", 400], ["p", 9000]], ...WIDE);
    const start = () => {
      const found = spreadStart(b.el);
      return found && [b.blocks.findIndex((one) => (one.block as unknown) === found.block), found.character?.offset ?? null, Math.floor(found.order * 100) / 100];
    };
    expect(start()).toEqual([0, 0, 0]);
    b.open(2);
    // Two thirds into the first paragraph: after one that begins it, before the next.
    expect(start()).toEqual([0, 2000, 0.66]);
    b.open(3);
    expect(start()).toEqual([2, null, 2]);
    b.open(40);
    expect(spreadStart(b.el)).toBeNull();
  });
});
