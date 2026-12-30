import { readFileSync } from "node:fs";
import { resolve } from "node:path";
import { createElement } from "react";
import type { ReactElement, ReactNode } from "react";
import { renderToStaticMarkup } from "react-dom/server";
import { describe, expect, it, vi } from "vitest";
import * as toolbarModule from "./selection-toolbar";
import {
  OPEN_CARD_SELECTOR,
  SELECTION_LABELS,
  SelectionToolbar,
  SelectionToolbarView,
  offeredActions,
  openCardRects,
  toolbarPlace,
} from "./selection-toolbar";
import { MARGIN_CARD_SELECTOR } from "@/lib/reader/margin";
import { STACK_Z_BASE } from "@/lib/reader/windows";

// P10-09a (review 7.1, 8.4; rubric B3; ruling §1h.78): selecting text shows one small pill just above the
// selection's first line, with two buttons: "Explain this" and "Take notes". It never covers the selected words,
// stays inside the window and clear of the masthead, and is not drawn under 768 px (the thumb bar has the explain
// cell there; "Take notes" on a phone is deferred). Every text is invented.

type Props = Record<string, unknown> & { children?: ReactNode };
function elements(node: ReactNode): ReactElement<Props>[] {
  if (Array.isArray(node)) return node.flatMap(elements);
  if (!node || typeof node !== "object" || !("props" in node)) return [];
  const element = node as ReactElement<Props>;
  return [element, ...elements(element.props.children)];
}

const SIZE = { width: 220, height: 32 };
const VIEW = { width: 1440, height: 1000 };
const bounds = { left: 300, top: 400, right: 520, bottom: 440 };

describe("reading mark actions", () => {
  it("offers bold and circle only when the caller says the passage can be marked", () => {
    const actions = offeredActions({ onHighlight: () => {}, canHighlight: true, onBold: () => {}, onCircle: () => {}, canFormat: true });
    expect(actions).toEqual(["explain", "note", "highlight", "bold", "circle"]);
    expect(offeredActions({ onBold: () => {}, onCircle: () => {}, canFormat: false })).toEqual(["explain", "note"]);
    const html = renderToStaticMarkup(createElement(SelectionToolbarView, { place: { left: 0, top: 0, below: false }, onExplain: () => {}, onTakeNote: () => {}, onBold: () => {}, onCircle: () => {} }));
    expect(html).toContain("data-selection-bold");
    expect(html).toContain("data-selection-circle");
  });
});

describe("toolbarPlace", () => {
  it("stands just above the selection's first line, left-aligned with it", () => {
    const place = toolbarPlace({ bounds, viewport: VIEW, size: SIZE });
    expect(place).toEqual({ left: 300, top: 400 - 32 - 6, below: false });
  });

  it("keeps inside the window at the right edge", () => {
    const place = toolbarPlace({ bounds: { ...bounds, left: 1400, right: 1430 }, viewport: VIEW, size: SIZE });
    expect(place!.left + SIZE.width).toBeLessThanOrEqual(VIEW.width - 8);
    expect(place!.left).toBeGreaterThanOrEqual(8);
  });

  it("is hidden while the selection is wholly out of view, and drawn while any of it shows", () => {
    expect(toolbarPlace({ bounds: { left: 300, top: 10, right: 520, bottom: 48 }, viewport: VIEW, size: SIZE })).toBeNull();
    expect(toolbarPlace({ bounds: { left: 300, top: 1000, right: 520, bottom: 1022 }, viewport: VIEW, size: SIZE })).toBeNull();
    expect(toolbarPlace({ bounds: { left: 300, top: 40, right: 520, bottom: 70 }, viewport: VIEW, size: SIZE })).not.toBeNull();
  });

  it("goes under the selection, not over its words, when the masthead leaves no room above", () => {
    const high = { left: 300, top: 60, right: 520, bottom: 84 };
    const place = toolbarPlace({ bounds: high, viewport: VIEW, size: SIZE })!;
    expect(place.below).toBe(true);
    expect(place.top).toBeGreaterThanOrEqual(high.bottom);
  });

  it("never covers the selected words wherever it stands", () => {
    for (const top of [52, 60, 90, 400, 900]) {
      const sel = { left: 300, top, right: 520, bottom: top + 22 };
      const place = toolbarPlace({ bounds: sel, viewport: VIEW, size: SIZE })!;
      const overlapsRows = place.top < sel.bottom && place.top + SIZE.height > sel.top;
      expect(overlapsRows).toBe(false);
    }
  });

  it("is not drawn under 768 px", () => {
    expect(toolbarPlace({ bounds, viewport: { width: 390, height: 800 }, size: SIZE })).toBeNull();
    expect(toolbarPlace({ bounds, viewport: { width: 767, height: 800 }, size: SIZE })).toBeNull();
    expect(toolbarPlace({ bounds, viewport: { width: 768, height: 800 }, size: SIZE })).not.toBeNull();
  });
});

