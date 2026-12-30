"use client";

// P11-17b rule 2 (owner item 8; B P11-04 §5–§6; ruling §1h.112 D3): the host of the highlight's colour strip — the small box about a
// highlight, bold words or circled words, with the colours and Remove.
//
// C P11-07 built the strip (`HighlightStrip`: closed by Escape, by a press elsewhere and by the next selection) and the store that names
// the highlight it is for (`useHighlightStrip`, raised by the Highlight action and by a click on a mark). This is its host, mounted once by
// the page, keyed by the paper (as the figure host is):
//
//   - where it stands (the owner, 2026-12-29: the box of circled words "should be above or beside the circled words, not only in the right
//     panel", as the selection's actions are): just above the mark's first line, by the very rule the selection's group follows
//     (`besideWords`, `selection-toolbar.tsx`) — under the last line where there is no room above, to the left of an open card, on the page
//     of the book that is on show. It stood in the margin at the right, level with the mark, clear of what the open cards hold (P11-27
//     rule 1, P11-38 rule 2, P11-49); that is retired. It needs no margin now, so it stands at every width, a phone's too;
//   - the mark is read NOW, not at the height the click or the selection reported: after each commit and again on scroll, on resize and
//     when the stack of cards changes, one animation frame each (`requestAnimationFrame`, one pending at a time), and repainted inside that
//     frame (`flushSync`), so the strip stays by its words while the page moves under it;
//   - it goes — the store is cleared, so scrolling back does not bring it up; a click on the mark does — as soon as no part of its mark is on
//     show (P11-27 rule 3; ruling §1h.123) or when the mark is gone from the page;
//   - Escape: the strip's own listener hides it but does not take the key, and on a paper page Escape is "back to the briefing" (the keyboard layer, on
//     `window`). The host takes the key while a strip stands (`takeStripEscape`), as the figure card does for its own: on the document, in the bubble
//     phase, from the moment the host mounts, leaving a key that was handled already and a modal dialog over the page;
//   - the page keys the host by the paper and the host hides the strip when it unmounts, so a strip never follows the reader to the next paper.
//
// It opens no window, reserves no column, stores nothing and sends nothing.

import { useEffect, useLayoutEffect, useSyncExternalStore, type ReactElement } from "react";
import { flushSync } from "react-dom";
import { create } from "zustand";
import { DOCK_TOP_PX, MODAL_OVER_PAGE } from "@/components/reader/explain-dock";
import { extentOf, type ViewRect } from "@/components/reader/paper-body";
import { besideWords, openCardRects, spreadOnShow } from "@/components/reader/selection-toolbar";
import { useMarginRect, useMarginStore } from "@/lib/reader/margin";
import { useWindows } from "@/lib/reader/windows";
import { readingNoteFor, useNotesStore } from "@/store/notes";
import { HighlightStrip, SWATCH_HIT_PX, useHighlightStrip, type StripPlace } from "./highlight-strip";
import { highlightMarks } from "./note-tags";

/** What the strip measures before it has been drawn: its six colours and Remove, in one row (measured on the real page). */
export const STRIP_SIZE = { width: 216, height: SWATCH_HIT_PX + 10 };
const STRIP_SELECTOR = "[data-highlight-strip]";

type MarkDocument = Pick<Document, "querySelectorAll">;

/** The pieces of the highlight's mark on the page now (its own marks and the parts of it nested in an earlier highlight's), in reading order; none when it is not drawn. */
export function markPieces(doc: MarkDocument, id: string): ViewRect[] {
  return Array.from(doc.querySelectorAll(highlightMarks(id)))
    .flatMap((mark) => Array.from(mark.getClientRects()))
    .filter((piece) => piece.right > piece.left)
    .map(({ left, top, right, bottom }) => ({ left, top, right, bottom }));
}

/**
 * The Escape that hides the strip: while a strip stands, take the key (so the page's own Escape, "back to the briefing", never sees it) and
 * hide it. Leaves a key that was handled already (`defaultPrevented`), a modal dialog over the page, every other key and a page with no strip.
 * Returns whether it took the key.
 */
export function takeStripEscape(
  event: Pick<KeyboardEvent, "key" | "defaultPrevented" | "preventDefault" | "stopPropagation">,
  doc: Pick<Document, "querySelector">,
): boolean {
  if (event.key !== "Escape" || event.defaultPrevented) return false;
  if (doc.querySelector(STRIP_SELECTOR) === null) return false;
  if (doc.querySelector(MODAL_OVER_PAGE)) return false;
  event.preventDefault();
  event.stopPropagation();
  useHighlightStrip.getState().hide();
  return true;
}

