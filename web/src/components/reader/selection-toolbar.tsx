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
// P10-08b (P10-08's unsettled 2; §1b): "Explain this" is offered only when the page can explain. With no model key and no
// term of the paper's own inside the selection the explain action does nothing (a locked block is hidden, never shown
// broken), so the pill shows "Take notes" alone; with a key, or with a defined term inside the selection (the Tier 0
// definition), both. The page hands it one boolean, `canExplain`, made by `selectionCanExplain` from the same
// `definingTerm` check the explain box uses.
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
// that is retired for it. The code those rules made — reading what a card holds and standing clear of it (`readCardObstacles`, `clearOfHeaders`) — is the highlight
// strip's now (`components/notes/highlight-strip-host.tsx`), which still stands in the margin.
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
// in one block — a triple click on a long paragraph — gets the same three: Take notes and Highlight whatever its length, and Explain this under the rule every selection has
// (`canExplain`; the request clips the passage at the route's cap and the card shows its opening words, `explain-box.tsx`).

import { useEffect, useLayoutEffect, useRef, useState } from "react";
import { IconBook } from "@/components/icons";
import "./selection-toolbar.css";
import type { PaperTerm } from "@/lib/papers/report";
import { setHighlightOffer, setNoteOffer } from "@/lib/reader/explain-offer";
import { MARGIN_CARD_SELECTOR, useMarginRect, type MarginRect } from "@/lib/reader/margin";
import { endSelection } from "@/lib/reader/reading-position";
import { useWindows } from "@/lib/reader/windows";
import type { ExplainSelection, ViewRect } from "./paper-body";
import { definingTerm, previewOf } from "./explain-box";
import { DOCK_TOP_PX, MASTHEAD_MIN_VIEWPORT_PX } from "./explain-dock";

/**
 * Whether the page can explain the selection `passage`: it has a model key (`canAsk`), or the paper's own definition of a term
 * lies inside the passage (`definingTerm`, the explain box's own check — the Tier 0 answer). No selection: no. Pure.
 */
export function selectionCanExplain(input: { canAsk: boolean; terms: readonly PaperTerm[]; passage: string | null }): boolean {
  if (input.passage === null) return false;
  return input.canAsk || definingTerm(input.terms, input.passage) !== null;
}

export const SELECTION_LABELS = { explain: "Explain this", note: "Take notes", highlight: "Highlight" } as const;

export type SelectionAction = "explain" | "note" | "highlight" | "bold" | "circle";

/**
 * Which of the three actions are on offer, in the order they stand: Explain this when the page can explain (P10-08b), Take notes
 * always, Highlight only when the page hands a handler and says the selection can be highlighted. Pure.
 */
export function offeredActions(input: { canExplain: boolean; onHighlight?: unknown; canHighlight?: boolean; onBold?: unknown; onCircle?: unknown; canFormat?: boolean }): SelectionAction[] {
  const highlight = typeof input.onHighlight === "function" && input.canHighlight === true;
  const bold = typeof input.onBold === "function" && input.canFormat === true;
  const circle = typeof input.onCircle === "function" && input.canFormat === true;
  return [...(input.canExplain ? (["explain"] as const) : []), "note", ...(highlight ? (["highlight"] as const) : []), ...(bold ? (["bold"] as const) : []), ...(circle ? (["circle"] as const) : [])];
}

/** The room between the pill and the selection's first line. */
export const TOOLBAR_GAP_PX = 6;
/** The room kept between the pill and the window's edge. */
const EDGE_PX = 8;

export interface ToolbarPlace {
  left: number;
  top: number;
  /** The group stands under the selection, because there is no room above it. */
  below: boolean;
}

/**
 * Where the group stands: just above the selection's first line (6 px over it), beginning where its words begin; under the last line instead where the masthead leaves no
 * room above. Kept inside the window, and to the left of any card that stands at the right of the words. Null where it is not drawn — a window under 768 px, or a
 * selection scrolled out of view. Pure.
 */
