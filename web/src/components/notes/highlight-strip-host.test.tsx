import { readFileSync } from "node:fs";
import { resolve } from "node:path";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

// P11-17b rule 2 (owner item 8; B P11-04 §5; ruling §1h.112 D3): the host of the highlight's colour strip. While `useHighlightStrip` names a highlight it stands the
// strip by the marked words NOW (re-read on scroll, on resize and when a card opens or closes, one animation frame each), just above their first line by the rule the
// selection's actions follow (the owner, 2026-12-29); goes the moment no part of its mark is on show (P11-27 rule 3) or the mark is gone; takes the Escape that hides it
// (the page's own Escape is "back to the briefing"); and goes with the paper.
// The host runs on the staged hook runtime (no DOM in this suite); `document` and `window` are recorders, the mark is a box the test moves.
// The strip itself is tested where it stands (`highlight-strip.test.tsx`). Every text is invented.
vi.mock("react", async (importOriginal) => {
  const actual = await importOriginal<typeof import("react")>();
  const { stagedRuntime } = await import("@/test-support/staged-runtime");
  const hooks = stagedRuntime.hooks;
  return {
    ...actual,
    ...hooks,
    // The runtime has no useSyncExternalStore: the snapshot is read at render and a change renders again.
    useSyncExternalStore<T>(subscribe: (notify: () => void) => () => void, getSnapshot: () => T): T {
      const [, bump] = hooks.useState(0);
      hooks.useEffect(() => subscribe(() => bump((n: number) => n + 1)), [subscribe]);
      return getSnapshot();
    },
  };
});

import type { ReactElement } from "react";
import { stagedRuntime } from "@/test-support/staged-runtime";
import { useMarginStore, type MarginRect } from "@/lib/reader/margin";
import { useWindows } from "@/lib/reader/windows";
import { citableFromPaper } from "@/lib/notes/cite";
import { readingNoteFor, useNotesStore } from "@/store/notes";
import type { ViewRect } from "@/components/reader/paper-body";
import { toolbarPlace } from "@/components/reader/selection-toolbar";
import type { Paper } from "@/types";
import { HighlightStrip, useHighlightStrip } from "./highlight-strip";
import { HighlightStripHost, STRIP_SIZE, markPieces, takeStripEscape } from "./highlight-strip-host";