// The owner, 2026-12-29: "the window for function options … should be right next to the selected words". From 1024 px the group stood in the reader's margin, level with the
// first line, over the cards (P11-13 rule 2, P11-27 rule 1, P11-38 rule 2, P11-49); it stands beside the words at every width now, and what pinned it to the margin is retired.
describe("toolbarPlace — right next to the selected words (the owner, 2026-12-29)", () => {
  type Rect = { left: number; top: number; right: number; bottom: number };
  const rowOf = (place: { left: number; top: number }): Rect => ({ left: place.left, top: place.top, right: place.left + SIZE.width, bottom: place.top + SIZE.height });
  const meets = (a: Rect, b: Rect) => a.left < b.right && b.left < a.right && a.top < b.bottom && b.top < a.bottom;
  /** Three lines of a paragraph whose words begin at 700 in its first line and end at 380 in its last; the text's left edge is 300. */
  const lines = (top: number) => {
    const first = { left: 700, top, right: 940, bottom: top + 22 };
    const last = { left: 300, top: top + 58, right: 380, bottom: top + 80 };
    return { first, last, bounds: { left: 300, top, right: 940, bottom: top + 80 } };
  };
  /** A spread of Book view: the words begin at the foot of its left page and end at the head of its right one. */
  const spread = { first: { left: 260, top: 760, right: 640, bottom: 782 }, last: { left: 740, top: 200, right: 860, bottom: 222 }, bounds: { left: 200, top: 200, right: 1140, bottom: 782 } };

  it("goes away with its words when a page of the book is turned, and stays by the part that is on show", () => {
    const show = { left: 200, top: 150, right: 1140, bottom: 860 };
    const by = (dx: number) => {
      const moved = (r: Rect) => ({ ...r, left: r.left + dx, right: r.right + dx });
      return toolbarPlace({ first: moved(spread.first), last: moved(spread.last), bounds: moved(spread.bounds), viewport: VIEW, size: SIZE, spread: show });
    };
    expect(by(0)).toEqual({ left: 260, top: 760 - 32 - 6, below: false });
    // Turned on, or back: the words are beside the spread, though still inside the window.
    expect(by(-1000)).toBeNull();
    expect(by(1000)).toBeNull();
    // They begin on the page before: under their last line. They end on the page after: over their first.
    expect(by(-500)).toEqual({ left: 240, top: 222 + 6, below: true });
    expect(by(600)).toEqual({ left: 860, top: 760 - 32 - 6, below: false });
    // One line only, on another page.
    expect(toolbarPlace({ bounds: { left: 20, top: 400, right: 160, bottom: 422 }, viewport: VIEW, size: SIZE, spread: show })).toBeNull();
    expect(toolbarPlace({ bounds: { left: 220, top: 400, right: 360, bottom: 422 }, viewport: VIEW, size: SIZE, spread: show })).toEqual({ left: 220, top: 362, below: false });
  });

  it("stands over where the words begin, not over the text's left edge, when the first of several lines begins in mid-line", () => {
    const place = toolbarPlace({ ...lines(400), viewport: VIEW, size: SIZE });
    expect(place).toEqual({ left: 700, top: 400 - SIZE.height - 6, below: false });
  });

  it("stands beside the first line in Book view, on the page it is on, though the selection's top is on the other page", () => {
    expect(toolbarPlace({ ...spread, viewport: VIEW, size: SIZE })).toEqual({ left: 260, top: 760 - SIZE.height - 6, below: false });
  });

  it("stands under the last line, where that begins, when the masthead leaves no room over the first", () => {
    const { first, last, bounds } = lines(60);
    expect(toolbarPlace({ first, last, bounds, viewport: VIEW, size: SIZE })).toEqual({ left: 300, top: last.bottom + 6, below: true });
    // The first line has scrolled under the masthead: the words that still show end at the same last line.
    expect(toolbarPlace({ ...lines(0), viewport: VIEW, size: SIZE })).toEqual({ left: 300, top: 80 + 6, below: true });
  });

  it("covers neither the first line nor the last, at any height of the selection, and stays within a few pixels of one of them", () => {
    for (let top = 0; top <= 880; top += 8) {
      const at = lines(top);
      const place = toolbarPlace({ ...at, viewport: VIEW, size: SIZE })!;
      const row = rowOf(place);
      expect(meets(row, at.first), `first at ${top}`).toBe(false);
      expect(meets(row, at.last), `last at ${top}`).toBe(false);
      expect(place.below ? row.top - at.last.bottom : at.first.top - row.bottom, String(top)).toBe(6);
    }
  });

  it("keeps to the left of a card that stands at the right of the words, whatever height the card is at", () => {
    const words = { left: 860, top: 400, right: 1000, bottom: 422 };
    const free = toolbarPlace({ bounds: words, viewport: VIEW, size: SIZE })!;
    expect(free.left).toBe(860);
    for (const card of [
      { left: 1040, top: 48, right: 1440, bottom: 900 },
      { left: 1040, top: 380, right: 1440, bottom: 420 },
      { left: 1040, top: 700, right: 1440, bottom: 900 },
    ]) {
      const place = toolbarPlace({ bounds: words, viewport: VIEW, size: SIZE, cards: [card] })!;
      expect(place).toEqual({ left: 1040 - 8 - SIZE.width, top: free.top, below: false });
      expect(meets(rowOf(place), card)).toBe(false);
    }
  });

  it("keeps clear of the nearest card of several, and is not pushed by one it does not reach or one at the left of the words", () => {
    const words = { left: 860, top: 400, right: 1000, bottom: 422 };
    const near = { left: 1040, top: 48, right: 1240, bottom: 900 };
    const far = { left: 1240, top: 48, right: 1440, bottom: 900 };
    const left = { left: 0, top: 48, right: 300, bottom: 900 };
    const at = (cards: Rect[]) => toolbarPlace({ bounds: words, viewport: VIEW, size: SIZE, cards })!.left;
    expect(at([far, near])).toBe(1040 - 8 - SIZE.width);
    expect(at([far])).toBe(860);
    expect(at([left])).toBe(860);
    expect(at([])).toBe(860);
  });

  it("keeps clear of the card under the last line as well, measured from where that line begins", () => {
    const { first, bounds } = lines(60);
    const last = { left: 900, top: 118, right: 980, bottom: 140 };
    const place = toolbarPlace({ first, last, bounds, viewport: VIEW, size: SIZE, cards: [{ left: 1040, top: 48, right: 1440, bottom: 900 }] })!;
    expect(place).toEqual({ left: 1040 - 8 - SIZE.width, top: 146, below: true });
  });

  it("has retired the margin's place and its two modes", () => {
    const retired = toolbarModule as unknown as Record<string, unknown>;
    for (const name of ["actionsPlace", "CARD_SLACK_PX", "MODE_HYSTERESIS_PX", "clearOfHeaders", "readCardObstacles", "MARGIN_INSET_PX"]) expect(retired[name], name).toBeUndefined();
  });
});

