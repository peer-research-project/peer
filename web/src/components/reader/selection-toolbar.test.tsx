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
  selectionCanExplain,
  toolbarPlace,
} from "./selection-toolbar";
import { MARGIN_CARD_SELECTOR, placeInMargin, type MarginRect } from "@/lib/reader/margin";
import { STACK_Z_BASE } from "@/lib/reader/windows";
import type { PaperTerm } from "@/lib/papers/report";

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
    const actions = offeredActions({ canExplain: false, onHighlight: () => {}, canHighlight: true, onBold: () => {}, onCircle: () => {}, canFormat: true });
    expect(actions).toEqual(["note", "highlight", "bold", "circle"]);
    expect(offeredActions({ canExplain: false, onBold: () => {}, onCircle: () => {}, canFormat: false })).toEqual(["note"]);
    const html = renderToStaticMarkup(createElement(SelectionToolbarView, { place: { left: 0, top: 0, below: false }, canExplain: false, onExplain: () => {}, onTakeNote: () => {}, onBold: () => {}, onCircle: () => {} }));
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
    for (const name of ["actionsPlace", "CARD_SLACK_PX", "MODE_HYSTERESIS_PX"]) expect(retired[name], name).toBeUndefined();
  });
});

describe("SelectionToolbarView", () => {
  it("is one pill with two buttons, Explain this and Take notes", () => {
    // P11-13 (rule 1): the labels gain "Highlight" — the third action, drawn only where the page hands a handler (below).
    expect(SELECTION_LABELS).toEqual({ explain: "Explain this", note: "Take notes", highlight: "Highlight" });
    const html = renderToStaticMarkup(createElement(SelectionToolbarView, { place: { left: 300, top: 362, below: false }, canExplain: true, onExplain: () => {}, onTakeNote: () => {} }));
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
    const tree = SelectionToolbarView({ place: { left: 0, top: 0, below: false }, canExplain: true, onExplain, onTakeNote });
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
    expect(renderToStaticMarkup(createElement(SelectionToolbar, { target: null, canExplain: true, onExplain: () => {}, onTakeNote: () => {} }))).toBe("");
  });
});

// P10-08b (rule 3; P10-08's unsettled 2): the pill offers "Explain this" only when the page can explain. With no key
// and no term of the paper's own inside the selection the explain action does nothing (a locked block is hidden, never
// shown broken — §1b), so the pill shows "Take notes" alone; with a key, both; with no key and a defined term, both
// (the Tier 0 definition). The page hands the toolbar one boolean, `canExplain`, made by `selectionCanExplain` from the
// same `definingTerm` check the explain box uses.
const AT = { left: 300, top: 362, below: false };

describe("SelectionToolbarView — Explain this only when the page can explain (P10-08b, rule 3)", () => {
  const view = (canExplain: boolean) =>
    renderToStaticMarkup(createElement(SelectionToolbarView, { place: AT, onExplain: () => {}, onTakeNote: () => {}, canExplain }));

  it("shows Take notes alone when the page cannot explain", () => {
    const html = view(false);
    expect(html.match(/<button\b/g)).toHaveLength(1);
    expect(html).toContain(">Take notes<");
    expect(html).not.toContain("Explain this");
    expect(html).not.toContain("data-selection-explain");
  });

  it("shows both when the page can explain", () => {
    const html = view(true);
    expect(html.match(/<button\b/g)).toHaveLength(2);
    expect(html).toContain(">Explain this<");
    expect(html).toContain(">Take notes<");
  });

  it("keeps the note button whole when it stands alone: the same action, the press keeps the selection, no divider on its left", () => {
    const onTakeNote = vi.fn();
    const tree = SelectionToolbarView({ place: AT, onExplain: () => {}, onTakeNote, canExplain: false });
    const buttons = elements(tree).filter((el) => el.type === "button");
    expect(buttons).toHaveLength(1);
    const preventDefault = vi.fn();
    (buttons[0].props.onMouseDown as (e: unknown) => void)({ preventDefault });
    (buttons[0].props.onClick as () => void)();
    expect(preventDefault).toHaveBeenCalled();
    expect(onTakeNote).toHaveBeenCalledTimes(1);
    expect(String(buttons[0].props.className)).not.toContain("border-l");
  });
});