interface Placed extends StripPlace {
  /** The highlight this was measured for: a place measured for another is not used. */
  id: string;
}

/**
 * Where the strip stands, as a small store the host reads (like `useMarginStore`): the place is measured from the page — the mark's pieces — and
 * told to React by the store, not by a state set in an effect. One host stands at a time (the page keys it by the paper); it empties the store
 * when it unmounts. Not persisted, not per-user data.
 */
const usePlace = create<{ placed: Placed | null }>()(() => ({ placed: null }));

function putPlace(next: Placed | null): void {
  const was = usePlace.getState().placed;
  if (was?.id !== next?.id || was?.left !== next?.left || was?.top !== next?.top) usePlace.setState({ placed: next });
}

/** Read where the mark is now, and stand the strip by it — or put the strip away. Reads the store, not a render's id: it runs from a frame. */
function place(): void {
  const id = useHighlightStrip.getState().id;
  if (id === null) return;
  const pieces = markPieces(document, id);
  const cards = openCardRects(document);
  // On a narrow screen the open cards lie across the foot of the page: the words are read above them, so the window ends there.
  const docked = useMarginStore.getState().rect?.presentation === "bottom";
  const foot = Math.min(window.innerHeight, ...(docked ? cards.map((card) => card.top) : []));
  // A mark over several paragraphs can have pieces above the window and below it, and none in it.
  const onShow = pieces.some((piece) => piece.bottom > DOCK_TOP_PX && piece.top < foot);
  // Its own size once it is drawn: the box of bold or circled words is narrower than the colours'.
  const drawn = document.querySelector(STRIP_SELECTOR)?.getBoundingClientRect();
  const at =
    onShow
      ? besideWords({
          ...extentOf(pieces),
          viewport: { width: window.innerWidth, height: foot },
          size: drawn && drawn.width > 0 ? { width: drawn.width, height: drawn.height } : STRIP_SIZE,
          cards,
          spread: spreadOnShow(document),
        })
      : null;
  if (at === null) useHighlightStrip.getState().hide();
  putPlace(at && { id, left: at.left, top: at.top });
}

export function HighlightStripHost({ paperId }: { paperId: string }): ReactElement | null {
  const id = useSyncExternalStore(
    useHighlightStrip.subscribe,
    () => useHighlightStrip.getState().id,
    () => null,
  );
  // Only to measure again when it moves: a divider drag moves the text, and so the mark.
  useMarginRect();
  const noteId = useSyncExternalStore(
    useNotesStore.subscribe,
    () => readingNoteFor(useNotesStore.getState().notes, paperId)?.id,
    () => undefined,
  );
  const placed = useSyncExternalStore(
    usePlace.subscribe,
    () => usePlace.getState().placed,
    () => null,
  );

  // After every commit: a strip just raised or just drawn, a margin that moved, a page that re-rendered with its body gone (a tab) — before the paint.
  useLayoutEffect(() => {
    place();
  });

  // While a strip stands: the page's scroll (in the capture phase, so a scrolled pane counts), the window's resize and a change of the stack of cards (one opened
  // or closed: the text makes room for it) ask for a measure in the next frame — one at a time — and the frame repaints before it is drawn.
  useEffect(() => {
    if (id === null) return;
    let pending: number | null = null;
    const run = () => {
      pending = null;
      flushSync(place);
    };
    const schedule = () => {
      if (pending === null) pending = window.requestAnimationFrame(run);
    };
    window.addEventListener("scroll", schedule, true);
    window.addEventListener("resize", schedule);
    const stopStack = useWindows.subscribe(schedule);
    return () => {
      window.removeEventListener("scroll", schedule, true);
      window.removeEventListener("resize", schedule);
      stopStack();
      if (pending !== null) window.cancelAnimationFrame(pending);
    };
  }, [id]);

  // Escape, from the moment the host mounts, so it is the first of the document's Escape listeners when a card is open as well.
  useEffect(() => {
    const onKeyDown = (event: KeyboardEvent) => void takeStripEscape(event, document);
    document.addEventListener("keydown", onKeyDown);
    return () => document.removeEventListener("keydown", onKeyDown);
  }, []);

  // The page keys the host by the paper: a strip never follows the reader to the next one.
  useEffect(
    () => () => {
      useHighlightStrip.getState().hide();
      putPlace(null);
    },
    [],
  );

  if (id === null || noteId === undefined || placed === null || placed.id !== id) return null;
  return <HighlightStrip noteId={noteId} blockId={id} place={placed} />;
}