describe("SelectionToolbarView", () => {
  it("is one pill with two buttons, Explain this and Take notes", () => {
    // P11-13 (rule 1): the labels gain "Highlight" — the third action, drawn only where the page hands a handler (below).
    expect(SELECTION_LABELS).toEqual({ explain: "Explain this", note: "Take notes", highlight: "Highlight" });
    const html = renderToStaticMarkup(createElement(SelectionToolbarView, { place: { left: 300, top: 362, below: false }, onExplain: () => {}, onTakeNote: () => {} }));
    expect(html.match(/<button\b/g)).toHaveLength(2);
    expect(html).toContain(">Explain this<");
    expect(html).toContain(">Take notes<");
    expect(html).toContain("fixed");
    expect(html).toContain("left:300px");
    expect(html).toContain("top:362px");
  });

  it("calls the page's explain action and the take-note action, and keeps the selection when pressed", () => {
    const onExplain = vi.fn();
    const onTakeNote = vi.fn();
    const tree = SelectionToolbarView({ place: { left: 0, top: 0, below: false }, onExplain, onTakeNote });
    const buttons = elements(tree).filter((el) => el.type === "button");
    expect(buttons).toHaveLength(2);
    for (const button of buttons) {
      const preventDefault = vi.fn();
      (button.props.onMouseDown as (e: unknown) => void)({ preventDefault });
      expect(preventDefault).toHaveBeenCalled();
    }
    (buttons[0].props.onClick as () => void)();
    (buttons[1].props.onClick as () => void)();
    expect(onExplain).toHaveBeenCalledTimes(1);
    expect(onTakeNote).toHaveBeenCalledTimes(1);
  });
});

