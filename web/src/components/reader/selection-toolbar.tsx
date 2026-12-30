"use client";

// P10-09a (the owner's review 7.1 and 8.4; rubric B3; ruling §1h.78): select any words in the paper and a small
// pill stands just above the selection's first line, in the label face, with two buttons: "Explain this" and
// "Take notes" — the highlighter and the sticky note. It is the one place either is offered on a screen wide
// enough for a pointer; it goes when the selection goes, and it never covers the words.
//
// The page hands it the selection it already holds (`explainTarget`), the explain action (the one `e` calls)
// and the take-note action. The pill is placed in the window's pixels (fixed, outside the zoomed container),
// measured again as the page scrolls and the window resizes, from the selection's own `measure()`.
//
// "Explain this" stands for every selection, with a model key or without (the owner, 2026-12-29). P10-08b had offered it only with an AI key
// in this browser, or when the words held a term the paper itself defines — so without a key long selections mostly had it and short ones did
// not, with nothing said. The card now says what is missing (`explain-box.tsx`, `NeedsModel`).
//
// Under 768 px the pill is not drawn: the thumb bar's cell is the explain control there (§1h.66), and "Take
// notes" on a phone is deferred. The press keeps the selection: `mousedown` is not allowed to move the caret.
//
// P11-13 (the owner's items 5 and 8; B P11-03 §2; ruling §1h.113): three actions, not two — Explain this, Take notes and
// Highlight. Highlight is drawn only where the page hands a handler (`onHighlight`) and says the selection can be highlighted
// (`canHighlight`); until the page passes them it is absent. Highlight needs no key: it is a Tier 0 act.
//
// The owner, 2026-12-29 ("the window for function options … should be right next to the selected words"): the group stands beside the words at every width, as one row just
// above the selection's first line, beginning where its words begin, or under its last line where there is no room above; never over the words. It keeps to the left of
// the cards that stand at the right of the text. From 1024 px it used to stand in the reader's margin, over the cards (P11-13 rule 2, P11-27 rule 1, P11-38 rule 2, P11-49);
// that is retired, and with it the code that read what a card holds and stood clear of it: the box a click on a mark raises (the colours and Remove,
// `components/notes/highlight-strip-host.tsx`) stands beside its words by the same rule, `besideWords`.
//
// P11-27 rule 2 (X-4): a selection in a figure's caption or a section's heading is offered Take notes and Highlight like a paragraph's. Explain this was not offered
// for it then: the explain route found a passage in the paper's paragraphs only (`lib/papers/explain.ts`, `locatePassage`), so it answered "not in the paper".
// P11-42 (ruling §1h.139 (b)) offers it there too: the three actions stand for a caption's or a heading's selection as for a paragraph's.
//
// P11-38 rule 1 (owner item 5, "一旦点击其中一个，就会显示其中一个的功能"; round 2's walk X-5; ruling §1h.138 (a)): a press of Explain this ends the group's job, as Take notes and
// Highlight already do (they clear the selection, so the group goes with it). Once pressed — by the button, or by `e`, which the toolbar sees as the Explain card
// now holding the selection's passage — the group is gone until the reader makes a NEW selection. The press also ends the selection, as Take notes and Highlight do
// (`endSelection`: the browser's ranges go, and with them the page's hold on it): the card keeps its quote and keeps level with the paragraph (the page's selection
// measures its own copy of the range), and Escape's first press is the card's — the page counts a selection as standing while it holds one (P11-40, ruling §1h.138 (c)),
// so a quiet selection left behind the group would take the first Escape. A new selection object from the page, a drag that selects the same words again (the press
// changed the selection and one stands when it ends) and a double click end the wait; a press that changes no selection — a button, a tab — does not. In a window with
// no margin (under 1024 px) nothing changed then: the pill stood, and the selection with it.
//
// The owner, 2026-12-29 ("the little window containing 'explain this' should go away right after certain function in the window is clicked", "I want the highlight to
// remain during operation"): a press of ANY of the buttons puts the group away, whatever the window's width — under 1024 px the pill used to stand until the reader
// clicked elsewhere to drop the selection. The words stay lit while the card the press opened stands: not by the browser's selection, which the card's own field takes,
// but by the page (`lib/reader/held-passage.ts`).
//
// P11-47 (round 3's Theme B walk, weighed (f); ruling §1h.148 rules 1 and 2): what the group offers does not depend on how long the selection is. A selection over 1,200 characters
// in one block — a triple click on a long paragraph — gets the same three, whatever its length (the request for an explanation clips the passage at the route's cap and the card
// shows its opening words, `explain-box.tsx`).