export function toolbarPlace(input: {
  bounds: ViewRect;
  /** The selection's first line and its last, where it has more than one. */
  first?: ViewRect;
  last?: ViewRect;
  viewport: { width: number; height: number };
  size: { width: number; height: number };
  /** The rects of the open cards. */
  cards?: readonly ViewRect[];
  /** The spread on show, in Book view: a line beside it is on another page. */
  spread?: ViewRect | null;
}): ToolbarPlace | null {
  const { bounds, viewport, size, cards = [], spread } = input;
  const lines = [input.first ?? bounds, input.last ?? bounds].filter((line) => !spread || (line.right > spread.left && line.left < spread.right));
  if (lines.length === 0) return null;
  const [first, last = first] = lines;
  // Words that began on the page before: their first line here is not known, so the group goes under the last.
  const begins = !spread || lines.length === 2 || input.first === undefined || first === input.first;
  if (viewport.width < MASTHEAD_MIN_VIEWPORT_PX) return null;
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

/** What stands in the margin sits this far in from its left edge (the highlight strip). */
export const MARGIN_INSET_PX = 8;

/**
 * The open cards: those the margin carries, by their one marker, `data-margin-card`. P11-17c rule 4: every card of the margin carries it —
 * the explain card in front and behind, a sticky, the notes window and the figure (`margin-card.markers.test.tsx` pins each, in the markup) —
 * so the legacy list (`[data-explain-dock]`, `[data-sticky]`, `[data-notes-window]`) that stood beside it is retired. A new kind of card
 * carries the marker, or the selection's actions and the highlight strip are drawn over it.
 */
export const OPEN_CARD_SELECTOR = MARGIN_CARD_SELECTOR;

// ── The open cards, and their headers ────────────────────────────────────

/** A card's header as the page draws it: its whole box, and what it holds that must stay readable and reachable — its text and its controls. In the window's pixels. */
export interface HeaderZone {
  box: ViewRect;
  parts: readonly ViewRect[];
}

/** The figure card's second row of controls, under its 40-px header: a header too (zoom is one of the controls the strip must not cover). */
const ZOOM_ROW_SELECTOR = "[data-figure-zoom-row]";
/** The explain card's X: its parent is the card's top row. */
const EXPLAIN_CLOSE_SELECTOR = "[data-explain-close]";
/** The elements that are a control, though they hold no text: the X is an icon. */
const CONTROLS = new Set(["button", "a", "input", "select", "textarea", "svg"]);

interface BoxLike {
  left: number;
  top: number;
  right: number;
  bottom: number;
  width: number;
  height: number;
}
interface RangeLike {
  selectNodeContents(node: unknown): void;
  getBoundingClientRect(): BoxLike;
  getClientRects?(): ArrayLike<BoxLike>;
}
/** The part of a computed style the readers ask: whether an element clips what it holds, and whether it paints anything of its own. */
interface StyleLike {
  visibility?: string;
  overflowX?: string;
  overflowY?: string;
  backgroundColor?: string;
  backgroundImage?: string;
  borderTopWidth?: string;
  borderTopStyle?: string;
  borderTopColor?: string;
}
interface ElementLike {
  tagName?: string;
  childNodes?: ArrayLike<{ nodeType: number; nodeValue: string | null }>;
  children?: ArrayLike<ElementLike>;
  parentElement?: ElementLike | null;
  ownerDocument?: { createRange?(): RangeLike; defaultView?: { getComputedStyle?(element: unknown): StyleLike } | null } | null;
  textContent?: string | null;
  getBoundingClientRect(): BoxLike;
  getClientRects?(): ArrayLike<BoxLike>;
  querySelector?(selector: string): ElementLike | null;
}
interface CardLike extends ElementLike {
  firstElementChild?: ElementLike | null;
  getAttribute?(name: string): string | null;
  querySelectorAll?(selector: string): ArrayLike<ElementLike>;
}

const toRect = (box: BoxLike): ViewRect => ({ left: box.left, top: box.top, right: box.right, bottom: box.bottom });

/** The part of `rect` inside `bound`, or null when nothing of it is (a box with no size, a part clipped away). */
function clipped(rect: ViewRect, bound: ViewRect): ViewRect | null {
  const left = Math.max(rect.left, bound.left);
  const top = Math.max(rect.top, bound.top);
  const right = Math.min(rect.right, bound.right);
  const bottom = Math.min(rect.bottom, bound.bottom);
  return right > left && bottom > top ? { left, top, right, bottom } : null;
}

/** A hair, in px: rects that overlap by less than this are taken as touching (a foot at `header.top − height + height` is not a sub-pixel inside the header). */
const HAIR_PX = 1e-3;

/** Whether two rects share some area; rects that touch along an edge do not. */
const meets = (a: ViewRect, b: ViewRect) => a.left < b.right - HAIR_PX && b.left < a.right - HAIR_PX && a.top < b.bottom - HAIR_PX && b.top < a.bottom - HAIR_PX;

/** Whether `inner` lies wholly inside `outer`. */
const within = (inner: ViewRect, outer: ViewRect) => inner.left >= outer.left - HAIR_PX && inner.right <= outer.right + HAIR_PX && inner.top >= outer.top - HAIR_PX && inner.bottom <= outer.bottom + HAIR_PX;

/** The area `a` and `b` share, in px². */
const shared = (a: ViewRect, b: ViewRect) => Math.max(0, Math.min(a.right, b.right) - Math.max(a.left, b.left)) * Math.max(0, Math.min(a.bottom, b.bottom) - Math.max(a.top, b.top));

/**
 * What a header holds, as rects inside its `zone`: every element with text of its own (a title, a quote head, a link) and every control with none (the big X, an icon).
 * A control is measured by its box (a press anywhere on a button is the button's); a text by its words — the title of the explain card's row is an element as wide as the row,
 * its words are not, and what they leave is the row's free part. An element that only holds others — the header's row, the button that raises the card over its title —
 * holds nothing itself: the empty width of the raise button is the header's free part.
 */
function partsOf(header: ElementLike, zone: ViewRect): ViewRect[] {
  const parts: ViewRect[] = [];
  const add = (element: ElementLike, words: boolean) => {
    const box = toRect(element.getBoundingClientRect());
    const range = words ? element.ownerDocument?.createRange?.() : undefined;
    let ink: ViewRect | null = null;
    if (range) {
      range.selectNodeContents(element);
      ink = clipped(toRect(range.getBoundingClientRect()), box);
    }
    const part = clipped(ink ?? box, zone);
    if (part) parts.push(part);
  };
  const visit = (element: ElementLike): boolean => {
    const own = Array.from(element.childNodes ?? []).some((child) => child.nodeType === 3 && (child.nodeValue ?? "").trim() !== "");
    const control = CONTROLS.has((element.tagName ?? "").toLowerCase());
    let inside = false;
    for (const child of Array.from(element.children ?? [])) if (visit(child)) inside = true;
    if (own) {
      add(element, !control);
      return true;
    }
    if (inside) return true;
    if (control) add(element, false);
    return false;
  };
  visit(header);
  return parts;
}

/** A header's zone: its row's box inside the card — from the card's top and across its width when `fromTop` (the explain card's row stands in the card's padding), else the row's own — and what the row holds. */
function zoneOf(row: ElementLike, card: ViewRect, fromTop = false): HeaderZone | null {
  const rowBox = toRect(row.getBoundingClientRect());
  const box = clipped(fromTop ? { left: card.left, top: card.top, right: card.right, bottom: rowBox.bottom } : rowBox, card);
  const parts = box ? partsOf(row, box) : [];
  return box ? { box, parts } : null;
}

// ── What else a card holds: its controls, and its words ──────────────────
//
// P11-49 (ruling §1h.149): what stands in the margin over a card — the highlight strip; the group too, until it left the margin — covers no control of the card, wherever that
// stands, and as few of the card's words as it can. A card's controls are
// read from the page by what an element IS, never by where the app put it (a list of data attributes goes stale the day a card gains a button): every element of the card
// that a person presses, types in or reads a toolbar from. The rest of a card is its words (and its picture).

/**
 * The elements that are controls: buttons, links, form fields and the roles that stand for them, and a toolbar as a row. A writing surface (`[contenteditable]`, `[role=textbox]`)
 * is not one: its words are the reader's own words in the card, covered as little as may be like any other (`wordsOf`); its toolbar is a `[role=toolbar]`, which is.
 */
export const CONTROL_SELECTOR =
  "button, [role=button], [role=link], [role=menuitem], [role=tab], [role=switch], [role=checkbox], [role=radio], [role=slider], [role=combobox], [role=toolbar], a[href], input, select, textarea, summary";

/** Tags that clip nothing and hold no words of the card's (an icon's strokes, a script). */
const NOT_WORDS = new Set(["svg", "style", "script", "textarea", "canvas"]);
/** The form fields: a control by what they are, whatever is or is not inside them. */
const FIELDS = new Set(["input", "select", "textarea"]);
/** Room a word's rect gives away before a place that covers less of the card's words wins over one nearer the margin's left: about half a word. */
const WORD_TIE_PX2 = 400;

const styleOf = (element: ElementLike): StyleLike | null => element.ownerDocument?.defaultView?.getComputedStyle?.(element) ?? null;

/** Whether a computed colour paints nothing: `transparent`, or any notation with an alpha of 0. */
const colourless = (colour: string | undefined) => colour === undefined || colour === "" || colour === "transparent" || /(?:,|\/)\s*0(?:\.0+)?%?\s*\)$/.test(colour);