describe("SelectionToolbar", () => {
  it("draws nothing without a selection", () => {
    expect(renderToStaticMarkup(createElement(SelectionToolbar, { target: null, onExplain: () => {}, onTakeNote: () => {} }))).toBe("");
  });
});

const AT = { left: 300, top: 362, below: false };

// RE-AIMED (the owner, 2026-12-29): was "Explain this only when the page can explain" (P10-08b, rule 3) — a key in this browser, or a term of the
// paper's own inside the words. Without a key a long selection mostly had the button and a short one did not, and nothing said why. It stands for
// every selection now; what a reader with no key is told is the card's (`explain-box.entry.flow.test.tsx`).
describe("Explain this stands for every selection", () => {
  const read = (path: string) => readFileSync(resolve(process.cwd(), path), "utf8").replace(/\s+/g, " ");

  it("asks the page for no condition: the toolbar takes the selection and what to do", () => {
    const page = read("src/app/papers/[id]/page.tsx");
    expect(page).toContain("<SelectionToolbar target={explainTarget} onExplain={openExplain}");
    // P12-08: a formula/nonreader reason is never sent as an Explain target.
    expect(page).toContain("<ExplainBox key={paper.id} target={explainTarget?.unavailableReason ? null : explainTarget} terms={terms} canAsk={explainCanAsk} keyNeedsSignIn={signInForKey} signInReturnTo={paperReturnPath(paper.id)}");
    expect(read("src/components/reader/selection-toolbar.tsx")).not.toContain("target?.block");
  });
});

// ── P11-13 (owner items 5 and 8; B P11-03 §2; ruling §1h.113) ───────────────────────────────────────────────────────────────
// Three actions, not two: Explain this, Take notes and Highlight. Under 768 px nothing is drawn (the thumb bar has the cells). Where they stand is `toolbarPlace`'s, above.
// Every text and number is invented.

describe("openCardRects — the cards that stand open (P11-13, rule 2)", () => {
  const el = (box: { left: number; top: number; right: number; bottom: number }) => ({
    getBoundingClientRect: () => ({ ...box, width: box.right - box.left, height: box.bottom - box.top }),
  });

  // P11-17c rule 4, RE-AIMED (§1c) from "asks for the margin's cards, the explain dock and the sticky and notes windows, until they all carry the
  // margin's attribute": every card of the margin carries `data-margin-card` now (`margin-card.markers.test.tsx` pins each, in the markup), so
  // the legacy list — `[data-explain-dock]`, `[data-sticky]`, `[data-notes-window]` — is retired and the selector is the margin's alone.
  it("asks for the margin's cards by their one marker, and for no legacy marker", () => {
    expect(OPEN_CARD_SELECTOR).toBe(MARGIN_CARD_SELECTOR);
    expect(OPEN_CARD_SELECTOR).not.toContain("[data-explain-dock]");
    expect(OPEN_CARD_SELECTOR).not.toContain("[data-sticky]");
    expect(OPEN_CARD_SELECTOR).not.toContain("[data-notes-window]");
  });

  it("reads each one's rect, and leaves out a card with no box (hidden)", () => {
    const asked: string[] = [];
    const root = {
      querySelectorAll: (selector: string) => {
        asked.push(selector);
        return [el({ left: 1080, top: 48, right: 1440, bottom: 88 }), el({ left: 0, top: 0, right: 0, bottom: 0 }), el({ left: 1080, top: 88, right: 1440, bottom: 400 })];
      },
    };
    expect(openCardRects(root as never)).toEqual([
      { left: 1080, top: 48, right: 1440, bottom: 88 },
      { left: 1080, top: 88, right: 1440, bottom: 400 },
    ]);
    expect(asked).toEqual([OPEN_CARD_SELECTOR]);
  });

  it("is empty when no card is open", () => {
    expect(openCardRects({ querySelectorAll: () => [] } as never)).toEqual([]);
  });
});

