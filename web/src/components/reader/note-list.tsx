"use client";

// The "notes" tab of the contents pane (the owner, 2026-12-29): every note taken on words of the paper, in reading order, as two previews of two lines each — the words it was
// taken on, and what it says. A press goes to those words and opens the note where notes open, at the right of the text. The next press puts its note in the place of that one:
// a reader going down the list would else have a card for every row, each lower than the one before. A note opened anywhere else stays.

import { useMemo, useRef, useState } from "react";
import { goToPassage } from "@/components/notes/note-tags";
import { closeSticky, flushSticky } from "@/components/notes/sticky-note";
import { isPageBlockId } from "@/lib/notes/anchor-blocks";
import { contentOf } from "@/lib/notes/answer-note";
import { citeReader, stickyTitle } from "@/lib/notes/blocks";
import { plainInline } from "@/lib/notes/inline";
import type { Note, NoteAnchor, PassageSegment } from "@/lib/notes/types";
import { goToNoteMark } from "@/lib/reader/bookmarks";
import { useWindows } from "@/lib/reader/windows";
import { readingNoteFor, useNotesStore } from "@/store/notes";
import { inReadingOrder } from "./bookmark-list";
import { BOOKMARKS, NOTE_LIST } from "./copy";

export interface NoteEntry {
  /** The note's heading in the paper's note; its window goes by it. */
  id: string;
  anchor: NoteAnchor;
  /** The words it was taken on. */
  passage: string;
  /** Its first two lines with words in them; empty where nothing is written yet. */
  text: string;
}

/** Where the note's words begin. A note of before words were marked knows its paragraph alone. */
const firstPart = ({ segments, paragraphId, quote, start = 0, end = 0 }: NoteAnchor): Pick<PassageSegment, "paragraphId" | "quote" | "start" | "end" | "kind"> =>
  segments?.[0] ?? { paragraphId, quote, start, end };

/** The paper's notes, in reading order. */
export function notesOf(note: Pick<Note, "blocks" | "sources"> | undefined, paperId: string): NoteEntry[] {
  if (!note) return [];
  const read = citeReader(note.sources);
  const entries = note.blocks.flatMap(({ id, type, anchor }) => {
    if (type !== "h3" || anchor?.paperId !== paperId) return [];
    const lines = contentOf(note.blocks, id).map((block) => plainInline(block.text, read).trim()).filter(Boolean);
    return [{ id, anchor, passage: (anchor.segments?.map((part) => part.quote) ?? [anchor.quote]).join(" "), text: lines.slice(0, 2).join("\n") }];
  });
  return inReadingOrder(entries, ({ anchor }) => firstPart(anchor));
}

export function NoteList({ paperId, reveal }: { paperId: string; /** Brings the paper's text on show first, where the other tab is. */ reveal: (run: () => void) => void }) {
  const note = useNotesStore((state) => readingNoteFor(state.notes, paperId));
  const notes = useMemo(() => notesOf(note, paperId), [note, paperId]);
  const [lost, setLost] = useState<string | null>(null);
  /** The note that stands because of this list; one that was already open when its row was pressed is the reader's own. */
  const opened = useRef<string | null>(null);
  const open = ({ id, anchor }: NoteEntry, anchorTop?: number) => {
    const { windows, open: openWindow } = useWindows.getState();
    const stands = (one: string | null) => windows.some((window) => window.id === one);
    const before = opened.current;
    if (before !== id || !stands(id)) opened.current = stands(id) ? null : id;
    if (note && before !== null && before !== id && stands(before)) {
      // What is typed in it is written first.
      flushSticky(before);
      closeSticky(note.id, before);
    }
    openWindow({ id, kind: "sticky", title: stickyTitle(anchor.n), ...(anchorTop === undefined ? {} : { anchorTop }) });
  };
  // The words first: the note then narrows the text, and the page keeps on show the words that were gone to. A note whose words are gone from the paper still opens.
  const goTo = (entry: NoteEntry) => {
    const { id, anchor } = entry;
    if (isPageBlockId(anchor.paragraphId)) {
      setLost(null);
      goToPassage(anchor, { doc: document, navigate: () => setLost(id) });
      open(entry);
    } else reveal(() => {
      setLost(goToNoteMark(anchor.n, firstPart(anchor)) ? null : id);
      // Level with its bookmark in the text, as a press on that opens it.
      open(entry, document.querySelector(`#paper-body [data-note-bookmark="${anchor.n}"]`)?.getBoundingClientRect().top);
    });
  };
  if (notes.length === 0) return <p className="reader-bookmark-list reader-bookmarks-empty">{NOTE_LIST.none}</p>;
  return (
    <ul className="reader-bookmark-list reader-note-list">
      {notes.map((entry) => (
        <li key={entry.id}>
          <button type="button" className="reader-bookmark reader-note" onClick={() => goTo(entry)}>
            <span className="reader-bookmark-section">{stickyTitle(entry.anchor.n)}</span>
            <span className="reader-bookmark-words reader-note-passage">{entry.passage}</span>
            <span className="reader-bookmark-words reader-note-text" data-empty={entry.text === "" || undefined}>{entry.text || NOTE_LIST.empty}</span>
          </button>
          {lost === entry.id && <p role="status" className="reader-bookmark-lost">{BOOKMARKS.lost}</p>}
        </li>
      ))}
    </ul>
  );
}