/** Whether an element paints a surface of its own: a background colour or image, or a border. */
const paints = (style: StyleLike) =>
  !colourless(style.backgroundColor) ||
  (style.backgroundImage !== undefined && style.backgroundImage !== "" && style.backgroundImage !== "none") ||
  (Number.parseFloat(style.borderTopWidth ?? "0") > 0 && style.borderTopStyle !== "none" && !colourless(style.borderTopColor));

/** Whether an element is hidden from sight though it keeps its box (`visibility: hidden`, as a closed menu may be). */
const hiddenFromSight = (style: StyleLike | null) => style !== null && style.visibility === "hidden";

/**
 * Whether a control is drawn: a form field, or something with a label (text), an icon (an `svg`) or a surface of its own (a painted background, a border). A button that is
 * only a hit area — the click that writes at the end of a note, the veil behind a menu, the button that holds the figure's picture and paints nothing of its own, the
 * picture being the card's content — shows nothing a person could press, so the strip may stand over it. With no computed style to ask, it is counted.
 */
function drawn(element: ElementLike): boolean {
  if (hiddenFromSight(styleOf(element))) return false;
  if (FIELDS.has((element.tagName ?? "").toLowerCase())) return true;
  if ((element.textContent ?? "").trim() !== "") return true;
  if (element.querySelector?.("svg")) return true;
  const style = styleOf(element);
  return style === null || paints(style);
}