const read = (path: string) => readFileSync(resolve(process.cwd(), path), "utf8");
const HOST = read("src/components/notes/highlight-strip-host.tsx");
const code = (source: string) =>
  source
    .replace(/\/\*[\s\S]*?\*\//g, "")
    .split("\n")
    .filter((line) => !line.trimStart().startsWith("//"))
    .join("\n");

const PAPER = { id: "p1", title: "A Paper", authors: ["Ann Lee"], publishedDate: "2024" } as unknown as Paper;
/** The margin a shell would register: 280 px wide at the right, the masthead's foot down to the legend's strip. */
const MARGIN: MarginRect = { left: 1000, width: 280, top: 48, bottom: 860 };
const VIEW = { width: 1440, height: 900 };
const line = (top: number, left = 400): ViewRect => ({ left, top, right: left + 300, bottom: top + 18 });
/** Where the strip stands for words whose first line is `first`: 6 px above it, beginning where they begin. */
const above = (first: ViewRect, height = STRIP_SIZE.height) => ({ left: first.left, top: first.top - height - 6 });

describe("markPieces — where a highlight's words are drawn, read now", () => {
  const live = (box: ViewRect) => ({ ...box, width: box.right - box.left, height: box.bottom - box.top });
  const docOf = (marks: ViewRect[][]) => {
    const asked: string[] = [];
    return { asked, doc: { querySelectorAll: (selector: string) => (asked.push(selector), marks.map((rects) => ({ getClientRects: () => rects.map(live) }))) } as unknown as Pick<Document, "querySelectorAll"> };
  };

  it("asks for the highlight's own mark and its nested parts by block id, and gives every piece of each, in reading order", () => {
    const { asked, doc } = docOf([[line(300)], [line(318, 100), line(336, 100)]]);
    expect(markPieces(doc, "h1")).toEqual([line(300), line(318, 100), line(336, 100)]);
    expect(asked).toEqual(['mark[data-highlight="h1"], mark[data-highlight-part="h1"]']);
  });

  it("leaves out a piece with no width, and is empty with no mark on the page", () => {
    expect(markPieces(docOf([[{ ...line(300), right: 400 }, line(318)]]).doc, "h1")).toEqual([line(318)]);
    expect(markPieces(docOf([]).doc, "h1")).toEqual([]);
  });
});

describe("takeStripEscape — the Escape that hides the strip", () => {
  const escape = (over: Record<string, unknown> = {}) => ({ key: "Escape", defaultPrevented: false, preventDefault: vi.fn(), stopPropagation: vi.fn(), ...over });
  const page = (over: { strip?: boolean; modal?: boolean } = {}) => ({
    querySelector: (selector: string) => (selector === "[data-highlight-strip]" ? (over.strip === false ? null : {}) : selector === '[aria-modal="true"]' && over.modal ? {} : null),
  });

  beforeEach(() => useHighlightStrip.setState({ id: "h1", top: 300 }));
  afterEach(() => useHighlightStrip.setState({ id: null, top: 0 }));

  it("hides the strip and takes the key, so the page's back never sees it", () => {
    const event = escape();
    expect(takeStripEscape(event, page())).toBe(true);
    expect(event.preventDefault).toHaveBeenCalledTimes(1);
    expect(event.stopPropagation).toHaveBeenCalledTimes(1);
    expect(useHighlightStrip.getState().id).toBeNull();
  });

  it("leaves the key when no strip stands, when it was handled already, when a modal dialog is over the page, and for every other key", () => {
    for (const [name, event, doc] of [
      ["no strip", escape(), page({ strip: false })],
      ["handled", escape({ defaultPrevented: true }), page()],
      ["modal", escape(), page({ modal: true })],
      ["another key", escape({ key: "Enter" }), page()],
    ] as const) {
      expect(takeStripEscape(event, doc), name).toBe(false);
      expect(event.preventDefault, name).not.toHaveBeenCalled();
      expect(useHighlightStrip.getState().id, name).toBe("h1");
    }
  });
});

// ── The host ───────────────────────────────────────────────────────────────

type Listener = (event: unknown) => void;
let docListeners: Map<string, Set<Listener>>;
let winListeners: Map<string, Set<Listener>>;
let frames: Array<(time: number) => void>;
let askedFrames: number;
let mark: ViewRect | null;
/** P11-27: the lines of the mark after its first, for a highlight that runs over more than one line. */
let extraLines: ViewRect[];
let cards: ViewRect[];
let stripThere: boolean;
/** The strip's own size once it is drawn; null before. */
let drawn: { width: number; height: number } | null;
/** The spread on show in Book view; null in any other. */
let spread: ViewRect | null;
const fire = (map: Map<string, Set<Listener>>, type: string, event?: unknown) => [...(map.get(type) ?? [])].forEach((one) => one(event));

function stubPage() {
  docListeners = new Map();
  winListeners = new Map();
  frames = [];
  askedFrames = 0;
  mark = null;
  extraLines = [];
  cards = [];
  stripThere = false;
  drawn = null;
  spread = null;
  const track = (map: Map<string, Set<Listener>>) => ({
    addEventListener: (type: string, fn: Listener) => void map.set(type, (map.get(type) ?? new Set()).add(fn)),
    removeEventListener: (type: string, fn: Listener) => void map.get(type)?.delete(fn),
  });
  vi.stubGlobal("document", {
    ...track(docListeners),
    documentElement: {},
    querySelector: (selector: string) => {
      if (selector === "[data-highlight-strip]") return stripThere || drawn ? { getBoundingClientRect: () => drawn ?? { width: 0, height: 0 } } : null;
      if (selector.includes(".reader-book-pages")) return spread ? { getBoundingClientRect: () => spread } : null;
      return null;
    },
    querySelectorAll: (selector: string) => {
      if (selector.startsWith("mark[data-highlight")) return mark ? [{ getClientRects: () => [mark, ...extraLines] }] : [];
      return cards.map((one) => ({ getBoundingClientRect: () => ({ ...one, width: one.right - one.left, height: one.bottom - one.top }) }));
    },
  });
  vi.stubGlobal("window", {
    ...track(winListeners),
    innerWidth: VIEW.width,
    innerHeight: VIEW.height,
    requestAnimationFrame: (cb: (time: number) => void) => {
      askedFrames += 1;
      frames.push(cb);
      return askedFrames;
    },
    cancelAnimationFrame: (handle: number) => void handle,
  });
}

/** React's renders after a change nothing discrete started: the staged runtime renders once per event. */
function settle() {
  for (let i = 0; i < 4; i += 1) stagedRuntime.event(() => {});
}

/** One animation frame: the callbacks asked for so far, inside one discrete event, then React's renders. */
function frame() {
  const run = frames.splice(0);
  stagedRuntime.event(() => run.forEach((cb) => cb(0)));
  settle();
}

/** The host a test mounted, taken down after it: its subscriptions are on stores that outlive the test. */
let standing: { unmount: () => void } | null = null;

function mountHost(paperId = "p1") {
  const mounted = stagedRuntime.mount(() => HighlightStripHost({ paperId }));
  standing = mounted;
  stagedRuntime.flush();
  settle();
  return {
    get tree(): ReactElement | null {
      return mounted.value as ReactElement | null;
    },
    get props(): { noteId: string; blockId: string } {
      return (mounted.value as ReactElement).props as never;
    },
    get place(): { left: number; top: number } {
      const { left, top } = (mounted.value as ReactElement<{ place: { left: number; top: number } }>).props.place;
      return { left, top };
    },
    /** A discrete event: the handler, then React's renders. */
    act(handler: () => void) {
      stagedRuntime.event(handler);
      settle();
    },
    unmount: () => mounted.unmount(),
  };
}

let noteId: string;
beforeEach(() => {
  useNotesStore.setState({ notes: {} });
  noteId = useNotesStore.getState().ensureReadingNote(citableFromPaper(PAPER));
  useHighlightStrip.setState({ id: null, top: 0 });
  useWindows.setState({ windows: [], clock: 0, origin: null });
  useMarginStore.setState({ rect: MARGIN });
  stubPage();
});
afterEach(() => {
  standing?.unmount();
  standing = null;
  useMarginStore.setState({ rect: null });
  useHighlightStrip.setState({ id: null, top: 0 });
  useWindows.setState({ windows: [], clock: 0, origin: null });
  vi.unstubAllGlobals();
});

describe("HighlightStripHost — raising the strip", () => {
  it("draws nothing until a highlight names the strip", () => {
    const host = mountHost();
    expect(host.tree).toBeNull();
  });

  it("stands the strip for the highlight in the paper's note, just above the marked words, beginning where they begin", () => {
    const host = mountHost();
    mark = line(300);
    host.act(() => useHighlightStrip.getState().show("h1", 300));
    expect(host.tree?.type).toBe(HighlightStrip);
    expect(host.props).toMatchObject({ noteId, blockId: "h1" });
    expect(host.props.noteId).toBe(readingNoteFor(useNotesStore.getState().notes, "p1")?.id);
    expect(host.place).toEqual(above(line(300)));
  });

  it("stands by the mark's line now, not at the height the click or the selection reported", () => {
    const host = mountHost();
    mark = line(412);
    host.act(() => useHighlightStrip.getState().show("h1", 300));
    expect(host.place).toEqual(above(line(412)));
  });

  it("draws nothing for a paper that has no note of its own: the page keys the host by the paper, and a highlight is in its paper's note", () => {
    const host = mountHost("another-paper");
    mark = line(300);
    host.act(() => useHighlightStrip.getState().show("h1", 300));
    expect(host.tree).toBeNull();
  });

});

// The owner, 2026-12-29: the box of a highlighted, bold or circled passage "should be above or beside" its words, "consistent" with the selection's actions; it stood in the
// margin at the right, clear of what the open cards hold (P11-27 rule 1, P11-38 rule 2, P11-49), and nowhere without a margin. What pinned it there is retired.
describe("HighlightStripHost — beside the marked words, as the selection's actions are", () => {
  const raise = (first: ViewRect, ...rest: ViewRect[]) => {
    mark = first;
    extraLines = rest;
    const host = mountHost();
    host.act(() => useHighlightStrip.getState().show("h1", first.top));
    return host;
  };
  const EXPLAIN: ViewRect = { left: 1000, top: 48, right: 1280, bottom: 860 };

  it("stands exactly where the selection's group would stand for the same words, the same size and the same cards", () => {
    for (const [first, last] of [
      [line(300), line(300)],
      [line(300, 820), line(354, 200)],
      [line(60), line(96, 200)],
      [line(20), line(74, 200)],
    ]) {
      cards = [EXPLAIN];
      const host = raise(first, ...(last === first ? [] : [last]));
      const bounds = { left: Math.min(first.left, last.left), top: first.top, right: Math.max(first.right, last.right), bottom: last.bottom };
      const { left, top } = toolbarPlace({ bounds, first, last, viewport: VIEW, size: STRIP_SIZE, cards })!;
      expect(host.place).toEqual({ left, top });
      host.unmount();
    }
  });

  it("begins where the words begin, on their first line, when they run over several", () => {
    expect(raise(line(300, 700), line(318, 200), line(336, 200)).place).toEqual(above(line(300, 700)));
  });

  it("goes under the last line where the masthead leaves no room above the first", () => {
    expect(raise(line(60), line(78, 200)).place).toEqual({ left: 200, top: 96 + 6 });
  });

  it("stands by the words with no margin at all, on a narrow window and on a phone", () => {
    useMarginStore.setState({ rect: null });
    for (const width of [1023, 800, 390]) {
      Object.assign(window, { innerWidth: width });
      const host = raise({ left: 20, top: 300, right: 180, bottom: 318 });
      expect(host.place).toEqual({ left: 20, top: 300 - STRIP_SIZE.height - 6 });
      host.unmount();
    }
  });

  it("stays inside the window at its right edge", () => {
    useMarginStore.setState({ rect: null });
    Object.assign(window, { innerWidth: 390 });
    expect(raise({ left: 340, top: 300, right: 380, bottom: 318 }).place.left).toBe(390 - STRIP_SIZE.width - 8);
  });

  it("keeps to the left of a card open at the right of the words", () => {
    cards = [EXPLAIN];
    expect(raise(line(300, 900)).place).toEqual({ left: 1000 - STRIP_SIZE.width - 8, top: above(line(300)).top });
  });

  it("measures itself once it is drawn: the box of bold or circled words is narrower than the colours'", () => {
    cards = [EXPLAIN];
    const host = raise(line(300, 900));
    drawn = { width: 130, height: 30 };
    host.act(() => fire(winListeners, "scroll"));
    frame();
    expect(host.place).toEqual({ left: 1000 - 130 - 8, top: 300 - 30 - 6 });
  });

  it("stands on the page of the book that is on show: above the words' first line, or under their last when they began on the page before", () => {
    spread = { left: 100, top: 48, right: 1000, bottom: 860 };
    expect(raise(line(300, 200), line(318, 200)).place).toEqual(above(line(300, 200)));
    standing?.unmount();
    expect(raise(line(800, -900), line(120, 200)).place).toEqual({ left: 200, top: 138 + 6 });
    standing?.unmount();
    expect(raise(line(300, 1400)).tree).toBeNull();
  });

  it("on a narrow screen, where the cards lie across the foot, stands above them and goes when the words are behind them", () => {
    useMarginStore.setState({ rect: { left: 8, width: 374, top: 500, bottom: 860, presentation: "bottom" } });
    Object.assign(window, { innerWidth: 390 });
    cards = [{ left: 8, top: 500, right: 382, bottom: 860 }];
    const host = raise({ left: 20, top: 480, right: 180, bottom: 498 });
    expect(host.place).toEqual({ left: 20, top: 480 - STRIP_SIZE.height - 6 });
    mark = { left: 20, top: 560, right: 180, bottom: 578 };
    host.act(() => fire(winListeners, "scroll"));
    frame();
    expect(host.tree).toBeNull();
  });
});

describe("HighlightStripHost — by its words, a frame at a time", () => {
  function raised() {
    const host = mountHost();
    mark = line(300);
    host.act(() => useHighlightStrip.getState().show("h1", 300));
    return host;
  }

  it("listens to the page's scroll (in the capture phase, so a scrolled pane counts) and to the window's resize, while the strip stands", () => {
    const host = raised();
    expect(winListeners.get("scroll")?.size).toBe(1);
    expect(winListeners.get("resize")?.size).toBe(1);
    host.act(() => useHighlightStrip.getState().hide());
    expect(winListeners.get("scroll")?.size ?? 0).toBe(0);
    expect(winListeners.get("resize")?.size ?? 0).toBe(0);
  });

  it("moves with the mark within the frame of a scroll: 200 px up, 200 px up", () => {
    const host = raised();
    mark = line(100);
    host.act(() => fire(winListeners, "scroll"));
    expect(frames).toHaveLength(1);
    frame();
    expect(host.place).toEqual(above(line(100)));
    expect(host.tree?.type).toBe(HighlightStrip);
  });

  it("asks for one frame however many scroll and resize events arrive before it (one measure per frame)", () => {
    const host = raised();
    const before = askedFrames;
    host.act(() => {
      for (let i = 0; i < 20; i += 1) fire(winListeners, "scroll");
      fire(winListeners, "resize");
    });
    expect(askedFrames - before).toBe(1);
    frame();
    // The next scroll asks again.
    host.act(() => fire(winListeners, "scroll"));
    expect(askedFrames - before).toBe(2);
  });

  // P11-27 rule 3 (ruling §1h.123): the strip leaves with its words, and does not come back by itself.
  it("stays while a pixel of the mark is on show under the masthead, and goes the moment it is out, however near: it is gone for good", () => {
    const host = raised();
    mark = { left: 400, top: 31, right: 700, bottom: 49 };
    host.act(() => fire(winListeners, "scroll"));
    frame();
    expect(host.place).toEqual({ left: 400, top: 49 + 6 });
    for (const out of [{ left: 400, top: 30, right: 700, bottom: 48 }, line(VIEW.height)]) {
      mark = out;
      host.act(() => fire(winListeners, "scroll"));
      frame();
      expect(host.tree).toBeNull();
      // Gone for good: the store no longer names it, so scrolling back does not bring it up; a click on the mark does.
      expect(useHighlightStrip.getState().id).toBeNull();
      mark = line(300);
      host.act(() => fire(winListeners, "scroll"));
      frame();
      expect(host.tree).toBeNull();
      host.act(() => useHighlightStrip.getState().show("h1", 300));
      expect(host.place).toEqual(above(line(300)));
    }
  });

  it("goes when a mark over several paragraphs has pieces above the window and below it, and none in it", () => {
    const host = raised();
    mark = line(-200);
    extraLines = [line(1300)];
    host.act(() => fire(winListeners, "scroll"));
    frame();
    expect(host.tree).toBeNull();
  });

  it("goes when the mark is gone from the page (the passage was lost, the tab changed)", () => {
    const host = raised();
    mark = null;
    host.act(() => fire(winListeners, "scroll"));
    frame();
    expect(host.tree).toBeNull();
    expect(useHighlightStrip.getState().id).toBeNull();
  });

  it("measures again when a card opens or closes: the text makes room for it, and the strip keeps to its left", () => {
    const host = raised();
    cards = [{ left: 500, top: 48, right: 900, bottom: 860 }];
    host.act(() => useWindows.getState().open({ id: "sticky-1", kind: "sticky", title: "Note 1" }));
    frame();
    expect(host.place).toEqual({ left: 500 - STRIP_SIZE.width - 8, top: above(line(300)).top });
    cards = [];
    host.act(() => useWindows.getState().close("sticky-1"));
    frame();
    expect(host.place).toEqual(above(line(300)));
  });

  it("measures again when the margin changes (a divider drag moves the text column and so the mark)", () => {
    const host = raised();
    mark = line(344, 380);
    host.act(() => useMarginStore.setState({ rect: { ...MARGIN, width: 300 } }));
    expect(host.place).toEqual(above(line(344, 380)));
  });

  it("reads the window's size at the measure, not at the mount", () => {
    const host = raised();
    (window as unknown as { innerHeight: number }).innerHeight = 400;
    mark = line(1500);
    host.act(() => fire(winListeners, "resize"));
    frame();
    expect(host.tree).toBeNull();
  });
});

describe("HighlightStripHost — Escape, and the paper changing", () => {
  const escape = (over: Record<string, unknown> = {}) => ({ key: "Escape", defaultPrevented: false, preventDefault: vi.fn(), stopPropagation: vi.fn(), ...over });

  it("stands for Escape from the moment the host mounts, once, and goes with it", () => {
    const host = mountHost();
    expect(docListeners.get("keydown")?.size).toBe(1);
    host.unmount();
    expect(docListeners.get("keydown")?.size ?? 0).toBe(0);
  });

  it("takes the Escape that hides the strip, so the page's back to the briefing never sees it", () => {
    const host = mountHost();
    mark = line(300);
    host.act(() => useHighlightStrip.getState().show("h1", 300));
    stripThere = true;
    const event = escape();
    host.act(() => fire(docListeners, "keydown", event));
    expect(event.preventDefault).toHaveBeenCalledTimes(1);
    expect(event.stopPropagation).toHaveBeenCalledTimes(1);
    expect(useHighlightStrip.getState().id).toBeNull();
    expect(host.tree).toBeNull();
  });

  it("does not take the Escape of a page with no strip: that one is the page's", () => {
    const host = mountHost();
    const event = escape();
    host.act(() => fire(docListeners, "keydown", event));
    expect(event.preventDefault).not.toHaveBeenCalled();
    expect(event.stopPropagation).not.toHaveBeenCalled();
  });

  it("hides the strip when the host unmounts: the page keys it by the paper, and a strip never follows the reader to the next paper", () => {
    const host = mountHost();
    mark = line(300);
    host.act(() => useHighlightStrip.getState().show("h1", 300));
    expect(useHighlightStrip.getState().id).toBe("h1");
    host.unmount();
    expect(useHighlightStrip.getState().id).toBeNull();
  });
});

describe("the host's source", () => {
  it("leaves the page alone: no timer, nothing stored, nothing sent, no logging", () => {
    const c = code(HOST);
    expect(c).not.toMatch(/setTimeout|setInterval|localStorage|sessionStorage|fetch\(|console\.|scrollBy|scrollTo\(/);
  });

  it("takes the frame with `flushSync`, so the strip is repainted in the frame of the scroll that moved its mark", () => {
    expect(code(HOST)).toMatch(/flushSync\(/);
    expect(code(HOST)).toMatch(/requestAnimationFrame/);
  });
});
