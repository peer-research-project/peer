import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

// The owner, 2026-12-29: "when selecting certain words, the window for function options … should be right next to the selected words". Where the group stands, as the component does it:
// it reads the selection's first and last line from the selection and the open cards from the page, stands beside the words (`toolbarPlace`) whatever the window's width and whether or
// not a margin is registered, and reads both again when they can have moved. This suite held the group clear of the controls of the card it stood over in the margin (P11-49 rule 1);
// the group has left the margin, and that rule is the highlight strip's (`selection-toolbar.place.test.tsx`). Like the component's other flow suite it runs on the minimal hook runtime
// with a stubbed window and document; the margin is stubbed through `useMarginRect`. Every number is invented.
const stub = vi.hoisted(() => ({ margin: null as unknown }));
vi.mock("react", async (importOriginal) => {
  const actual = await importOriginal<typeof import("react")>();
  const { hookRuntime } = await import("@/test-support/hook-runtime");
  return { ...actual, ...hookRuntime.hooks };
});
vi.mock("@/lib/reader/margin", async (importOriginal) => ({
  ...(await importOriginal<typeof import("@/lib/reader/margin")>()),
  useMarginRect: () => stub.margin,
}));

import { useEffect, useState } from "react";
import type { ReactElement, ReactNode } from "react";
import { hookRuntime } from "@/test-support/hook-runtime";
import { setHighlightOffer } from "@/lib/reader/explain-offer";
import { MARGIN_CARD_SELECTOR, type MarginRect } from "@/lib/reader/margin";
import { useWindows } from "@/lib/reader/windows";
import { SelectionToolbar, type ToolbarPlace } from "./selection-toolbar";
import type { ExplainSelection } from "./paper-body";

const MARGIN: MarginRect = { left: 1080, width: 360, top: 48, bottom: 860 };
/** The words selected, in one line. */
const WORDS = { left: 300, top: 300, right: 520, bottom: 322 };
type Box = { left: number; top: number; right: number; bottom: number };
type Look = { place: ToolbarPlace | null };
/** What the group measures until it is drawn: 100 wide for each of its buttons — Explain this and Take notes here — and 46 tall. */
const GROUP = { width: 200, height: 46 };
const rowOf = (place: ToolbarPlace): Box => ({ left: place.left, top: place.top, right: place.left + GROUP.width, bottom: place.top + GROUP.height });
const meets = (a: Box, b: Box) => a.left < b.right && b.left < a.right && a.top < b.bottom && b.top < a.bottom;

let lines: Box[] = [];
let richCards: unknown[] = [];
let listeners: Map<string, Set<(event: unknown) => void>>;
const asked: string[] = [];
const fire = (type: string) => [...(listeners.get(type) ?? [])].forEach((listener) => listener({}));
const recorder = () => ({
  addEventListener: (type: string, listener: (event: unknown) => void) => void listeners.set(type, (listeners.get(type) ?? new Set()).add(listener)),
  removeEventListener: (type: string, listener: (event: unknown) => void) => void listeners.get(type)?.delete(listener),
});
function stubPage(width: number) {
  vi.stubGlobal("window", { ...recorder(), innerWidth: width, innerHeight: 900, getSelection: () => ({ isCollapsed: false, removeAllRanges: () => {} }), requestAnimationFrame: (fn: () => void) => setTimeout(fn, 0), cancelAnimationFrame: (id: number) => clearTimeout(id) });
  vi.stubGlobal("document", {
    ...recorder(),
    documentElement: { style: {} },
    querySelectorAll: (selector: string) => {
      asked.push(selector);
      return richCards;
    },
  });
  vi.stubGlobal("MutationObserver", class { observe() {} disconnect() {} });
}

