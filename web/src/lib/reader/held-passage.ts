// The words a card is about stay lit while the card stands (the owner, 2026-12-29: "I want the highlight to remain during operation with the floating notes or
// explaining ai chat box").
//
// The browser has one selection, and a card's own field takes it the moment the reader types there; the page also ends it on purpose when a button of the selection's
// group is pressed (`selection-toolbar.tsx`), so that Escape's first press is the card's. So the light is not the selection. It is the browser's own highlight painting
// (`CSS.highlights`, drawn by `::highlight(peer-held-passage)` in `globals.css` in the selection's colours): nothing is put into the page's markup, nothing is stored,
// and a browser without it shows the card and its quote as before.
//
// A passage is held by the id of the card it was opened for: the explain card holds the one it explains (`explain-box.tsx`), a sticky the one it was taken on until its
// window closes (`holdWhileOpen`). It is kept as places in the words of its blocks, not as a live range: taking a note redraws the paragraph (its mark and its tag), which
// empties a range that stood in it. The places are found again whenever the page changes under them, and a block that no longer holds the very words there is not
// lit: other words never are in their place.

import { domTextEnv } from "@/components/notes/block-marks";
import { rawSpanOf, readBlockText } from "@/lib/notes/anchor-blocks";
import type { ExplainSegment } from "@/lib/notes/selection-segments";
import type { PassageSegment } from "@/lib/notes/types";
import { useWindows } from "./windows";

/** The name the light is painted under; `globals.css` gives it its colours. */
export const HELD_HIGHLIGHT = "peer-held-passage";

/** What a selection says of its words' places: `segments` has each block's words and kind, `explainSegments` where they stand in the block's words. */
export interface HeldSelection {
  segments?: readonly PassageSegment[];
  explainSegments?: readonly ExplainSegment[];
}

interface HeldPart {
  paragraphId: string;
  source: PassageSegment["source"];
  kind: PassageSegment["kind"];
  quote: string;
  start: number;
  end: number;
}

const held = new Map<string, HeldPart[]>();
let lit: { range: Range; text: string }[] = [];
/** Some held words are not on the page now (their tab is not the one on show): any change may bring them back. */
let missing = false;
let stopWatching: (() => void) | null = null;

function partsOf(selection: HeldSelection): HeldPart[] {
  const { segments = [], explainSegments = [] } = selection;
  if (segments.length !== explainSegments.length) return [];
  return segments.map((segment, i) => ({
    paragraphId: segment.paragraphId,
    source: segment.source,
    kind: segment.kind,
    quote: segment.quote,
    start: explainSegments[i].start,
    end: explainSegments[i].end,
  }));
}

/** The elements that may hold a part's words: what `drawableSegments` read them from, found again by the block's id. */
function rootsOf(part: HeldPart): Element[] {
  if (part.source === "summary" || part.source === "answer") {
    const named = document.querySelector(`[data-explain-id="${CSS.escape(part.paragraphId)}"]`);
    return [named, document.getElementById(part.paragraphId)].filter((el): el is HTMLElement => el !== null);
  }
  const block = document.getElementById(part.paragraphId);
  if (!block) return [];
  if (part.kind === "heading") return [block];
  return Array.from(block.querySelectorAll(part.kind === "caption" ? "figcaption" : ":scope > p"));
}

/** A part's words as ranges of the page as it stands, one for each text node; none where the page does not hold those words at that place. */
function rangesOf(part: HeldPart): Range[] {
  for (const root of rootsOf(part)) {
    const words = readBlockText(root, domTextEnv());
    if (words.text.slice(part.start, part.end) !== part.quote) continue;
    return words.runs.flatMap((run) => {
      const span = rawSpanOf(run, part.start, part.end);
      if (!span) return [];
      const range = document.createRange();
      range.setStart(run.node as unknown as Node, span.start);
      range.setEnd(run.node as unknown as Node, span.end);
      return [range];
    });
  }
  return [];
}

const canPaint = () => typeof document !== "undefined" && typeof Highlight === "function" && typeof CSS !== "undefined" && CSS.highlights !== undefined;

function paint(): void {
  if (!canPaint()) return;
  const found = [...held.values()].flat().map(rangesOf);
  missing = found.some((ranges) => ranges.length === 0);
  lit = found.flat().map((range) => ({ range, text: range.toString() }));
  if (lit.length === 0) CSS.highlights.delete(HELD_HIGHLIGHT);
  else CSS.highlights.set(HELD_HIGHLIGHT, new Highlight(...lit.map((one) => one.range)));
}

/** Watches the page while a passage is held, and paints again, once a frame at most, when what is lit is no longer the words it was. */
function watch(): void {
  if (stopWatching || !canPaint() || typeof MutationObserver === "undefined") return;
  let frame: number | null = null;
  const observer = new MutationObserver(() => {
    frame ??= requestAnimationFrame(() => {
      frame = null;
      if (missing || lit.some((one) => !one.range.startContainer.isConnected || one.range.toString() !== one.text)) paint();
    });
  });
  observer.observe(document.body, { subtree: true, childList: true, characterData: true });
  stopWatching = () => {
    observer.disconnect();
    if (frame !== null) cancelAnimationFrame(frame);
    stopWatching = null;
  };
}

/** Keeps the selection's words lit for the card `id`, in place of any it held; returns what lets them go. */
export function holdPassage(id: string, selection: HeldSelection): () => void {
  const parts = partsOf(selection);
  held.set(id, parts);
  paint();
  watch();
  return () => {
    // The card has taken another passage since: that one is not this caller's to let go.
    if (held.get(id) !== parts) return;
    held.delete(id);
    paint();
    if (held.size === 0) stopWatching?.();
  };
}

/** Keeps the selection's words lit for as long as the window `id` stands in the margin's stack. */
export function holdWhileOpen(id: string, selection: HeldSelection): void {
  const release = holdPassage(id, selection);
  const stop = useWindows.subscribe(({ windows }) => {
    if (windows.some((one) => one.id === id)) return;
    stop();
    release();
  });
}
