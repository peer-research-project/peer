"use client";

// The "bookmark" tab of the contents pane, as a PDF reader's sidebar has it (the owner, 2026-12-29): the paper's bookmarks, and under them every sentence the reader has
// highlighted in it, both in reading order. A row goes to its place, in Book view and in one column. A bookmark is taken away here by its cross; a highlight is the paper's
// note's (`store/notes.ts`) and is taken away where it always was, on the words or in the note.

import { useMemo, useState } from "react";
import { goToHighlight } from "@/components/notes/highlight-row";
import { isPageBlockId } from "@/lib/notes/anchor-blocks";
import { highlightQuote, highlightSegments, readHighlight } from "@/lib/notes/blocks";
import { highlightColour } from "@/lib/notes/highlight-colours";
import type { HighlightSpot, Note, PassageSegment } from "@/lib/notes/types";
import { goToMark, goToPlace } from "@/lib/reader/bookmarks";
import { useBookmarks, useBookmarksStore, type Bookmark } from "@/store/bookmarks";
import { readingNoteFor, useNotesStore } from "@/store/notes";
import { BOOKMARKS } from "./copy";

/** What a row says: the heading, and the words the page begins with where they are not the heading's own (a formula is not words). */
export function bookmarkWords({ section, place }: Pick<Bookmark, "section" | "place">): { section: string; words: string } {
  const words = place.quote.replace(/\u0000/g, " … ").replace(/\s+/g, " ").trim();
  return { section, words: words === section ? "" : words };
}

/** Where a highlight stands in the paper, by its block's id: its section, its block there (a heading before its paragraphs), its first character. What is not the
 *  paper's own text — the Summary, the answers — comes after it. */
function orderOf({ paragraphId, start, kind }: Pick<PassageSegment, "paragraphId" | "start" | "kind">): [number, number, number] {
  const at = /^paper-section-(\d+)-p(\d+)$/.exec(paragraphId);
  return at ? [Number(at[1]), kind === "heading" ? -1 : Number(at[2]), start] : [Infinity, 0, start];
}

/** The entries in reading order; `at` is where one's words begin. */
export function inReadingOrder<Entry>(entries: readonly Entry[], at: (entry: Entry) => Parameters<typeof orderOf>[0]): Entry[] {
  return entries
    .map((entry) => ({ entry, order: orderOf(at(entry)) }))
    .sort((a, b) => {
      const differs = a.order.findIndex((value, index) => value !== b.order[index]);
      return differs < 0 ? 0 : a.order[differs] - b.order[differs];
    })
    .map(({ entry }) => entry);
}

export interface HighlightEntry {
  id: string;
  spot: HighlightSpot;
}

/** The paper's highlights, in reading order. */
export function highlightsOf(note: Pick<Note, "blocks"> | undefined, paperId: string): HighlightEntry[] {
  const entries = (note?.blocks ?? []).flatMap((block) => {
    const spot = readHighlight(block);
    return spot && spot.paperId === paperId ? [{ id: block.id, spot }] : [];
  });
  return inReadingOrder(entries, ({ spot }) => highlightSegments(spot)[0]);
}

export function BookmarkList({ paperId, reveal }: { paperId: string; /** Brings the paper's text on show first, where the other tab is. */ reveal: (run: () => void) => void }) {
  const bookmarks = useBookmarks(paperId);
  const note = useNotesStore((state) => readingNoteFor(state.notes, paperId));
  const highlights = useMemo(() => highlightsOf(note, paperId), [note, paperId]);
  const [lost, setLost] = useState<string | null>(null);
  const went = (id: string, there: boolean) => setLost(there ? null : id);
  const goTo = ({ id, spot }: HighlightEntry) => {
    const first = highlightSegments(spot)[0];
    if (isPageBlockId(first.paragraphId)) {
      went(id, true);
      goToHighlight(id, spot, { doc: document, navigate: () => went(id, false) });
    } else reveal(() => went(id, goToMark(id, first)));
  };
  const lostLine = (id: string) => lost === id && <p role="status" className="reader-bookmark-lost">{BOOKMARKS.lost}</p>;
  return (
    <div className="reader-bookmark-list">
      <h3>{BOOKMARKS.bookmarks}</h3>
      {bookmarks.length === 0 ? <p className="reader-bookmarks-empty">{BOOKMARKS.noBookmarks}</p> : (
        <ul>
          {bookmarks.map((bookmark) => {
            const { section, words } = bookmarkWords(bookmark);
            const remove = BOOKMARKS.removeOne(section || words);
            return (
              <li key={bookmark.id}>
                <button type="button" className="reader-bookmark" onClick={() => reveal(() => went(bookmark.id, goToPlace(bookmark.place)))}>
                  {section && <span className="reader-bookmark-section">{section}</span>}
                  {words && <span className="reader-bookmark-words">{words}</span>}
                </button>
                <button type="button" className="reader-bookmark-remove" aria-label={remove} title={remove}
                  onClick={() => useBookmarksStore.getState().remove(paperId, [bookmark.id])}><span aria-hidden="true">×</span></button>
                {lostLine(bookmark.id)}
              </li>
            );
          })}
        </ul>
      )}
      <h3>{BOOKMARKS.highlights}</h3>
      {highlights.length === 0 ? <p className="reader-bookmarks-empty">{BOOKMARKS.noHighlights}</p> : (
        <ul>
          {highlights.map((entry) => {
            const words = highlightQuote(entry.spot);
            return (
              <li key={entry.id}>
                <button type="button" className="reader-bookmark reader-bookmark-highlight" title={words} onClick={() => goTo(entry)} data-mark={entry.spot.mark}
                  style={{ borderLeftColor: entry.spot.mark ? undefined : highlightColour(entry.spot.colour).fill }}>
                  <span className="reader-bookmark-words">{words}</span>
                </button>
                {lostLine(entry.id)}
              </li>
            );
          })}
        </ul>
      )}
    </div>
  );
}