const sized = (b: Box) => ({ ...b, width: b.right - b.left, height: b.bottom - b.top });
const around = (): Box => ({ left: Math.min(...lines.map((l) => l.left)), top: Math.min(...lines.map((l) => l.top)), right: Math.max(...lines.map((l) => l.right)), bottom: Math.max(...lines.map((l) => l.bottom)) });
const selection = (): ExplainSelection => ({
  sectionIndex: 1,
  paragraphIndex: 1,
  passage: "The rafting ratio rose from 0.2 to 0.7.",
  rect: lines[lines.length - 1],
  bounds: around(),
  measure: () => ({ rect: lines[lines.length - 1], bounds: around(), ...(lines.length > 1 ? { first: lines[0], last: lines[lines.length - 1] } : {}) }),
});
type Props = Parameters<typeof SelectionToolbar>[0];
const base = (): Props => ({ target: selection(), canExplain: true, onExplain: vi.fn(), onTakeNote: vi.fn() });
const viewOf = (tree: ReactNode) => (tree && typeof tree === "object" && "props" in tree ? (tree as ReactElement<{ place: Look["place"]; onExplain: () => void }>).props : null);

/** A card as the page draws it: its box and kind. What it holds is asked of it only by the highlight strip, so a question put to the card is written down. */
const card = (kind: string, box: Box) => ({
  getAttribute: (name: string) => (name === "data-margin-card" ? kind : null),
  getBoundingClientRect: () => sized(box),
  querySelector: () => null,
  firstElementChild: null,
  querySelectorAll: (selector: string) => {
    asked.push(`card:${selector}`);
    return [];
  },
});

const liveMounts: Array<{ unmount: () => void }> = [];
type Ctx = { props: Props; rerender: () => void; tree: ReactNode };
type Step = (ctx: Ctx) => void;
async function scenario(initial: Props, steps: Step[] = []) {
  const ctx: Ctx = { props: initial, rerender: () => {}, tree: null };
  const trees: ReactNode[] = [];
  const mounted = await hookRuntime.mount(() => {
    const tree = SelectionToolbar(ctx.props);
    const [step, setStep] = useState(0);
    const [, setTick] = useState(0);
    ctx.rerender = () => setTick((n) => n + 1);
    ctx.tree = tree;
    trees.push(tree);
    useEffect(() => {
      const run = steps[step];
      if (!run) return;
      run(ctx);
      setStep(step + 1);
    }, [step]);
    return tree;
  });
  liveMounts.push(mounted);
  return { trees, mounted, last: () => viewOf(trees[trees.length - 1])?.place ?? null };
}
const wait: Step = () => {};
const read = (into: Array<Look["place"]>): Step => (ctx) => void into.push(viewOf(ctx.tree)?.place ?? null);

beforeEach(() => {
  listeners = new Map();
  asked.length = 0;
  richCards = [];
  lines = [WORDS];
  stub.margin = MARGIN;
  useWindows.setState({ windows: [] });
  setHighlightOffer(false);
  stubPage(1440);
});
afterEach(() => {
  liveMounts.splice(0).forEach((one) => one.unmount());
  setHighlightOffer(false);
  useWindows.setState({ windows: [] });
  vi.unstubAllGlobals();
});

const CARD: Box = { left: 1080, top: 48, right: 1440, bottom: 860 };