import { useEffect, useLayoutEffect, useRef, useState } from "react";
import { IconBook } from "@/components/icons";
import "./selection-toolbar.css";
import { setHighlightOffer, setNoteOffer } from "@/lib/reader/explain-offer";
import { MARGIN_CARD_SELECTOR, useMarginRect } from "@/lib/reader/margin";
import { endSelection } from "@/lib/reader/reading-position";
import { useWindows } from "@/lib/reader/windows";
import type { ExplainSelection, ViewRect } from "./paper-body";
import { previewOf } from "./explain-box";
import { DOCK_TOP_PX, MASTHEAD_MIN_VIEWPORT_PX } from "./explain-dock";

export const SELECTION_LABELS = { explain: "Explain this", note: "Take notes", highlight: "Highlight" } as const;

export type SelectionAction = "explain" | "note" | "highlight" | "bold" | "circle";

/**
 * Which of the actions are on offer, in the order they stand: Explain this and Take notes always, Highlight only when the page hands a handler and says the selection can be highlighted. Pure.
 */
export function offeredActions(input: { onHighlight?: unknown; canHighlight?: boolean; onBold?: unknown; onCircle?: unknown; canFormat?: boolean }): SelectionAction[] {
  const highlight = typeof input.onHighlight === "function" && input.canHighlight === true;
  const bold = typeof input.onBold === "function" && input.canFormat === true;
  const circle = typeof input.onCircle === "function" && input.canFormat === true;
  return ["explain", "note", ...(highlight ? (["highlight"] as const) : []), ...(bold ? (["bold"] as const) : []), ...(circle ? (["circle"] as const) : [])];
}

/** The room between the pill and the selection's first line. */
export const TOOLBAR_GAP_PX = 6;
/** The room kept between the pill and the window's edge. */
const EDGE_PX = 8;

export interface ToolbarPlace {
  left: number;
  top: number;
  /** The box stands under the words, because there is no room above them. */
  below: boolean;
}

/** Words on the page, the window and the cards open in it, and the size of the box that is to stand beside the words. */
export interface BesideWords {
  bounds: ViewRect;
  /** The words' first line and their last, where they have more than one. */
  first?: ViewRect;
  last?: ViewRect;
  viewport: { width: number; height: number };
  size: { width: number; height: number };
  /** The rects of the open cards. */
  cards?: readonly ViewRect[];
  /** The spread on show, in Book view: a line beside it is on another page. */
  spread?: ViewRect | null;
}

/**
 * Where a small box about some words stands: just above their first line (6 px over it), beginning where the words begin; under the last line instead where the masthead
 * leaves no room above. Kept inside the window, and to the left of any card that stands at the right of the words. Null for words scrolled out of view. Pure.
 */
export function besideWords(input: BesideWords): ToolbarPlace | null {
  const { bounds, viewport, size, cards = [], spread } = input;
  const lines = [input.first ?? bounds, input.last ?? bounds].filter((line) => !spread || (line.right > spread.left && line.left < spread.right));
  if (lines.length === 0) return null;
  const [first, last = first] = lines;
  // Words that began on the page before: their first line here is not known, so the group goes under the last.
  const begins = !spread || lines.length === 2 || input.first === undefined || first === input.first;
  if (bounds.bottom <= DOCK_TOP_PX || bounds.top >= viewport.height) return null;
  const beside = (line: ViewRect) => {
    const edge = Math.min(viewport.width, ...cards.filter((card) => card.left > line.left).map((card) => card.left));
    return Math.max(EDGE_PX, Math.min(line.left, edge - size.width - EDGE_PX));
  };
  const above = first.top - size.height - TOOLBAR_GAP_PX;
  if (begins && above >= DOCK_TOP_PX + 4 && above + size.height <= viewport.height) return { left: beside(first), top: above, below: false };
  const under = Math.min(last.bottom + TOOLBAR_GAP_PX, viewport.height - size.height - EDGE_PX);
  return { left: beside(last), top: Math.max(under, DOCK_TOP_PX + 4), below: true };
}