/** The box an element's contents are seen through: the card's own, narrowed by every ancestor between the two that clips (a scrolling body, a truncated line). */
function seenThrough(element: ElementLike, card: ElementLike, cardBox: ViewRect): ViewRect | null {
  let bound: ViewRect | null = cardBox;
  for (let up = element.parentElement ?? null; bound && up && up !== card; up = up.parentElement ?? null) {
    const style = styleOf(up);
    const clips = style !== null && ((style.overflowX ?? "visible") !== "visible" || (style.overflowY ?? "visible") !== "visible");
    if (clips) bound = clipped(toRect(up.getBoundingClientRect()), bound);
  }
  return bound;
}

/**
 * A card's controls, as rects in the window's pixels: `CONTROL_SELECTOR` asked of the card, each drawn one at the line boxes it has (a link that wraps is two), seen through
 * the card and the scrolling bodies it stands in (a control scrolled out of sight is not under the strip). A control inside one of the card's header rows is left to the
 * row (`zones`): the row's `parts` are what it holds, and its free part is the row's. Pure of the page but for the card it is given.
 */
function controlsOf(card: CardLike, cardBox: ViewRect, zones: readonly HeaderZone[]): ViewRect[] {
  const found = card.querySelectorAll?.(CONTROL_SELECTOR);
  const out: ViewRect[] = [];
  for (const element of Array.from(found ?? [])) {
    if (!drawn(element)) continue;
    const bound = seenThrough(element, card, cardBox);
    if (!bound) continue;
    const lines = Array.from(element.getClientRects?.() ?? []);
    for (const box of lines.length > 0 ? lines : [element.getBoundingClientRect()]) {
      const part = clipped(toRect(box), bound);
      if (part && !zones.some((zone) => within(part, zone.box))) out.push(part);
    }
  }
  return out;
}