describe("SelectionToolbar — right next to the selected words (the owner, 2026-12-29)", () => {
  it("stands 6 px over the words, beginning where they begin, with a margin and without one, in a narrow window and in a wide one", async () => {
    for (const width of [800, 1024, 1440]) {
      for (const margin of [null, { ...MARGIN, left: width - 360 }]) {
        stubPage(width);
        stub.margin = margin;
        const run = await scenario(base());
        const place = run.last();
        run.mounted.unmount();
        expect(place, `${width} ${margin ? "margin" : "none"}`).toEqual({ left: WORDS.left, top: WORDS.top - GROUP.height - 6, below: false });
      }
    }
  });

  it("stands beside the first line of several, not beside the box round them all: the words begin in mid-line", async () => {
    lines = [{ left: 480, top: 300, right: 700, bottom: 322 }, { left: 120, top: 329, right: 700, bottom: 351 }, { left: 120, top: 358, right: 260, bottom: 380 }];
    const run = await scenario(base());
    const place = run.last();
    run.mounted.unmount();
    expect(place).toEqual({ left: 480, top: 300 - GROUP.height - 6, below: false });
  });

  it("stands beside the first line in Book view, where the selection runs on at the head of the next page", async () => {
    lines = [{ left: 260, top: 700, right: 640, bottom: 722 }, { left: 740, top: 200, right: 860, bottom: 222 }];
    const run = await scenario(base());
    const place = run.last();
    run.mounted.unmount();
    expect(place).toEqual({ left: 260, top: 700 - GROUP.height - 6, below: false });
  });

  it("goes under the last line, where that begins, once the page has scrolled the first one up to the masthead", async () => {
    const at = (top: number): Box[] => [{ left: 480, top, right: 700, bottom: top + 22 }, { left: 120, top: top + 29, right: 260, bottom: top + 51 }];
    lines = at(300);
    const seen: Array<Look["place"]> = [];
    const run = await scenario(base(), [
      wait,
      read(seen),
      () => {
        lines = at(70);
        fire("scroll");
      },
      read(seen),
    ]);
    run.mounted.unmount();
    expect(seen).toEqual([
      { left: 480, top: 300 - GROUP.height - 6, below: false },
      { left: 120, top: 121 + 6, below: true },
    ]);
  });

  it("covers no selected line at any height of the words, with a card open beside them", async () => {
    richCards = [card("explain", CARD)];
    for (let top = 56; top <= 780; top += 60) {
      lines = [{ left: 980, top, right: 1060, bottom: top + 22 }, { left: 700, top: top + 29, right: 800, bottom: top + 51 }];
      const run = await scenario(base());
      const place = run.last()!;
      run.mounted.unmount();
      for (const line of lines) expect(meets(rowOf(place), line), String(top)).toBe(false);
      expect(meets(rowOf(place), CARD), String(top)).toBe(false);
    }
  });
});

describe("SelectionToolbar — beside an open card (the owner, 2026-12-29)", () => {
  // The words begin 100 px from the card's left edge: the group is 200 wide.
  const NEAR: Box = { left: 980, top: 300, right: 1060, bottom: 322 };

  it("moves to the left of a card that opens at the right of the words, and back when it goes: read again on a scroll", async () => {
    lines = [NEAR];
    const seen: Array<Look["place"]> = [];
    const run = await scenario(base(), [
      wait,
      read(seen),
      () => {
        richCards = [card("sticky", CARD)];
        fire("scroll");
      },
      read(seen),
      () => {
        richCards = [];
        fire("scroll");
      },
      read(seen),
    ]);
    run.mounted.unmount();
    expect(seen.map((place) => place?.left)).toEqual([980, CARD.left - 8 - GROUP.width, 980]);
    expect(seen.map((place) => place?.top)).toEqual([248, 248, 248]);
  });

  it("reads the cards again when the stack changes (a card opened, raised or closed)", async () => {
    lines = [NEAR];
    const seen: Array<Look["place"]> = [];
    const run = await scenario(base(), [
      wait,
      read(seen),
      () => {
        richCards = [card("sticky", CARD)];
        useWindows.getState().open({ id: "s1", kind: "sticky", title: "Note 1" });
      },
      wait,
      read(seen),
    ]);
    run.mounted.unmount();
    expect(seen.map((place) => place?.left)).toEqual([980, CARD.left - 8 - GROUP.width]);
  });

  it("asks the page for the cards through the margin's one selector, and no card for what it holds: it stands beside them, not over them", async () => {
    richCards = [card("notes", CARD)];
    const run = await scenario(base());
    run.mounted.unmount();
    expect(asked.length).toBeGreaterThan(0);
    for (const selector of asked) expect(selector).toBe(MARGIN_CARD_SELECTOR);
  });

  it("is still put away by a press of Explain this, a card open or none (P11-38 rule 1)", async () => {
    richCards = [card("notes", CARD)];
    const shown: boolean[] = [];
    const run = await scenario(base(), [
      wait,
      (ctx) => void shown.push(viewOf(ctx.tree) !== null),
      (ctx) => void viewOf(ctx.tree)?.onExplain(),
      wait,
      (ctx) => void shown.push(viewOf(ctx.tree) !== null),
    ]);
    run.mounted.unmount();
    expect(shown).toEqual([true, false]);
  });
});