/** Where the selection's group stands: beside the selected words. Null under 768 px too: the thumb bar has the actions there. Pure. */
export function toolbarPlace(input: BesideWords): ToolbarPlace | null {
  return input.viewport.width < MASTHEAD_MIN_VIEWPORT_PX ? null : besideWords(input);
}

/**
 * The open cards: those the margin carries, by their one marker, `data-margin-card`. P11-17c rule 4: every card of the margin carries it —
 * the explain card in front and behind, a sticky, the notes window and the figure (`margin-card.markers.test.tsx` pins each, in the markup) —
 * so the legacy list (`[data-explain-dock]`, `[data-sticky]`, `[data-notes-window]`) that stood beside it is retired. A new kind of card
 * carries the marker, or the selection's actions and the highlight strip are drawn over it.
 */
export const OPEN_CARD_SELECTOR = MARGIN_CARD_SELECTOR;

export interface OpenCards {
  /** The cards' rects, in the window's pixels; a card with no box (hidden) is left out. */
  rects: ViewRect[];
  /** What the Explain card's header says (its title and the opening words of the passage it explains), for the card that stands. */
  explainHeads: string[];
}

/** The cards of the margin that stand open, through their one marker, in one query. */
export function openCards(root: Pick<ParentNode, "querySelectorAll">): OpenCards {
  const open: OpenCards = { rects: [], explainHeads: [] };
  for (const card of Array.from(root.querySelectorAll(OPEN_CARD_SELECTOR))) {
    const { left, top, right, bottom, width, height } = card.getBoundingClientRect();
    if (!(width > 0 && height > 0)) continue;
    open.rects.push({ left, top, right, bottom });
    if (card.getAttribute?.("data-margin-card") === "explain" && card.firstElementChild) open.explainHeads.push(card.firstElementChild.textContent ?? "");
  }
  return open;
}

/** The rects of the cards that stand open, in the window's pixels; a card with no box (hidden) is left out. */
export function openCardRects(root: Pick<ParentNode, "querySelectorAll">): ViewRect[] {
  return openCards(root).rects;
}

const squash = (text: string) => text.replace(/\s+/g, " ").trim();

/** Whether the Explain card that stands (the words of its header) is explaining `passage`: its opening words are in the header. */
export function explainHeadHolds(heads: readonly string[], passage: string): boolean {
  const wanted = squash(previewOf(passage));
  return wanted !== "" && heads.some((head) => squash(head).includes(wanted));
}

export function SelectionToolbarView({
  place,
  onExplain,
  onTakeNote,
  onHighlight,
  onBold,
  onCircle,
  innerRef,
}: {
  place: ToolbarPlace;
  onExplain: () => void;
  onTakeNote: () => void;
  /** P11-13: the third action. Absent, there is no Highlight button (the page has none to hand, or it cannot highlight this selection). */
  onHighlight?: () => void;
  onBold?: () => void;
  onCircle?: () => void;
  innerRef?: (el: HTMLDivElement | null) => void;
}) {
  // A press must not move the selection: the words stay highlighted while the pill is used.
  const keep = (event: { preventDefault: () => void }) => event.preventDefault();
  return (
    <div
      ref={innerRef}
      role="toolbar"
      aria-label="Selection actions"
      data-selection-toolbar=""
      style={{ left: place.left, top: place.top }}
      className="reader-selection-toolbar fixed z-[70] bg-surface border border-border-strong shadow-card-hover"
    >
      <button type="button" data-selection-explain="" onMouseDown={keep} onClick={onExplain} className="reader-selection-action">
        <span aria-hidden="true" className="reader-selection-glyph">✦</span>
        {SELECTION_LABELS.explain}
      </button>
      <button type="button" data-selection-note="" onMouseDown={keep} onClick={onTakeNote} className="reader-selection-action">
        <IconBook size={15} strokeWidth={1.8} />
        {SELECTION_LABELS.note}
      </button>
      {onHighlight && (
        <button type="button" data-selection-highlight="" onMouseDown={keep} onClick={onHighlight} className="reader-selection-action">
          <svg aria-hidden="true" width="15" height="15" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="1.8" strokeLinecap="round" strokeLinejoin="round"><path d="m5 16 8-8 4 4-8 8H5v-4Z"/><path d="m12 9 3-3a2 2 0 0 1 3 0l1 1a2 2 0 0 1 0 3l-3 3M4 21h16"/></svg>
          {SELECTION_LABELS.highlight}
        </button>
      )}
      {onBold && <button type="button" data-selection-bold="" onMouseDown={keep} onClick={onBold} className="reader-selection-action"><strong aria-hidden="true" className="reader-selection-glyph">B</strong> Bold</button>}
      {onCircle && <button type="button" data-selection-circle="" onMouseDown={keep} onClick={onCircle} className="reader-selection-action"><span aria-hidden="true" className="reader-selection-glyph reader-selection-circle">◯</span> Circle</button>}
    </div>
  );
}