/**
 * A card's words, as the line boxes they stand in (a text node that wraps is one rect for each line), in the window's pixels, seen through the card and its scrolling bodies.
 * A subtree whose box is wholly out of sight is not walked, so a long note costs what is on screen. Needs the page's ranges; without them (a test's stand-in) there are none.
 */
function wordsOf(card: CardLike, cardBox: ViewRect): ViewRect[] {
  const range = card.ownerDocument?.createRange?.();
  if (!range?.getClientRects) return [];
  const out: ViewRect[] = [];
  const visit = (element: ElementLike, bound: ViewRect) => {
    if (NOT_WORDS.has((element.tagName ?? "").toLowerCase())) return;
    const box = toRect(element.getBoundingClientRect());
    let seen: ViewRect | null = bound;
    const style = styleOf(element);
    if (style !== null && ((style.overflowX ?? "visible") !== "visible" || (style.overflowY ?? "visible") !== "visible")) seen = clipped(box, bound);
    else if (box.right > box.left && box.bottom > box.top && !meets(box, bound)) seen = null;
    if (!seen) return;
    for (const node of Array.from(element.childNodes ?? [])) {
      if (hiddenFromSight(style) || node.nodeType !== 3 || (node.nodeValue ?? "").trim() === "") continue;
      range.selectNodeContents(node);
      for (const line of Array.from(range.getClientRects?.() ?? [])) {
        const part = clipped(toRect(line), seen);
        if (part) out.push(part);
      }
    }
    for (const child of Array.from(element.children ?? [])) visit(child, seen);
  };
  visit(card, cardBox);
  return out;
}

export interface OpenCards {
  /** The cards' rects, in the window's pixels; a card with no box (hidden) is left out. */
  rects: ViewRect[];
  /** Their headers: each card's first element (the 40-px header of a sticky, the notes window and the figure; the explain card's X, title and quote), and the figure's zoom row. */
  headers: HeaderZone[];
  /** What the Explain card's header says (its title and the opening words of the passage it explains), for the card that stands. */
  explainHeads: string[];
  /** P11-49: the controls the headers do not hold — a toolbar and its buttons, a sticky's button, the explain card's link, its input and Send (`controlsOf`). Empty when not asked for. */
  controls: ViewRect[];
  /** P11-49: the card's words, as the line boxes they stand in (`wordsOf`). Empty when not asked for. */
  words: ViewRect[];
}

/**
 * The cards of the margin that stand open — through their one marker, in one query — with their rects and their headers; and, unless `shallow`, the controls and the words
 * they hold (P11-49), which the strip's place is made from (the group needs the rects alone: it stands beside the cards, not over them). A caller that wants the rects or the headers alone asks `shallow`.
 */