describe("offeredActions — which of the three buttons are on offer (P11-13, rule 1)", () => {
  const handler = () => {};

  it("is Explain this, Take notes and Highlight, in that order, when the page has a highlight to hand", () => {
    expect(offeredActions({ onHighlight: handler, canHighlight: true })).toEqual(["explain", "note", "highlight"]);
  });

  it("leaves Highlight out until the page passes a handler and says it can", () => {
    expect(offeredActions({})).toEqual(["explain", "note"]);
    expect(offeredActions({ onHighlight: handler })).toEqual(["explain", "note"]);
    expect(offeredActions({ onHighlight: handler, canHighlight: false })).toEqual(["explain", "note"]);
    expect(offeredActions({ canHighlight: true })).toEqual(["explain", "note"]);
  });
});

describe("SelectionToolbarView — the three actions in one row (P11-13, rule 1)", () => {
  const view = (over: Record<string, unknown> = {}) =>
    createElement(SelectionToolbarView, { place: AT, onExplain: () => {}, onTakeNote: () => {}, onHighlight: () => {}, ...over } as never);

  it("holds Explain this, Take notes and Highlight, in that order, when the page hands a highlight", () => {
    const html = renderToStaticMarkup(view());
    expect(html.match(/<button\b/g)).toHaveLength(3);
    expect(html.indexOf(">Explain this<")).toBeGreaterThan(-1);
    expect(html.indexOf(">Explain this<")).toBeLessThan(html.indexOf(">Take notes<"));
    expect(html.indexOf(">Take notes<")).toBeLessThan(html.indexOf(">Highlight<"));
    expect(html).toContain("data-selection-highlight");
  });

  it("has no Highlight until the page passes a handler (it is not wired yet)", () => {
    const none = renderToStaticMarkup(view({ onHighlight: undefined }));
    expect(none.match(/<button\b/g)).toHaveLength(2);
    expect(none).not.toContain("Highlight");
    expect(none).not.toContain("data-selection-highlight");
  });

  // RE-AIMED (the owner, 2026-12-29): was a column in the margin ("stands one under the other at the margin's height") and a row above the selection. It is the row everywhere.
  it("is one row, fixed at the place it is given, whatever that is: a toolbar named Selection actions, never a column", () => {
    for (const place of [AT, { left: 1088, top: 400, below: true }]) {
      const html = renderToStaticMarkup(view({ place }));
      expect(html).toContain(`left:${place.left}px`);
      expect(html).toContain(`top:${place.top}px`);
      expect(html).toContain("fixed");
      expect(html).toContain('role="toolbar"');
      expect(html).toContain('aria-label="Selection actions"');
      expect(html).not.toContain("flex-col");
      expect(html).not.toContain("aria-orientation");
    }
    const css = readFileSync(resolve(process.cwd(), "src/components/reader/selection-toolbar.css"), "utf8");
    const group = css.match(/^\.reader-selection-toolbar \{[^}]*\}/m)?.[0];
    expect(group).toContain("display: flex;");
    expect(css).not.toMatch(/flex-direction|data-mode/);
  });

  it("calls the three handlers, each from its own button, and every press keeps the selection", () => {
    const onExplain = vi.fn();
    const onTakeNote = vi.fn();
    const onHighlight = vi.fn();
    const tree = SelectionToolbarView({ place: AT, onExplain, onTakeNote, onHighlight });
    const buttons = elements(tree).filter((el) => el.type === "button");
    expect(buttons).toHaveLength(3);
    for (const button of buttons) {
      const preventDefault = vi.fn();
      (button.props.onMouseDown as (e: unknown) => void)({ preventDefault });
      expect(preventDefault).toHaveBeenCalled();
    }
    (buttons[2].props.onClick as () => void)();
    expect([onExplain.mock.calls.length, onTakeNote.mock.calls.length, onHighlight.mock.calls.length]).toEqual([0, 0, 1]);
    (buttons[0].props.onClick as () => void)();
    (buttons[1].props.onClick as () => void)();
    expect([onExplain.mock.calls.length, onTakeNote.mock.calls.length, onHighlight.mock.calls.length]).toEqual([1, 1, 1]);
  });

  it("uses the same uncluttered button for each action", () => {
    const markup = renderToStaticMarkup(view());
    expect(markup.match(/class="reader-selection-action"/g)).toHaveLength(3);
    expect(markup).not.toContain("border-t");
    expect(markup).not.toContain("border-l");
  });
});