/** The box of the spread on show, or null where the paper is read in one column. */
export function spreadOnShow(doc: Pick<Document, "querySelector">): ViewRect | null {
  const box = doc.querySelector?.('.reader-book[data-active="true"] .reader-book-pages')?.getBoundingClientRect();
  return box ? { left: box.left, top: box.top, right: box.right, bottom: box.bottom } : null;
}

interface Frame {
  /** The selection this was measured for: a frame for another selection is not used. */
  of: ExplainSelection;
  bounds: ViewRect;
  /** Its first line and its last. */
  first: ViewRect;
  last: ViewRect;
  viewport: { width: number; height: number };
  /** The open cards' rects at the same moment. */
  cards: ViewRect[];
  /** The spread on show, in Book view. */
  spread: ViewRect | null;
  /** P11-38: whether the Explain card that stands holds the selection's passage. */
  explained: boolean;
}

const sameRect = (a: ViewRect, b: ViewRect) => a.left === b.left && a.top === b.top && a.right === b.right && a.bottom === b.bottom;

const sameRects = (a: readonly ViewRect[], b: readonly ViewRect[]) => a.length === b.length && a.every((rect, index) => sameRect(rect, b[index]));

const sameFrame = (a: Frame | null, b: Frame | null) =>
  a === b ||
  (a !== null &&
    b !== null &&
    a.of === b.of &&
    a.viewport.width === b.viewport.width &&
    a.viewport.height === b.viewport.height &&
    sameRects([a.bounds, a.first, a.last], [b.bounds, b.first, b.last]) &&
    sameRects(a.cards, b.cards) &&
    sameRects(a.spread ? [a.spread] : [], b.spread ? [b.spread] : []) &&
    a.explained === b.explained);

type Size = { width: number; height: number };

/** What the group measures before it has been drawn with this many buttons (a button is about 100 wide). */
const estimate = (buttons: number): Size => ({ width: 100 * buttons, height: 46 });