export function openCards(root: Pick<ParentNode, "querySelectorAll">, shallow = false): OpenCards {
  const open: OpenCards = { rects: [], headers: [], explainHeads: [], controls: [], words: [] };
  for (const node of Array.from(root.querySelectorAll(OPEN_CARD_SELECTOR))) {
    const card = node as unknown as CardLike;
    const box = card.getBoundingClientRect();
    if (!(box.width > 0 && box.height > 0)) continue;
    const rect = toRect(box);
    open.rects.push(rect);
    const first = card.firstElementChild ?? null;
    const explain = card.getAttribute?.("data-margin-card") === "explain";
    // The explain card's header is its top row — the one that holds the big X — not the block it stands in, which holds the quoted passage too: the quote is the card's content,
    // like a sticky's text. A card behind another shows that row alone, as its first element.
    const topRow = explain ? card.querySelector?.(EXPLAIN_CLOSE_SELECTOR)?.parentElement ?? null : null;
    const zones: HeaderZone[] = [];
    for (const [row, fromTop] of [[topRow ?? first, topRow !== null], [card.querySelector?.(ZOOM_ROW_SELECTOR) ?? null, false]] as const) {
      const zone = row ? zoneOf(row, rect, fromTop) : null;
      if (zone) zones.push(zone);
    }
    open.headers.push(...zones);
    if (!shallow) {
      open.controls.push(...controlsOf(card, rect, zones));
      open.words.push(...wordsOf(card, rect));
    }
    if (first && explain) open.explainHeads.push(first.textContent ?? "");
  }
  return open;
}

/** The rects of the cards that stand open, in the window's pixels; a card with no box (hidden) is left out. */
export function openCardRects(root: Pick<ParentNode, "querySelectorAll">): ViewRect[] {
  return openCards(root, true).rects;
}

/** The headers of the cards that stand open: where the strip must not stand. */
export function readHeaders(root: Pick<ParentNode, "querySelectorAll">): HeaderZone[] {
  return openCards(root, true).headers;
}

/** What the open cards hold that the strip must not cover (their headers' rows and what they hold, their controls) and should cover as little of as it can (their words). */
export interface CardObstacles {
  headers: HeaderZone[];
  controls: ViewRect[];
  words: ViewRect[];
}

/** P11-49: the open cards' headers, controls and words, in the window's pixels, read from the page in one query by the margin's marker (and one per card). */
export function readCardObstacles(root: Pick<ParentNode, "querySelectorAll">): CardObstacles {
  const { headers, controls, words } = openCards(root);
  return { headers, controls, words };
}

const squash = (text: string) => text.replace(/\s+/g, " ").trim();

/** Whether the Explain card that stands (the words of its header) is explaining `passage`: its opening words are in the header. */
export function explainHeadHolds(heads: readonly string[], passage: string): boolean {
  const wanted = squash(previewOf(passage));
  return wanted !== "" && heads.some((head) => squash(head).includes(wanted));
}

/** How far `group` stands from the nearest of `cards`, in px: negative where they overlap, `Infinity` with no card. Pure. */
export function clearanceFrom(group: ViewRect, cards: readonly ViewRect[]): number {
  let nearest = Infinity;
  for (const card of cards) {
    nearest = Math.min(nearest, Math.max(card.left - group.right, group.left - card.right, card.top - group.bottom, group.top - card.bottom));
  }
  return nearest;
}

/** The room kept between the strip and a part of a header or a control when it is slid along the margin to clear it. */
export const HEADER_GAP_PX = 4;

/**
 * How a place was made clear of the cards: `level` — it did not need to be; `aside` — level with the line, slid along the margin to clear a control or to cover fewer of a
 * card's words; `free` — wholly inside a header row, on what the row's text and controls leave; `below` / `above` — just under or over a header or a control, whichever is nearer the
 * line; `held` — nowhere was clear, so it stays level.
 */