describe("the toolbar's use of the margin (P11-13; ruling §1h.113 (d))", () => {
  const toolbar = readFileSync(resolve(process.cwd(), "src/components/reader/selection-toolbar.tsx"), "utf8").replace(/\s+/g, " ");

  // RE-AIMED (the owner, 2026-12-29): it read `placeInMargin` too, for a place in the margin. It reads the margin only to measure again when that moves.
  it("reads the margin through C P11-10's contract, `useMarginRect`, stands nowhere in it, and builds no margin of its own", () => {
    expect(toolbar).toContain('from "@/lib/reader/margin"');
    expect(toolbar).toContain("useMarginRect()");
    expect(toolbar).not.toContain("placeInMargin(");
    expect(toolbar).not.toContain("readMargin");
    expect(toolbar).not.toContain("registerMargin");
  });

  it("reserves nothing and writes nothing on the page: the margin is empty until a selection, and the toolbar leaves it so", () => {
    expect(toolbar).not.toContain("reserveDock");
    expect(toolbar).not.toContain("setProperty");
    expect(toolbar).not.toContain("--explain-dock");
  });
});

// ── P11-27 rule 1 (ruling §1h.122) ────────────────────────────────────────────────────────────────────────────────────────────────────────────────────────
// The group is its own surface, above every card in z-order. It keeps to the left of the cards (`toolbarPlace`), and where a window leaves it no room to, it is over the card and not
// under it. (That it never left the margin is retired: the owner, 2026-12-29.)
describe("SelectionToolbarView — the group's own surface over a card (P11-27 rule 1)", () => {
  const html = () => renderToStaticMarkup(createElement(SelectionToolbarView, { place: AT, onExplain: () => {}, onTakeNote: () => {}, onHighlight: () => {} }));
  const classes = (markup: string) => (markup.match(/^<div[^>]*class="([^"]*)"/)?.[1] ?? "").split(/\s+/);

  it("stands above every card of the stack in z-order: its z is over the stack's, whose first card is `STACK_Z_BASE` and one more for each card", () => {
    const z = Number(classes(html()).find((c) => c.startsWith("z-["))?.match(/\d+/)?.[0]);
    expect(z).toBeGreaterThan(STACK_Z_BASE + 9);
    // …and under the page's dialogs (the figure's lightbox and the key sheet stand at z-[80]).
    expect(z).toBeLessThan(80);
  });

  it("is its own surface: the theme's surface colour (opaque, no tint from the card under it), a border and a shadow", () => {
    const c = classes(html());
    expect(c).toContain("bg-surface");
    expect(c).toContain("border");
    expect(c).toContain("border-border-strong");
    expect(c).toContain("shadow-card-hover");
    for (const token of c) expect(token).not.toMatch(/^bg-surface\/|^opacity-|^backdrop-/);
  });
});

describe("the group's own size (P11-38 follow-up)", () => {
  const toolbar = readFileSync(resolve(process.cwd(), "src/components/reader/selection-toolbar.tsx"), "utf8").replace(/\s+/g, " ");

  // `offsetHeight` rounds: a group 88.28 px tall was taken for 88, and standing just above a header (its foot at the header's top) it reached 0.28 px into it.
  it("reads its size from its rect, not from the rounded `offsetWidth` and `offsetHeight`, so the place just above a header is clear of it to the pixel", () => {
    expect(toolbar).toContain("getBoundingClientRect()");
    expect(toolbar).not.toContain("offsetHeight");
    expect(toolbar).not.toContain("offsetWidth");
  });
});