describe("selectionCanExplain — the three states (P10-08b, rule 3)", () => {
  const can = selectionCanExplain;
  const rafting: PaperTerm = { term: "rafting ratio", definition: "How much of the gauge length the plates cover.", evidence: "We define the rafting ratio as the fraction of the gauge length covered by plates." };
  const peerOnly: PaperTerm = { term: "creep", definition: "Slow deformation under load.", peer: true };
  const passage = "The rafting ratio rose as the specimen crept.";

  it("is false with no key and no term of the paper's own inside the selection", () => {
    expect(can({ canAsk: false, terms: [], passage })).toBe(false);
    expect(can({ canAsk: false, terms: [peerOnly], passage: "Slow creep under load" })).toBe(false);
    expect(can({ canAsk: false, terms: [rafting], passage: "Tungsten slowed plate formation." })).toBe(false);
  });

  it("is true with a key, whatever the selection holds", () => {
    expect(can({ canAsk: true, terms: [], passage })).toBe(true);
    expect(can({ canAsk: true, terms: [rafting], passage: "Tungsten slowed plate formation." })).toBe(true);
  });

  it("is true with no key and a defined term inside the selection (the Tier 0 definition)", () => {
    expect(can({ canAsk: false, terms: [peerOnly, rafting], passage })).toBe(true);
  });

  it("is false with no selection", () => {
    expect(can({ canAsk: true, terms: [rafting], passage: null })).toBe(false);
    expect(can({ canAsk: false, terms: [rafting], passage: null })).toBe(false);
  });
});

describe("the page's hand-off (P10-08b, rule 3)", () => {
  const page = readFileSync(resolve(process.cwd(), "src/app/papers/[id]/page.tsx"), "utf8").replace(/\s+/g, " ");

  it("gives the toolbar the one boolean, made from the same key flag and terms the explain box gets", () => {
    // P12-08: a formula/nonreader reason is never sent as an Explain target.
    expect(page).toContain("canExplain={selectionCanExplain({ canAsk: explainCanAsk, terms, passage: explainTarget?.unavailableReason ? null : explainTarget?.passage ?? null })}");
    expect(page).toContain("<ExplainBox key={paper.id} target={explainTarget?.unavailableReason ? null : explainTarget} terms={terms} canAsk={explainCanAsk}");
  });

  // P11-27 rule 2, RE-AIMED (§1c) twice: the view was handed the page's boolean less a heading's or a caption's selection (`explainable`: `canExplain && target?.block ===
  // undefined`); P11-42 rule 2 (ruling §1h.139 (b)) hands it the page's boolean whole, for a heading's and a caption's selection as for a paragraph's (the flow test pins all three).
  it("hands the boolean on to the pill it draws, and keeps the explain check the box's own", () => {
    const toolbar = readFileSync(resolve(process.cwd(), "src/components/reader/selection-toolbar.tsx"), "utf8").replace(/\s+/g, " ");
    expect(toolbar).toContain("const explainable = canExplain;");
    expect(toolbar).not.toContain("target?.block");
    expect(toolbar).toContain("<SelectionToolbarView place={place} canExplain={explainable}");
    expect(toolbar).toContain("definingTerm(input.terms, input.passage)");
  });
});

// ── P11-13 (owner items 5 and 8; B P11-03 §2; ruling §1h.113) ───────────────────────────────────────────────────────────────
// Three actions, not two: Explain this, Take notes and Highlight. Under 768 px nothing is drawn (the thumb bar has the cells). Where they stand is `toolbarPlace`'s, above.
// The margin's own rule for what still stands in it — the highlight strip — is `clearOfHeaders`, below. Every text and number is invented.

