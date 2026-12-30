"use client";

import { useCallback, useEffect, useRef, useState, useSyncExternalStore, type KeyboardEvent, type ReactNode } from "react";
import { createPortal, flushSync } from "react-dom";
import { IconArrowRight, IconBook, IconBookmark } from "@/components/icons";
import { keepBookPlace } from "@/lib/reader/book-place";
import { bringIntoWindow, moveWindow } from "@/lib/reader/book-window";
import { BOOK_ARRIVAL, bookmarksOnShow, readBookmark } from "@/lib/reader/bookmarks";
import type { TextSpot } from "@/lib/reader/text-place";
import { useBookmarks, useBookmarksStore } from "@/store/bookmarks";
import { useReaderPanesStore } from "@/store/reader-panes";
import { READING_SCALE_STEPS, useReadingPrefsStore } from "@/store/reading-prefs";
import { withZoomTransition } from "@/lib/theme";
import { BOOKMARKS } from "./copy";
import "./book-reader.css";

const GAP = 64;
function subscribeToolbar() { return () => {}; }
function getToolbar() { return document.getElementById("reader-book-toolbar-slot"); }
function pageGap(el: HTMLElement) {
  const columns = el.querySelector<HTMLElement>("#paper-body > section");
  const gap = columns ? parseFloat(getComputedStyle(columns).columnGap) : NaN;
  return Number.isFinite(gap) ? gap : GAP;
}

/** Two facing pages are one horizontal step, including the gap after the right page. */
export function bookPageMetrics(width: number, scrollWidth: number, scrollLeft: number, gap = GAP) {
  if (width <= 0) return { page: 1, pages: 1 };
  const step = width + gap;
  const pages = Math.max(1, Math.ceil((scrollWidth + gap - 1) / step));
  return { page: Math.min(pages, Math.max(1, Math.round(scrollLeft / step) + 1)), pages };
}

/** The first pixel of a spread and the last pixel of its full viewport. */
export function bookSpreadOffset(width: number, gap: number, page: number) {
  return Math.max(0, page - 1) * (width + gap);
}