export function SelectionToolbar({
  target,
  onExplain,
  onTakeNote,
  onHighlight,
  onBold,
  onCircle,
  canHighlight = false,
}: {
  target: ExplainSelection | null;
  onExplain: () => void;
  onTakeNote: (target: ExplainSelection) => void;
  /** P11-13: the page's highlight (C P11-07's `useHighlight`). Until the page passes it there is no Highlight button. */
  onHighlight?: (target: ExplainSelection) => void;
  onBold?: (target: ExplainSelection) => void;
  onCircle?: (target: ExplainSelection) => void;
  /** P11-13: the page can highlight this selection (`canHighlight(target)`: a paragraph, a heading or a caption of the paper's body, a Summary block or an answer). */
  canHighlight?: boolean;
}) {
  const [frame, setFrame] = useState<Frame | null>(null);
  // The group's measured size, by the number of its buttons; until it has been drawn once the estimate stands.
  const [sizes, setSizes] = useState<Record<number, Size>>({});
  // P11-38 rule 1: the selection a button was pressed for. While it is the selection that stands the group is put away; any other selection is a new one.
  const [pressed, setPressed] = useState<ExplainSelection | null>(null);
  // …and, for a press the button did not see (`e`), whether the Explain card held the selection's passage the last time the page was read.
  const explainedWas = useRef<{ of: ExplainSelection; explained: boolean } | null>(null);
  const box = useRef<HTMLDivElement | null>(null);
  // Only to measure again when it moves: a divider drag moves the text, and so the words.
  const margin = useMarginRect();
  // P11-42 (rule 2; ruling §1h.139 (b)): Explain this is offered for a selection in a heading or a caption as for a paragraph's. The route finds
  // such a passage now (`lib/papers/explain.ts`, `locatePassage` with `blocks`); the header's note on P11-27 rule 2 (not offered for it) is retired by this.
  const canFormat = canHighlight && (target?.source === undefined || target.source === "paper");
  const actions = offeredActions({ onHighlight, canHighlight, onBold, onCircle, canFormat });
  const buttons = actions.length;

  // Where the selection is now, with the cards that stand open beside it; and again after each scroll or resize, each change of the
  // window stack (a sticky opened, raised or closed — once its card has been drawn), each reflow of the page (the dock's reserve is
  // written on the root element and moves the text without a scroll or a resize: the pill went stale after it, P11-03's defect (b))
  // and each resize of the margin (a divider drag moves the text column, and so the selection). Nothing is listened to while no
  // selection stands.
  useEffect(() => {
    if (!target) return;
    const measure = () => {
      const where = target.measure ? target.measure() : target;
      const open = where ? openCards(document) : null;
      const next: Frame | null =
        where && open
          ? {
              of: target,
              bounds: where.bounds,
              first: where.first ?? where.rect,
              last: where.last ?? where.rect,
              viewport: { width: window.innerWidth, height: window.innerHeight },
              cards: open.rects,
              spread: spreadOnShow(document),
              explained: explainHeadHolds(open.explainHeads, target.passage),
            }
          : null;
      // P11-38 rule 1, `e`: the key (and the thumb bar's cell) call the page's explain action, not the button. What the toolbar sees of it is the Explain card now holding
      // the selection's passage where it did not the last time the page was read — whenever the stack changes. A card that held the passage when the selection came (the same
      // words selected again) is not a press.
      if (next) {
        const was = explainedWas.current;
        explainedWas.current = { of: target, explained: next.explained };
        if (was !== null && was.of === target && next.explained && !was.explained) {
          setPressed(target);
          endSelection();
        }
      }
      setFrame((current) => (sameFrame(current, next) ? current : next));
    };
    measure();
    window.addEventListener("scroll", measure, true);
    window.addEventListener("resize", measure);
    let pending: number | null = null;
    const stopStack = useWindows.subscribe(() => {
      if (pending !== null) window.cancelAnimationFrame(pending);
      pending = window.requestAnimationFrame(() => {
        pending = null;
        measure();
      });
    });
    const reflow = typeof MutationObserver === "undefined" ? null : new MutationObserver(measure);
    reflow?.observe(document.documentElement, { attributes: true, attributeFilter: ["style"] });
    return () => {
      window.removeEventListener("scroll", measure, true);
      window.removeEventListener("resize", measure);
      stopStack();
      if (pending !== null) window.cancelAnimationFrame(pending);
      reflow?.disconnect();
    };
  }, [target, margin]);

  const size = sizes[buttons] ?? estimate(buttons);
  // P11-38 rule 1: the group is gone once one of its buttons has been pressed for the selection that stands.
  const place = target && target !== pressed && frame && frame.of === target ? toolbarPlace({ ...frame, size }) : null;
  const drawn = place !== null;

  // Its own size, once it is drawn, so it stands clear of the words and inside the window whatever the font or the zoom.
  useLayoutEffect(() => {
    const el = box.current;
    if (!el || !drawn) return;
    const { width, height } = el.getBoundingClientRect();
    if (width <= 0 || height <= 0) return;
    setSizes((current) => (current[buttons]?.width === width && current[buttons]?.height === height ? current : { ...current, [buttons]: { width, height } }));
  }, [drawn, buttons, frame]);

  // P11-38 rule 1, a new drag: the page keeps the same selection object when the words selected are the same, so a drag over the words a button was pressed for would
  // never be news. A press that changed the selection (a `selectionchange` between the press and its release) and left one standing is a new selection: the wait ends — in a
  // timer, queued after the page's own read of the release, so a different selection arrives first. A click that collapses it, a press inside a card and one that
  // changes nothing (a button, a tab) do not end it. Listening only while the group is put away.
  useEffect(() => {
    if (pressed === null || pressed !== target) return;
    let armed = false;
    let changed = false;
    let timer: ReturnType<typeof setTimeout> | undefined;
    const outside = (node: unknown) => (node as Element | null)?.closest?.(`[data-selection-toolbar], [data-highlight-strip], ${OPEN_CARD_SELECTOR}`) == null;
    const onDown = (event: Event) => {
      const press = event as PointerEvent;
      armed = press.button === 0 && press.isPrimary !== false && outside(press.target);
      changed = false;
    };
    const onChange = () => {
      if (armed) changed = true;
    };
    const onUp = () => {
      const made = armed && changed;
      armed = false;
      changed = false;
      if (!made) return;
      timer = setTimeout(() => {
        const standing = typeof window.getSelection === "function" ? window.getSelection() : null;
        if (standing !== null && !standing.isCollapsed) setPressed(null);
      }, 0);
    };
    document.addEventListener("pointerdown", onDown, true);
    document.addEventListener("selectionchange", onChange);
    document.addEventListener("pointerup", onUp, true);
    return () => {
      document.removeEventListener("pointerdown", onDown, true);
      document.removeEventListener("selectionchange", onChange);
      document.removeEventListener("pointerup", onUp, true);
      if (timer !== undefined) clearTimeout(timer);
    };
  }, [pressed, target]);

  // P11-13 (rule 3): under 768 px the group is not drawn; the thumb bar's Highlight cell stands for it (`explain-offer.ts`) while a
  // settled selection on the screen has a highlight on offer — the explain box says the same of its own cell. Taken back when any of
  // that stops being true and when the page is left.
  const onBar =
    target !== null && frame !== null && frame.of === target && actions.includes("highlight") && frame.viewport.width < MASTHEAD_MIN_VIEWPORT_PX && frame.bounds.bottom > 0 && frame.bounds.top < frame.viewport.height;
  useEffect(() => {
    setHighlightOffer(onBar);
  }, [onBar]);
  const noteOnBar = target !== null && !target.unavailableReason && frame !== null && frame.of === target && frame.viewport.width < MASTHEAD_MIN_VIEWPORT_PX && frame.bounds.bottom > 0 && frame.bounds.top < frame.viewport.height;
  useEffect(() => { setNoteOffer(noteOnBar); }, [noteOnBar]);
  useEffect(() => () => { setHighlightOffer(false); setNoteOffer(false); }, []);

  if (target?.unavailableReason) return <div role="status" className="pointer-events-none fixed inset-x-4 bottom-20 z-[69] mx-auto w-fit max-w-[calc(100%-2rem)] rounded bg-heading px-3 py-2 text-body-sm text-bg">{target.unavailableReason}</div>;
  if (!target || !place) return null;
  // The press does what the button says and ends the group's job. What it opens keeps the words lit; Highlight, Bold and Circle leave their own mark.
  const press = (act: () => void) => () => {
    act();
    setPressed(target);
  };
  const highlight = actions.includes("highlight") ? press(() => onHighlight?.(target)) : undefined;
  const bold = actions.includes("bold") ? press(() => onBold?.(target)) : undefined;
  const circle = actions.includes("circle") ? press(() => onCircle?.(target)) : undefined;
  // P11-38 rule 1: Explain this ends the selection as well (the page's Take notes and Highlight end it themselves), so Escape's first press is the card's.
  const explain = press(() => {
    onExplain();
    endSelection();
  });
  return (
    <SelectionToolbarView place={place} onExplain={explain} onTakeNote={press(() => onTakeNote(target))} onHighlight={highlight} onBold={bold} onCircle={circle} innerRef={(el) => (box.current = el)} />
  );
}