export type Clearance = "level" | "aside" | "free" | "below" | "above" | "held";

/**
 * P11-38 rule 2, as P11-49 (ruling §1h.149) amends it: the place for a box of `size` that would stand at (`left`, `top`) — the margin's left edge and the first line's height —
 * made clear of the cards it would stand over. A place is clear when:
 *   - it covers no control (`controls`: a toolbar and its buttons, a sticky's button, the explain card's link, input and Send — rule 1), and
 *   - it covers no header row (`headers`) — unless it stands wholly inside the row, clear of what the row's text and controls hold (a few pixels from each): the row's free part
 *     is a place only if the whole box fits there (rule 2) — an 88-px group does not fit a 40-px row; the strip does.
 * Of the clear places the nearest to `top` wins (rule 3): `top` itself first (slid along the margin if a control or a header's text is in the way, and to cover the fewest of the
 * cards' `words`), else the nearest top that is just above or just below a header, a control or a row it fits inside — evaluated at every left the margin allows —, wholly inside the
 * band, the one below when two are as near. Where a place covers a card's words the left that covers least of them wins, over the nearer to `left` (it keeps `left` unless a place
 * saves more than about half a word). Otherwise held where it was: nothing is clear. It never leaves the margin sideways. Pure.
 */
export function clearOfHeaders(input: {
  margin: MarginRect;
  size: { width: number; height: number };
  left: number;
  top: number;
  headers: readonly HeaderZone[];
  /** P11-49: the controls of the open cards that no header holds (`readCardObstacles`). */
  controls?: readonly ViewRect[];
  /** P11-49: the open cards' words, as the line boxes they stand in (`readCardObstacles`). */
  words?: readonly ViewRect[];
}): { left: number; top: number; how: Clearance } {
  const { margin, size, left, top, headers } = input;
  const controls = input.controls ?? [];
  const words = input.words ?? [];
  const lowest = margin.left + MARGIN_INSET_PX;
  const highest = Math.max(lowest, margin.left + margin.width - MARGIN_INSET_PX - size.width);
  const at = (x: number, y: number): ViewRect => ({ left: x, top: y, right: x + size.width, bottom: y + size.height });
  const across = (x: number) => Math.min(Math.max(x, lowest), highest);
  const parts = headers.flatMap((zone) => zone.parts);

  // A place is clear when it covers no control and no header row, but for one whole inside a row and clear of what the row holds.
  const clear = (box: ViewRect): boolean => {
    if (controls.some((control) => meets(box, control))) return false;
    return headers.every((zone) => !meets(box, zone.box) || (within(box, zone.box) && !zone.parts.some((part) => meets(box, { ...part, left: part.left - HEADER_GAP_PX, right: part.right + HEADER_GAP_PX }))));
  };
  const covered = (box: ViewRect) => words.reduce((sum, word) => sum + shared(box, word), 0);

  // The lefts worth trying at a top, nearest `left` first: the margin's ends, where it was, and the sides of whatever stands in its reach — a control (touching it, or a few
  // pixels from it), what a header holds, a header row it must stand inside, a line of words. A clear stretch of the margin has an end among them.
  const lefts = (y: number, room: number): number[] => {
    const reaches = (rect: ViewRect) => rect.top < y + size.height && y < rect.bottom;
    const xs = new Set<number>([left, lowest, highest]);
    for (const control of controls.filter(reaches)) {
      xs.add(control.right + room);
      xs.add(control.left - room - size.width);
    }
    for (const part of parts.filter(reaches)) {
      xs.add(part.right + HEADER_GAP_PX);
      xs.add(part.left - HEADER_GAP_PX - size.width);
    }
    for (const zone of headers.filter((one) => reaches(one.box))) {
      xs.add(zone.box.left);
      xs.add(zone.box.right - size.width);
    }
    for (const word of words.filter(reaches)) {
      xs.add(word.right + room);
      xs.add(word.left - room - size.width);
    }
    return [...xs].map(across).sort((a, b) => Math.abs(a - left) - Math.abs(b - left));
  };
  /** The left for a top: a few pixels clear of what it slides past where that can be, touching it where it cannot; among the clear ones, the one that covers least. */
  const leftFor = (y: number): number | null => {
    for (const room of [HEADER_GAP_PX, 0]) {
      let best: number | null = null;
      let least = Infinity;
      for (const x of lefts(y, room)) {
        if (!clear(at(x, y))) continue;
        const under = covered(at(x, y));
        if (best === null || under < least - WORD_TIE_PX2) {
          best = x;
          least = under;
        }
      }
      if (best !== null) return best;
    }
    return null;
  };

  // The tops worth trying: the line's own, and every edge where a place can begin — just under a header or a control, just over one, and the nearest top inside a row it fits.
  const inBand = (y: number) => y === top || (y >= margin.top - HAIR_PX && y + size.height <= margin.bottom + HAIR_PX);
  const tops = new Set<number>([top]);
  for (const zone of headers) {
    tops.add(zone.box.bottom);
    tops.add(zone.box.top - size.height);
    if (size.height <= zone.box.bottom - zone.box.top) tops.add(Math.min(Math.max(top, zone.box.top), zone.box.bottom - size.height));
  }
  for (const control of controls) {
    tops.add(control.bottom);
    tops.add(control.top - size.height);
  }
  const nearestFirst = [...tops].filter(inBand).sort((a, b) => Math.abs(a - top) - Math.abs(b - top) || b - a);
  for (const y of nearestFirst) {
    const x = leftFor(y);
    if (x === null) continue;
    const box = at(x, y);
    const how: Clearance = headers.some((zone) => meets(box, zone.box)) ? "free" : y === top ? (x === left ? "level" : "aside") : y > top ? "below" : "above";
    return { left: x, top: y, how };
  }
  return { left, top, how: "held" };
}

