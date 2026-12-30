"use client";

// The name of a figure in the paper's sentences, "Figure 3", as a link (the owner, 2026-12-29): a press opens the figure enlarged, by the same store as a press on the
// small figure (`figure-viewer.ts`), so the card, the small figure that steps aside for it and the way back are the same.
//
// A span with a button's role, and no `<button>`: a button's words are one box that cannot run over a line's end, and cannot be selected with the sentence they are in.

import { createContext, useContext, useMemo, type KeyboardEvent, type ReactNode } from "react";
import { figureLinks, figuresByKey, type FigureLink } from "@/lib/papers/figure-mentions";
import type { ReadingFigure } from "@/lib/papers/reading";
import { figureRefKey, figureRefOf } from "@/lib/reader/figure-ref";
import { openFigure, useFigureOpen } from "@/lib/reader/figure-viewer";

/** A figure that can be opened, and the id of its place in the paper. */
export interface MentionTarget {
  figure: ReadingFigure;
  anchor: string;
}
export type FigureMentionLink = FigureLink<MentionTarget>;

const NONE: ReadonlyMap<string, MentionTarget> = new Map();
/** The figures of the paper on the page by what its text calls them. Empty outside the paper's own words. */
const PaperFigures = createContext(NONE);
export function PaperFiguresProvider({ value, children }: { value: ReadonlyMap<string, MentionTarget>; children: ReactNode }) {
  return <PaperFigures.Provider value={value}>{children}</PaperFigures.Provider>;
}

/** The figures of a paper that have a picture to open. */
export function mentionTargets(all: Iterable<MentionTarget>): ReadonlyMap<string, MentionTarget> {
  return figuresByKey([...all].filter(({ figure }) => figure.imageUrl), ({ figure }) => figure.label);
}

/** Where `text` names the figures of the paper on the page. */
export function useFigureLinks(text: string): FigureMentionLink[] {
  const figures = useContext(PaperFigures);
  return useMemo(() => figureLinks(text, figures), [text, figures]);
}

export function FigureMention({ target: { figure, anchor }, children }: { target: MentionTarget; children: ReactNode }) {
  const open = useFigureOpen(figureRefKey(figure));
  const show = () => {
    const ref = figureRefOf(figure, document.getElementById(anchor)?.querySelector("img") ?? null);
    if (ref) openFigure(ref);
  };
  return (
    <span
      role="button"
      tabIndex={0}
      data-figure-mention=""
      aria-expanded={open}
      title={`Open ${figure.label}`}
      className="reader-figure-mention"
      onClick={(event) => {
        // The end of a drag over these words is a selection, and no press.
        const selection = window.getSelection();
        if (!selection || selection.isCollapsed || !selection.containsNode(event.currentTarget, true)) show();
      }}
      onKeyDown={(event: KeyboardEvent<HTMLSpanElement>) => {
        if (event.key !== "Enter" && event.key !== " ") return;
        event.preventDefault();
        // As a press on the words, so that the book keeps them on the page (`book-place.ts`).
        const box = event.currentTarget.getClientRects()[0];
        event.currentTarget.dispatchEvent(new MouseEvent("click", { bubbles: true, clientX: box.left + box.width / 2, clientY: box.top + box.height / 2 }));
      }}
    >
      {children}
    </span>
  );
}