export function BookReader({ children, paperId, available, showingPaper = true, onEnter }: {
  children: ReactNode;
  /** Whose bookmarks the button keeps; without it there is no button. */
  paperId?: string;
  available: boolean;
  showingPaper?: boolean;
  onEnter?: () => void;
}) {
  const [active, setActive] = useState(false);
  const [immersive, setImmersive] = useState(false);
  const [position, setPosition] = useState({ page: 1, pages: 1 });
  const [geometry, setGeometry] = useState({ width: 0, gap: GAP, pages: 1 });
  const bookRef = useRef<HTMLDivElement>(null);
  const pagesRef = useRef<HTMLDivElement>(null);
  const sheetRef = useRef<HTMLDivElement>(null);
  const underlayRef = useRef<HTMLDivElement>(null);
  const turnAnimation = useRef<Animation | null>(null);
  const pendingPage = useRef<number | null>(null);
  const scrollRequested = useRef(false);
  const snapTimer = useRef<ReturnType<typeof setTimeout> | null>(null);
  const [place] = useState(keepBookPlace);
  // Beside a card the book may open at an odd column: its first page is then blank.
  const [shifted, setShifted] = useState(false);
  const bookmarks = useBookmarks(paperId);
  /** The bookmarks that stand on the spread on show. */
  const [marked, setMarked] = useState<string[]>([]);
  const leftPinned = useReaderPanesStore((state) => state.leftPinned);
  const scaleIndex = useReadingPrefsStore((state) => state.scaleIndex);
  const increaseScale = useReadingPrefsStore((state) => state.increaseScale);
  const decreaseScale = useReadingPrefsStore((state) => state.decreaseScale);
  const wasPinned = useRef(leftPinned);
  const toolbarTarget = useSyncExternalStore(subscribeToolbar, getToolbar, () => null);
  const canBook = available;
  const enabled = (active || leftPinned === false) && canBook && showingPaper;

  useEffect(() => {
    const collapsed = wasPinned.current !== false && leftPinned === false;
    wasPinned.current = leftPinned;
    if (!collapsed || !available) return;
    scrollRequested.current = true;
    onEnter?.();
  }, [leftPinned, available, onEnter]);

  const update = useCallback(() => {
    const el = pagesRef.current;
    if (!el) return;
    const columns = el.querySelector<HTMLElement>("#paper-body > section");
    if (!columns) return;
    const width = el.clientWidth;
    const gap = pageGap(el);
    // Measure the column content, not the invisible end spacer or snap points.
    const metrics = bookPageMetrics(width, columns.scrollWidth, el.scrollLeft, gap);
    setPosition(metrics);
    setGeometry((old) => old.width === width && old.gap === gap && old.pages === metrics.pages
      ? old : { width, gap, pages: metrics.pages });
  }, []);

  // After every scroll, and whenever the book is paged again (its text, its width or its height
  // changed), the reader's place is kept: see `lib/reader/book-place.ts`.
  const follow = useCallback(() => {
    const el = pagesRef.current;
    const columns = el?.querySelector<HTMLElement>("#paper-body > section");
    if (el && columns && pendingPage.current === null) {
      const paged = () => flushSync(update);
      place.follow(el, {
        step: el.clientWidth + pageGap(el),
        height: columns.clientHeight,
        beside: el.closest("[data-split]") !== null,
        shifted: bookRef.current?.dataset.shifted === "true",
        paged,
        shift: (on) => { flushSync(() => setShifted(on)); paged(); },
        show: (top, bottom) => { if (bookRef.current) bringIntoWindow(bookRef.current, el, top, bottom); },
        scrollBy: moveWindow,
      });
    }
    update();
  }, [place, update]);

  useEffect(() => {
    const el = pagesRef.current;
    if (!enabled || !el) return;
    const sheet = sheetRef.current;
    const observer = new ResizeObserver(follow);
    observer.observe(el);
    const content = el.firstElementChild;
    if (content) observer.observe(content);
    // The column container's dimensions are fixed; observe its text and
    // visuals as well so font-size changes update the actual page count.
    const observed = new WeakSet<Element>();
    const observeBlocks = () => {
      content?.querySelectorAll("#paper-body p, #paper-body h3, #paper-body figure, #paper-body .reader-equation").forEach((block) => {
        if (!observed.has(block)) { observed.add(block); observer.observe(block); }
      });
    };
    observeBlocks();
    // Columns keep the same outer size even when their text reflows, so a
    // ResizeObserver alone misses changes to reading size and content.
    let reflowTimer: ReturnType<typeof setTimeout> | undefined;
    const mutations = new MutationObserver(() => {
      // React may update the parent scale and its children in the same commit.
      // Measure after both have settled, including in a background tab.
      observeBlocks();
      clearTimeout(reflowTimer);
      reflowTimer = setTimeout(follow, 150);
    });
    const scale = el.closest(".reading-scaled");
    if (scale) mutations.observe(scale, { attributes: true, attributeFilter: ["style"] });
    if (content) mutations.observe(content, { childList: true, characterData: true, subtree: true });
    const frame = requestAnimationFrame(() => {
      follow();
      if (scrollRequested.current) {
        scrollRequested.current = false;
        bookRef.current?.scrollIntoView({ block: "start", behavior: "auto" });
      }
    });
    el.addEventListener("load", follow, true);
    // A bookmark, a highlight or a note was gone to: its words are the reader's place, as words that were pressed are.
    const onArrival = (event: Event) => place.arrive(el, { step: el.clientWidth + pageGap(el) }, (event as CustomEvent<TextSpot>).detail);
    el.addEventListener(BOOK_ARRIVAL, onArrival);
    void document.fonts.ready.then(follow);
    return () => {
      cancelAnimationFrame(frame);
      observer.disconnect();
      mutations.disconnect();
      clearTimeout(reflowTimer);
      if (snapTimer.current) clearTimeout(snapTimer.current);
      turnAnimation.current?.cancel();
      turnAnimation.current = null;
      pendingPage.current = null;
      if (sheet) { sheet.style.visibility = "hidden"; sheet.replaceChildren(); }
      underlayRef.current?.replaceChildren();
      el.removeEventListener("load", follow, true);
      el.removeEventListener(BOOK_ARRIVAL, onArrival);
      place.clear();
      setShifted(false);
    };
  }, [enabled, place, follow]);

  useEffect(() => {
    if (!immersive) return;
    const onEscape = (event: globalThis.KeyboardEvent) => {
      if (event.key !== "Escape" || event.defaultPrevented || document.querySelector('[role="dialog"][aria-modal="true"]')) return;
      event.preventDefault();
      setImmersive(false);
    };
    document.addEventListener("keydown", onEscape);
    return () => document.removeEventListener("keydown", onEscape);
  }, [immersive]);

  const toggle = () => {
    if (!enabled) {
      useReaderPanesStore.getState().setLeftPinned(false);
      onEnter?.();
      setActive(true);
    } else {
      setImmersive(false);
      setActive(false);
      useReaderPanesStore.getState().setLeftPinned(true);
    }
  };
  const turn = useCallback((direction: number) => {
    const el = pagesRef.current;
    if (!el) return;
    const gap = pageGap(el);
    const columns = el.querySelector<HTMLElement>("#paper-body > section");

    // Finish an interrupted turn first so fast, repeated inputs never lose a page.
    turnAnimation.current?.cancel();
    turnAnimation.current = null;
    underlayRef.current?.replaceChildren();
    if (pendingPage.current !== null) {
      el.scrollTo({ left: bookSpreadOffset(el.clientWidth, gap, pendingPage.current), behavior: "instant" });
      pendingPage.current = null;
    }
    const { page, pages } = bookPageMetrics(el.clientWidth, columns?.scrollWidth ?? el.clientWidth, el.scrollLeft, gap);
    const next = Math.max(1, Math.min(pages, page + direction));
    const sheet = sheetRef.current;
    if (next === page) {
      if (sheet) { sheet.style.visibility = "hidden"; sheet.replaceChildren(); }
      update();
      return;
    }
    const commit = () => {
      el.scrollTo({ left: bookSpreadOffset(el.clientWidth, pageGap(el), next), behavior: "instant" });
      pendingPage.current = null;
      place.hold(el, { step: el.clientWidth + pageGap(el) });
      update();
    };
    if (!sheet || typeof sheet.animate !== "function" || window.matchMedia("(prefers-reduced-motion: reduce)").matches) {
      if (sheet) { sheet.style.visibility = "hidden"; sheet.replaceChildren(); }
      commit();
      return;
    }

    pendingPage.current = next;
    const forward = direction > 0;
    // Show the next spread beneath the turning leaf, while the opposite page stays still.
    const snapshot = (host: HTMLElement, right: boolean, offset: number) => {
      const copy = el.cloneNode(true) as HTMLElement;
      copy.className = "reader-book-snapshot";
      copy.setAttribute("aria-hidden", "true");
      copy.setAttribute("inert", "");
      copy.querySelectorAll<HTMLElement>("[id]").forEach((node) => {
        if (node.id === "paper-body") node.dataset.bookSnapshotBody = "";
        if (node.id.startsWith("paper-section-")) node.dataset.bookSnapshotSection = "";
        node.removeAttribute("id");
      });
      copy.style.width = `${el.clientWidth}px`;
      copy.style.height = `${el.clientHeight}px`;
      copy.style.left = right ? `${-el.clientWidth / 2}px` : "0";
      host.replaceChildren(copy);
      copy.scrollLeft = offset;
      host.style.top = `${el.offsetTop}px`;
      host.style.height = `${el.clientHeight}px`;
      host.style.width = `${el.clientWidth / 2}px`;
      host.style.left = `${el.offsetLeft + (right ? el.clientWidth / 2 : 0)}px`;
    };
    const underlay = underlayRef.current;
    if (underlay) snapshot(underlay, forward, bookSpreadOffset(el.clientWidth, gap, next));
    snapshot(sheet, forward, el.scrollLeft);
    sheet.style.visibility = "visible";
    sheet.dataset.direction = forward ? "forward" : "backward";
    sheet.style.transformOrigin = forward ? "left center" : "right center";
    const outgoing = sheet.animate(
      [{ transform: "rotateY(0deg)" }, { transform: `rotateY(${forward ? -90 : 90}deg)` }],
      { duration: 280, easing: "cubic-bezier(.36,0,.66,.32)", fill: "forwards" },
    );
    turnAnimation.current = outgoing;
    outgoing.onfinish = () => {
      commit();
      underlay?.replaceChildren();
      snapshot(sheet, !forward, el.scrollLeft);
      sheet.style.transformOrigin = forward ? "right center" : "left center";
      const incoming = sheet.animate(
        [{ transform: `rotateY(${forward ? 90 : -90}deg)` }, { transform: "rotateY(0deg)" }],
        { duration: 320, easing: "cubic-bezier(.18,.7,.25,1)", fill: "forwards" },
      );
      outgoing.cancel();
      turnAnimation.current = incoming;
      incoming.onfinish = () => {
        sheet.style.visibility = "hidden";
        sheet.replaceChildren();
        incoming.cancel();
        turnAnimation.current = null;
      };
    };
  }, [place, update]);

  // Which bookmarks are on show changes with the spread, the layout and the list. Read once they have settled:
  // a divider being dragged pages the book again on every frame.
  useEffect(() => {
    const timer = setTimeout(() => {
      const el = pagesRef.current;
      setMarked((old) => {
        const now = enabled && el && bookmarks.length > 0 ? bookmarksOnShow(el, bookmarks) : [];
        return now.join() === old.join() ? old : now;
      });
    }, 80);
    return () => clearTimeout(timer);
  }, [enabled, bookmarks, position, geometry, shifted]);

  const toggleBookmark = () => {
    const el = pagesRef.current;
    if (!el || paperId === undefined) return;
    if (pendingPage.current !== null) {
      // A page is still turning: it is the one the reader sees coming that is meant.
      el.scrollTo({ left: bookSpreadOffset(el.clientWidth, pageGap(el), pendingPage.current), behavior: "instant" });
    }
    const here = bookmarksOnShow(el, bookmarks);
    const store = useBookmarksStore.getState();
    if (here.length > 0) return store.remove(paperId, here);
    const place = readBookmark(el);
    if (place) store.add(paperId, place);
  };

  // Focus and browser find can scroll to an arbitrary pixel, bypassing CSS
  // snap. Settle back on a complete spread after any horizontal movement.
  const onScroll = () => {
    follow();
    if (snapTimer.current) clearTimeout(snapTimer.current);
    snapTimer.current = setTimeout(() => {
      const el = pagesRef.current;
      const columns = el?.querySelector<HTMLElement>("#paper-body > section");
      if (!el || !columns) return;
      const gap = pageGap(el);
      const { page } = bookPageMetrics(el.clientWidth, columns.scrollWidth, el.scrollLeft, gap);
      const target = bookSpreadOffset(el.clientWidth, gap, page);
      if (Math.abs(el.scrollLeft - target) > 1) el.scrollTo({ left: target, behavior: "instant" });
    }, 140);
  };
  const onKeyDown = (event: KeyboardEvent<HTMLDivElement>) => {
    if (event.target !== event.currentTarget || !enabled) return;
    if (event.key === "ArrowLeft" || event.key === "ArrowRight") {
      event.preventDefault();
      turn(event.key === "ArrowLeft" ? -1 : 1);
    }
  };

  const modeButton = <button type="button" className="reader-book-mode" aria-pressed={enabled} onClick={toggle}>
    <IconBook size={16} /> {enabled ? "Single column" : "Book view"}
  </button>;
  const toolbar = canBook && <div className={`reader-book-toolbar${enabled ? " reader-book-local-toolbar" : ""}`}>
        <div className="reader-book-mode-group">{modeButton}
        {enabled && <button type="button" className="reader-book-mode reader-book-immersive-toggle" aria-pressed={immersive} onClick={() => setImmersive(!immersive)}>
          <span aria-hidden="true">{immersive ? "↙" : "⤢"}</span> {immersive ? "Exit immersive" : "Immersive"}
        </button>}</div>
        {enabled && <div className="reader-book-navigation" aria-label="Book pages">
          <div className="reader-book-type-controls" role="group" aria-label="Text size">
            <button type="button" aria-label="Smaller text" title="Smaller text" disabled={scaleIndex <= 0} onClick={() => withZoomTransition(decreaseScale)}>A<span aria-hidden="true">−</span></button>
            <button type="button" aria-label="Larger text" title="Larger text" disabled={scaleIndex >= READING_SCALE_STEPS.length - 1} onClick={() => withZoomTransition(increaseScale)}>A<span aria-hidden="true">+</span></button>
          </div>
          {paperId !== undefined && <button type="button" className="reader-book-bookmark" aria-pressed={marked.length > 0} aria-label={marked.length > 0 ? BOOKMARKS.remove : BOOKMARKS.add}
            title={marked.length > 0 ? BOOKMARKS.remove : BOOKMARKS.add} onClick={toggleBookmark}><IconBookmark size={16} filled={marked.length > 0} /></button>}
          <button type="button" aria-label="Previous pages" disabled={position.page <= 1} onClick={() => turn(-1)}><span aria-hidden="true">←</span></button>
          <span aria-live="polite">{position.page} / {position.pages}</span>
          <button type="button" aria-label="Next pages" disabled={position.page >= position.pages} onClick={() => turn(1)}><IconArrowRight size={16} /></button>
        </div>}
      </div>;
  return (
    <div ref={bookRef} className="reader-book" data-active={enabled} data-immersive={enabled && immersive} data-shifted={enabled && shifted}>
      {enabled ? toolbar : toolbarTarget ? createPortal(toolbar, toolbarTarget) : toolbar}
      <div className="reader-book-stage">
      <div ref={pagesRef} className="reader-book-pages" onScroll={enabled ? onScroll : undefined}
        onClickCapture={enabled ? (event) => place.press(event.currentTarget, { step: event.currentTarget.clientWidth + pageGap(event.currentTarget) }, event) : undefined}
        onKeyDown={onKeyDown} tabIndex={enabled ? 0 : undefined}
        role={enabled ? "region" : undefined} aria-label={enabled ? "Paper pages. Use left and right arrow keys to turn pages." : undefined}>
        {children}
        {enabled && geometry.width > 0 && <div className="reader-book-guides" aria-hidden="true">
          {Array.from({ length: geometry.pages }, (_, i) => (
            <span key={i} className="reader-book-snap" style={{ left: bookSpreadOffset(geometry.width, geometry.gap, i + 1) }} />
          ))}
          <span className="reader-book-end" style={{ left: bookSpreadOffset(geometry.width, geometry.gap, geometry.pages) + geometry.width - 1 }} />
        </div>}
      </div>
      {enabled && <><div ref={underlayRef} className="reader-book-turn-underlay" aria-hidden="true" /><div ref={sheetRef} className="reader-book-turn-sheet" aria-hidden="true" /></>}
      </div>
    </div>
  );
}