export function SelectionToolbarView({
  place,
  canExplain,
  onExplain,
  onTakeNote,
  onHighlight,
  onBold,
  onCircle,
  innerRef,
}: {
  place: ToolbarPlace;
  /** The page can explain this selection (`selectionCanExplain`); when it cannot, "Explain this" is not drawn. */
  canExplain: boolean;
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
      {canExplain && (
        <button type="button" data-selection-explain="" onMouseDown={keep} onClick={onExplain} className="reader-selection-action">
          <span aria-hidden="true" className="reader-selection-glyph">✦</span>
          {SELECTION_LABELS.explain}
        </button>
      )}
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
function spreadOnShow(doc: Document): ViewRect | null {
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
  canExplain,
  onExplain,
  onTakeNote,
  onHighlight,
  onBold,
  onCircle,
  canHighlight = false,
}: {
  target: ExplainSelection | null;
  /** The page can explain this selection (`selectionCanExplain`). */
  canExplain: boolean;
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
  // P11-42 (rule 2; ruling §1h.139 (b)): Explain this is offered for a selection in a heading or a caption as for a paragraph's — the page's word stands. The route finds
  // such a passage now (`lib/papers/explain.ts`, `locatePassage` with `blocks`); the header's note on P11-27 rule 2 (not offered for it) is retired by this.
  const explainable = canExplain;
  const canFormat = canHighlight && (target?.source === undefined || target.source === "paper");
  const actions = offeredActions({ canExplain: explainable, onHighlight, canHighlight, onBold, onCircle, canFormat });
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
      const open = where ? openCards(document, true) : null;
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
    <SelectionToolbarView place={place} canExplain={explainable} onExplain={explain} onTakeNote={press(() => onTakeNote(target))} onHighlight={highlight} onBold={bold} onCircle={circle} innerRef={(el) => (box.current = el)} />
  );
}