const MARGIN: MarginRect = { left: 1080, width: 360, top: 48, bottom: 960 };
type Box = { left: number; top: number; right: number; bottom: number };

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

  it("is Explain this, Take notes and Highlight, in that order, when the page can explain and has a highlight to hand", () => {
    expect(offeredActions({ canExplain: true, onHighlight: handler, canHighlight: true })).toEqual(["explain", "note", "highlight"]);
  });

  it("leaves Explain this out when the page cannot explain (P10-08b, unchanged), and Highlight out until the page passes a handler and says it can", () => {
    expect(offeredActions({ canExplain: false, onHighlight: handler, canHighlight: true })).toEqual(["note", "highlight"]);
    expect(offeredActions({ canExplain: true })).toEqual(["explain", "note"]);
    expect(offeredActions({ canExplain: true, onHighlight: handler })).toEqual(["explain", "note"]);
    expect(offeredActions({ canExplain: true, onHighlight: handler, canHighlight: false })).toEqual(["explain", "note"]);
    expect(offeredActions({ canExplain: true, canHighlight: true })).toEqual(["explain", "note"]);
    expect(offeredActions({ canExplain: false })).toEqual(["note"]);
  });
});

describe("SelectionToolbarView — the three actions in one row (P11-13, rule 1)", () => {
  const view = (over: Record<string, unknown> = {}) =>
    createElement(SelectionToolbarView, { place: AT, canExplain: true, onExplain: () => {}, onTakeNote: () => {}, onHighlight: () => {}, ...over } as never);

  it("holds Explain this, Take notes and Highlight, in that order, when the page hands a highlight", () => {
    const html = renderToStaticMarkup(view());
    expect(html.match(/<button\b/g)).toHaveLength(3);
    expect(html.indexOf(">Explain this<")).toBeGreaterThan(-1);
    expect(html.indexOf(">Explain this<")).toBeLessThan(html.indexOf(">Take notes<"));
    expect(html.indexOf(">Take notes<")).toBeLessThan(html.indexOf(">Highlight<"));
    expect(html).toContain("data-selection-highlight");
  });

  it("has no Highlight until the page passes a handler (it is not wired yet), and no Explain this where the page cannot explain", () => {
    const none = renderToStaticMarkup(view({ onHighlight: undefined }));
    expect(none.match(/<button\b/g)).toHaveLength(2);
    expect(none).not.toContain("Highlight");
    expect(none).not.toContain("data-selection-highlight");

    const noExplain = renderToStaticMarkup(view({ canExplain: false }));
    expect(noExplain.match(/<button\b/g)).toHaveLength(2);
    expect(noExplain).toContain(">Take notes<");
    expect(noExplain).toContain(">Highlight<");
    expect(noExplain).not.toContain("Explain this");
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
    const tree = SelectionToolbarView({ place: AT, canExplain: true, onExplain, onTakeNote, onHighlight });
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
  const html = () => renderToStaticMarkup(createElement(SelectionToolbarView, { place: AT, canExplain: true, onExplain: () => {}, onTakeNote: () => {}, onHighlight: () => {} }));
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

// ── P11-38 rule 2 (owner item 5, "一旦点击其中一个，就会显示其中一个的功能"; round 2's Theme-B walk X-5; ruling §1h.138 (a)) ──────────────────────────────────────
// What stands in the margin over a card's body never stands over a card's header row: its X, its title, its controls (Open as page, Export, zoom). Where the level place would cover
// one, it stands on the header's free part if it fits whole, else just below or just above the header; it never leaves the margin sideways. The headers are read from the cards in the
// page (`readHeaders`), the place is made from them (`clearOfHeaders`). RE-AIMED (the owner, 2026-12-29): the rule was made for the selection's group, which has left the margin; it is
// the highlight strip's now, so these tests ask `clearOfHeaders` itself, for a box of the size the group had (112 by 90). Every number is invented.
// Reached through the module's namespace, so the suite type-checks against the code as it stood before the rule.
type Zone = { box: Box; parts: Box[] };
type Cleared = { left: number; top: number; how: string };
const toolbarApi = toolbarModule as unknown as {
  clearOfHeaders?: (input: { margin: MarginRect; size: { width: number; height: number }; left: number; top: number; headers: readonly Zone[] }) => Cleared;
  readHeaders?: (root: unknown) => Zone[];
};
const sized = (box: Box) => ({ ...box, width: box.right - box.left, height: box.bottom - box.top });
const sq = (left: number, top: number, right: number, bottom: number): Box => ({ left, top, right, bottom });
const BOX = { width: 112, height: 90 };
/** Where a box of that size stands with `headers` on the page, for a line at `line`: level with it in the margin's band, unless a header is in the way. */
const placeWith = (headers: Zone[], { line = 400, margin = MARGIN }: { line?: number; margin?: MarginRect } = {}) =>
  toolbarApi.clearOfHeaders!({ margin, size: BOX, left: margin.left + 8, top: placeInMargin(margin, line, BOX.height), headers });

describe("clearOfHeaders — never over a card's header (P11-38 rule 2; ruling §1h.138 (a))", () => {
  // A sticky's header, 40 px tall at the card's top (380): the title, a long quote head, the X at the end.
  const sticky = (headline: Box = sq(1148, 392, 1330, 408)): Zone => ({
    box: sq(1080, 380, 1440, 420),
    parts: [sq(1092, 392, 1140, 408), headline, sq(1400, 380, 1440, 420)],
  });
  // The explain card's header (P11-38, follow-up): its top row only — the big X and the title, from the card's top (390) to the row's foot (443). The quoted passage under
  // the row is the card's content, like a sticky's text. `title` is what the title's words cover: the element is as wide as the row, the words are not.
  const explainRow = (title: Box = sq(1145, 417, 1424, 433)): Zone => ({ box: sq(1080, 390, 1440, 443), parts: [sq(1097, 407, 1133, 443), title] });
  const explain: Zone = explainRow();

  it("stands where it stood when no header is under it: level with the line", () => {
    const LEVEL = { left: MARGIN.left + 8, top: 400, how: "level" };
    expect(placeWith([])).toEqual(LEVEL);
    expect(placeWith([{ box: sq(1080, 600, 1440, 640), parts: [sq(1092, 612, 1140, 628)] }])).toEqual(LEVEL);
    expect(placeWith([{ box: sq(1080, 300, 1440, 340), parts: [sq(1092, 312, 1140, 328)] }])).toEqual(LEVEL);
  });

  it("stands over a card's body, level with the line, when only the body is under it", () => {
    expect(placeWith([{ box: sq(1080, 300, 1440, 340), parts: [sq(1092, 312, 1140, 328)] }]).top).toBe(400);
  });

  it("stands just below a sticky's header when the level place would cover its title (the line is inside the header: it moves less than the header is tall)", () => {
    const got = placeWith([sticky()]);
    expect(got).toEqual({ left: MARGIN.left + 8, top: 420, how: "below" });
    expect(got.top - 400).toBeLessThanOrEqual(40);
  });

  // P11-38 follow-up, RE-AIMED (§1c): was "stands just below the explain card's header block — its X, its title and the quote — whatever height of it the line is at" (a
  // block 122 px tall: the group moved up to 118 px). The header is the top row only now (the quote is the card's content), 53 px from the card's top to the row's foot.
  it("stands just below the explain card's top row — its X and its title — whatever height of it the line is at: it moves less than the row is tall", () => {
    // (From a line at the row's foot only the X's last pixel is in the group's reach: the group stands to the right of it, on the row's free part.)
    for (const line of [391, 400, 430]) {
      const got = placeWith([explain], { line });
      expect(got.top, String(line)).toBe(443);
      expect(got.how, String(line)).toBe("below");
      expect(got.top - line, String(line)).toBeLessThanOrEqual(explain.box.bottom - explain.box.top);
    }
  });

  it("leaves the quote under the row to the group: a line at the quote's height stands level over it", () => {
    for (const line of [443, 455, 480]) expect(placeWith([explain], { line }).top, String(line)).toBe(line);
  });

  // P11-49 rule 2, RE-AIMED (ruling §1h.149): was "stands level with the line, beside the title's words, when they leave room: the explain card's row has a free part, and the move
  // is nothing" (the group 90 px tall level with a line inside a 53-px row, its foot over the quote under it). The header's free part is a place only if the whole group fits
  // inside the row; the row is 53 px, the group 90, so a short title leaves no place and the group stands just below the row, as it does for a long one.
  it("stands just below the explain card's row, not level beside the title's words, though they leave room: the row (53 px) is shorter than the group (90), so its free part is no place", () => {
    const short = explainRow(sq(1145, 417, 1226, 433));
    for (const line of [391, 400, 430]) {
      const got = placeWith([short], { line });
      expect(got, String(line)).toEqual({ left: 1088, top: 443, how: "below" });
    }
  });

  // P11-49 rule 2, RE-AIMED (ruling §1h.149): was "stands on the header's free part, level with the line, when it fits whole beside the title and the X (a short quote head leaves
  // room)" — the group 90 px tall level with a line inside a 40-px header, running 70 px below the row over the card's body. The free part is a place only if the whole group fits inside
  // the header row: a 40-px row does not hold a 90-px group, however much room it leaves beside the title, so the group stands just below the header.
  it("stands just below the header, not on its free part, when the title and the X leave room beside them: the header (40 px) is shorter than the group (90)", () => {
    const got = placeWith([sticky(sq(1148, 392, 1190, 408))]);
    expect(got).toEqual({ left: 1088, top: 420, how: "below" });
    expect(got.top).toBeGreaterThanOrEqual(420);
  });

  it("stands below it, not on the free part, when the free part is narrower than the group", () => {
    const got = placeWith([sticky(sq(1148, 392, 1300, 408))]);
    expect(got.how).toBe("below");
    expect(got.top).toBe(420);
  });

  const stack: Zone[] = [
    sticky(),
    { box: sq(1080, 420, 1440, 460), parts: [sq(1092, 432, 1140, 448), sq(1148, 432, 1330, 448), sq(1400, 420, 1440, 460)] },
    { box: sq(1080, 460, 1440, 500), parts: [sq(1092, 472, 1140, 488), sq(1148, 472, 1330, 488), sq(1400, 460, 1440, 500)] },
    { box: sq(1080, 500, 1440, 536), parts: [sq(1090, 506, 1120, 530), sq(1130, 506, 1200, 530)] },
  ];

  // P11-38 follow-up, RE-AIMED (§1c): was "clears a whole stack of headers, one under the other: below the last of them, the front card's zoom row included" with the line at 400 and
  // `top` 536 (a move of 136 px). The group takes the nearest clear place now: above the stack's first header is 110 px from the line, below its last is 136, so it stands above.
  it("clears a whole stack of headers, one under the other, in the nearest clear place: above the first header at the top of the stack, below the last, the front card's zoom row included, lower in it", () => {
    const high = placeWith(stack);
    expect(high.how).toBe("above");
    expect(high.top).toBe(380 - BOX.height);
    for (const line of [470, 480]) {
      const low = placeWith(stack, { line });
      expect(low.how, String(line)).toBe("below");
      expect(low.top, String(line)).toBe(536);
    }
  });

  // P11-38 follow-up, RE-AIMED (§1c): was "moves down just far enough when the line is above the header and the group's foot would reach into it" (the header at 440, the line at 400:
  // below, 80 px). Above the header is 50 px from that line, so the group stands there; a line nearer the header's foot still goes below.
  it("moves just far enough when the line is above the header and the group's foot would reach into it: up when that is the shorter move, down when it is not", () => {
    const header: Zone = { box: sq(1080, 440, 1440, 480), parts: [sq(1092, 452, 1140, 468), sq(1148, 452, 1330, 468), sq(1400, 440, 1440, 480)] };
    const up = placeWith([header]);
    expect(up.how).toBe("above");
    expect(up.top).toBe(440 - BOX.height);
    const down = placeWith([header], { line: 430 });
    expect(down.how).toBe("below");
    expect(down.top).toBe(480);
  });

  it("takes the nearest clear place, and below when above and below are the same distance from the line", () => {
    const header: Zone = { box: sq(1080, 440, 1440, 480), parts: [sq(1092, 452, 1140, 468), sq(1148, 452, 1330, 468), sq(1400, 440, 1440, 480)] };
    // above is `440 − 90 = 350`, below is `480`: equally far from a line at 415.
    const tie = placeWith([header], { line: 415 });
    expect(tie.how).toBe("below");
    expect(tie.top).toBe(480);
    // …and for every line where the group's reach holds the header's title the move is the shorter of the two (a line higher or lower reaches only the X at the far end: the
    // group stands level, to the left of it).
    for (let line = 365; line <= 465; line += 5) {
      const got = placeWith([header], { line });
      const nearest = Math.min(Math.abs(480 - line), Math.abs(440 - BOX.height - line));
      expect(Math.abs(got.top - line), String(line)).toBe(nearest);
      expect(got.how === "below" || got.how === "above", String(line)).toBe(true);
    }
  });

  // P11-49 rule 2, RE-AIMED (ruling §1h.149): was "prefers the header's free part to either: the move is nothing, whatever the distance to the header's edges" (the group 90 tall on a
  // 40-px header's free part, `clear: "free"`, `top` the line). A group taller than the row has no free part to stand on: of just above and just below the nearer wins — here below,
  // 40 px from a line at the header's top, 10 px from one at its foot.
  it("has no free part to prefer for a group taller than the row: the move is to the header's foot, the nearer of just above and just below, whatever the line inside the header", () => {
    for (const line of [380, 390, 400, 410]) {
      const got = placeWith([sticky(sq(1148, 392, 1190, 408))], { line });
      expect(got.how, String(line)).toBe("below");
      expect(got.top, String(line)).toBe(420);
    }
  });

  it("stands just above the header when there is no room below it in the band", () => {
    const got = placeWith([{ box: sq(1080, 900, 1440, 940), parts: [sq(1092, 912, 1140, 928), sq(1148, 912, 1330, 928), sq(1400, 900, 1440, 940)] }], { line: 880 });
    expect(got.how).toBe("above");
    expect(got.top).toBe(900 - BOX.height);
  });

  it("stays level, saying it is held, when no place in the band is clear of the headers", () => {
    const wall: Zone = { box: sq(1080, 48, 1440, 960), parts: [sq(1090, 48, 1430, 960)] };
    const got = placeWith([wall]);
    expect(got.top).toBe(400);
    expect(got.how).toBe("held");
  });

  it("never leaves the margin sideways, so never stands over the centre column's words, whatever header it clears", () => {
    for (const margin of [MARGIN, { ...MARGIN, left: 1000, width: 280 }, { ...MARGIN, left: 1180, width: 260 }]) {
      const dx = margin.left - MARGIN.left;
      const shift = (z: Zone): Zone => ({ box: { ...z.box, left: z.box.left + dx, right: z.box.right + dx }, parts: z.parts.map((p) => ({ ...p, left: p.left + dx, right: p.right + dx })) });
      for (const zone of [sticky(), sticky(sq(1148, 392, 1190, 408)), explain]) {
        const got = placeWith([shift(zone)], { margin });
        expect(got.left).toBeGreaterThanOrEqual(margin.left + 8);
        expect(got.left + BOX.width).toBeLessThanOrEqual(margin.left + margin.width);
      }
    }
  });
});

describe("readHeaders — a card's header and what it holds, read from the page (P11-38 rule 2)", () => {
  type Fake = { tag: string; box: Box; text?: string; kids?: Fake[] };
  const node = (spec: Fake): Record<string, unknown> => {
    const kids = (spec.kids ?? []).map(node);
    return {
      tagName: spec.tag.toUpperCase(),
      childNodes: [...(spec.text ? [{ nodeType: 3, nodeValue: spec.text }] : []), ...kids.map(() => ({ nodeType: 1, nodeValue: null }))],
      children: kids,
      textContent: [spec.text ?? "", ...kids.map((kid) => String(kid.textContent))].join(""),
      getBoundingClientRect: () => sized(spec.box),
    };
  };
  const card = (kind: string, box: Box, head: Fake | null, zoom?: Fake) => ({
    getAttribute: (name: string) => (name === "data-margin-card" ? kind : null),
    getBoundingClientRect: () => sized(box),
    firstElementChild: head ? node(head) : null,
    querySelector: (selector: string) => (selector === "[data-figure-zoom-row]" && zoom ? node(zoom) : null),
  });
  const root = (...cards: unknown[]) => ({ querySelectorAll: () => cards });
  const read = (...cards: unknown[]) => toolbarApi.readHeaders!(root(...cards));

  // A sticky's header as the page draws it: a row; a raise button over the title and the quote head; the X.
  const stickyHead: Fake = {
    tag: "div",
    box: sq(1080, 380, 1440, 420),
    kids: [
      { tag: "button", box: sq(1080, 380, 1400, 420), kids: [{ tag: "span", box: sq(1092, 392, 1140, 408), text: "NOTE 1" }, { tag: "span", box: sq(1148, 392, 1190, 408), text: "Quote" }] },
      { tag: "button", box: sq(1400, 380, 1440, 420), kids: [{ tag: "span", box: sq(1410, 390, 1430, 410), text: "×" }] },
    ],
  };

  it("takes the card's first element as its header and the text and the controls in it as what the header holds — not the raise button's empty width", () => {
    const [zone] = read(card("sticky", sq(1080, 380, 1440, 640), stickyHead));
    expect(zone.box).toEqual(sq(1080, 380, 1440, 420));
    expect(zone.parts).toEqual(expect.arrayContaining([sq(1092, 392, 1140, 408), sq(1148, 392, 1190, 408), sq(1410, 390, 1430, 410)]));
    expect(zone.parts).not.toContainEqual(sq(1080, 380, 1400, 420));
  });

  it("counts an icon-only control (the big X, an svg in a button) as a part", () => {
    const x: Fake = { tag: "button", box: sq(1097, 407, 1133, 443), kids: [{ tag: "svg", box: sq(1105, 415, 1125, 435) }] };
    const [zone] = read(card("explain", sq(1080, 390, 1440, 920), { tag: "div", box: sq(1081, 391, 1440, 513), kids: [{ tag: "div", box: sq(1097, 407, 1424, 443), kids: [x, { tag: "p", box: sq(1145, 417, 1424, 433), text: "Explain this" }] }, { tag: "p", box: sq(1097, 455, 1424, 500), text: "the quoted words" }] }));
    expect(zone.box).toEqual(sq(1081, 391, 1440, 513));
    expect(zone.parts).toEqual(expect.arrayContaining([sq(1097, 407, 1133, 443), sq(1145, 417, 1424, 433), sq(1097, 455, 1424, 500)]));
  });

  it("adds the figure's zoom row as a second header: its controls are the card's controls", () => {
    const zones = read(card("figure", sq(1080, 48, 1440, 860), { tag: "div", box: sq(1080, 48, 1440, 88), kids: [{ tag: "span", box: sq(1092, 60, 1140, 76), text: "Figure 3" }] }, { tag: "div", box: sq(1080, 88, 1440, 124), kids: [{ tag: "button", box: sq(1090, 94, 1118, 118), text: "−" }, { tag: "button", box: sq(1200, 94, 1228, 118), text: "+" }] }));
    expect(zones.map((zone) => zone.box)).toEqual([sq(1080, 48, 1440, 88), sq(1080, 88, 1440, 124)]);
    expect(zones[1].parts).toEqual([sq(1090, 94, 1118, 118), sq(1200, 94, 1228, 118)]);
  });

  // P11-38 follow-up: the explain card's header is its top row (the one that holds the big X: `[data-explain-close]`'s parent), from the card's top to the row's foot; the quoted
  // passage under it is the card's content. The card that is behind another shows that row alone, as its first element. A card whose X is not found keeps its first element.
  const explainCard = (behind: boolean) => {
    const x = { tagName: "BUTTON", childNodes: [], children: [{ tagName: "svg", childNodes: [], children: [], getBoundingClientRect: () => sized(sq(1105, 415, 1125, 435)) }], parentElement: null as unknown, getBoundingClientRect: () => sized(sq(1097, 407, 1133, 443)) };
    const title = { tagName: "P", childNodes: [{ nodeType: 3, nodeValue: "Explain this" }], children: [], getBoundingClientRect: () => sized(sq(1145, 417, 1424, 433)) };
    const quote = { tagName: "P", childNodes: [{ nodeType: 3, nodeValue: "the quoted words" }], children: [], getBoundingClientRect: () => sized(sq(1097, 455, 1424, 500)) };
    const row = { tagName: "DIV", childNodes: [], children: [x, title], getBoundingClientRect: () => sized(sq(1097, 407, 1424, 443)) };
    x.parentElement = row;
    const block = { tagName: "DIV", childNodes: [], children: [row, quote], getBoundingClientRect: () => sized(sq(1081, 391, 1440, 513)) };
    return {
      getAttribute: (name: string) => (name === "data-margin-card" ? "explain" : null),
      getBoundingClientRect: () => sized(sq(1080, 390, 1440, 920)),
      firstElementChild: behind ? row : block,
      querySelector: (selector: string) => (selector === "[data-explain-close]" ? x : null),
    };
  };

  it("takes the explain card's top row as its header — from the card's top to the row's foot — and the X and the title as what it holds: the quote under it is the card's content", () => {
    for (const behind of [false, true]) {
      const [zone] = read(explainCard(behind));
      expect(zone.box, String(behind)).toEqual(sq(1080, 390, 1440, 443));
      expect(zone.parts, String(behind)).toEqual(expect.arrayContaining([sq(1097, 407, 1133, 443), sq(1145, 417, 1424, 433)]));
      expect(zone.parts, String(behind)).not.toContainEqual(sq(1097, 455, 1424, 500));
      expect(zone.parts.every((part) => part.bottom <= 443), String(behind)).toBe(true);
    }
  });

  it("measures a title by its words, not by its box: the element is as wide as the row, the words are as wide as they are (the free part is what the words leave)", () => {
    const title: Record<string, unknown> = { tagName: "P", childNodes: [{ nodeType: 3, nodeValue: "Explain this" }], children: [], getBoundingClientRect: () => sized(sq(1145, 417, 1424, 433)) };
    title.ownerDocument = {
      createRange: () => {
        let of: unknown = null;
        return { selectNodeContents: (node: unknown) => void (of = node), getBoundingClientRect: () => (of === title ? sized(sq(1145, 417, 1226, 433)) : sized(sq(0, 0, 0, 0))) };
      },
    };
    const head = { tagName: "DIV", childNodes: [], children: [title], getBoundingClientRect: () => sized(sq(1080, 380, 1440, 440)) };
    const [zone] = read({ getAttribute: () => "sticky", getBoundingClientRect: () => sized(sq(1080, 380, 1440, 640)), firstElementChild: head, querySelector: () => null });
    expect(zone.parts).toEqual([sq(1145, 417, 1226, 433)]);
  });

  it("keeps a control's own box, whatever its words cover: a press anywhere on a button is the button's", () => {
    const control: Record<string, unknown> = { tagName: "BUTTON", childNodes: [{ nodeType: 3, nodeValue: "×" }], children: [], getBoundingClientRect: () => sized(sq(1400, 380, 1440, 420)) };
    control.ownerDocument = { createRange: () => ({ selectNodeContents: () => {}, getBoundingClientRect: () => sized(sq(1415, 392, 1425, 408)) }) };
    const head = { tagName: "DIV", childNodes: [], children: [control], getBoundingClientRect: () => sized(sq(1080, 380, 1440, 420)) };
    const [zone] = read({ getAttribute: () => "sticky", getBoundingClientRect: () => sized(sq(1080, 380, 1440, 640)), firstElementChild: head, querySelector: () => null });
    expect(zone.parts).toEqual([sq(1400, 380, 1440, 420)]);
  });

  it("reads every card of the margin, and leaves out a card with no header, a header with no box, and a part with no box", () => {
    const zones = read(
      card("sticky", sq(1080, 380, 1440, 640), stickyHead),
      card("notes", sq(1080, 100, 1440, 300), null),
      card("sticky", sq(1080, 700, 1440, 860), { tag: "div", box: sq(0, 0, 0, 0), kids: [{ tag: "span", box: sq(0, 0, 0, 0), text: "NOTE 2" }] }),
      { getBoundingClientRect: () => sized(sq(1080, 100, 1440, 300)) },
    );
    expect(zones).toHaveLength(1);
    expect(zones[0].box).toEqual(sq(1080, 380, 1440, 420));
  });

  it("is empty with no card open, and asks the page through the margin's one selector", () => {
    const asked: string[] = [];
    expect(toolbarApi.readHeaders!({ querySelectorAll: (selector: string) => (asked.push(selector), []) })).toEqual([]);
    expect(asked).toEqual([MARGIN_CARD_SELECTOR]);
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
