"use client";

// An "Explain this" answer kept as a note with one press (the owner, 2026-12-29). Two ways to it, one note:
//
//   - under each of Peer's answers a button keeps the whole answer;
//   - words selected inside an answer get the same button beside them, and it keeps those words.
//
// The note is the one the paper's "Take notes" makes, on the passage the card explains, so the passage has its tag at once and the note opens, exports and is deleted like
// any other. A passage has one note: what is kept next from the same passage is added to it, and the button says so before it is pressed. Nothing opens over the answer the
// reader is in; the button then opens the note. No request is made: the words are the ones on the card. The rules are `lib/notes/answer-note.ts`.

import { useCallback, useLayoutEffect, useRef, useState, type RefObject } from "react";
import type { Paper } from "@/types";
import type { QuestionAnswers } from "@/lib/papers/report";
import { answerBlocks, contentOf, holdsBlocks, noteOnPassage, withAdded, type AnswerPart, type PassagePlace } from "@/lib/notes/answer-note";
import { stickyTitle } from "@/lib/notes/blocks";
import { citableFromPaper } from "@/lib/notes/cite";
import type { Block, Note } from "@/lib/notes/types";
import { endSelection } from "@/lib/reader/reading-position";
import { useWindows } from "@/lib/reader/windows";
import { IconBook } from "@/components/icons";
import { KEEP_ANSWER } from "@/components/reader/copy";
import { useSettledSelection, type ExplainSelection, type ViewRect } from "@/components/reader/paper-body";
import { readingNoteFor, stripTagText, useNotesStore } from "@/store/notes";
import { flushSticky, stickyAnchorId, takeStickyNote } from "./sticky-note";
import "@/components/reader/selection-toolbar.css";

/** What the card needs to keep an answer: the paper whose note it goes to, and the page's save. */
export interface AnswerNotes {
  paperId: string;
  save: (selection: ExplainSelection, blocks: readonly Block[]) => void;
}

function placeOf(paperId: string, selection: ExplainSelection): PassagePlace {
  return { paperId, paragraphId: stickyAnchorId(selection), passage: stripTagText(selection.passage), segments: selection.segments };
}

/** Keeps `blocks` in the note on the selection's passage: the one that is there, else a new one. Null when no note can be made. */
export function keepAnswer(
  selection: ExplainSelection,
  blocks: readonly Block[],
  input: { paper: Paper; questions?: readonly string[]; forYourQuestions?: readonly QuestionAnswers[]; body?: readonly { paragraphs: readonly string[] }[] },
): { n: number; added: boolean } | null {
  if (blocks.length === 0) return null;
  const { paper, questions, forYourQuestions, body } = input;
  const own = () => readingNoteFor(useNotesStore.getState().notes, paper.id);
  // The passage's places, never the selection itself: the card stands long after the browser's selection has gone, and the paragraph may have been drawn again.
  const { sectionIndex, paragraphIndex, passage, source, paragraphId, segments } = selection;
  const there = noteOnPassage(own(), placeOf(paper.id, selection));
  const note = there ?? takeStickyNote(
    { sectionIndex, paragraphIndex, passage, source, paragraphId, segments, paragraphText: body?.[sectionIndex]?.paragraphs[paragraphIndex] },
    citableFromPaper(paper),
    { questions, forYourQuestions },
    false,
  );
  if (!note) return null;
  // What is typed in the note's open window and not yet written is written first, so the answer goes under it.
  flushSticky(note.id);
  const stored = own();
  if (!stored) return null;
  const content = contentOf(stored.blocks, note.id);
  if (holdsBlocks(content, blocks)) return { n: note.n, added: false };
  useNotesStore.getState().setStickyBlocks(stored.id, note.id, withAdded(content, blocks));
  return { n: note.n, added: true };
}

/** The page's save: keeps the answer and says where it went. */
export function useKeepAnswer({ paper, questions, forYourQuestions, body, say }: Parameters<typeof keepAnswer>[2] & { say: (text: string) => void }): AnswerNotes["save"] {
  return useCallback(
    (selection, blocks) => {
      const kept = keepAnswer(selection, blocks, { paper, questions, forYourQuestions, body });
      say(kept === null ? KEEP_ANSWER.failed : kept.added ? KEEP_ANSWER.saved(kept.n) : KEEP_ANSWER.holds(kept.n));
    },
    [paper, questions, forYourQuestions, body, say],
  );
}

/** What a press on the button would do now: make a note, add to the passage's, or open the one that holds these words already. */
export function answerNoteState(note: Pick<Note, "blocks"> | undefined, place: PassagePlace, blocks: readonly Block[]): { kind: "new" } | { kind: "add" | "open"; id: string; n: number } {
  const there = noteOnPassage(note, place);
  if (!there || !note) return { kind: "new" };
  return { kind: holdsBlocks(contentOf(note.blocks, there.id), blocks) ? "open" : "add", ...there };
}

/** Under an answer: keep all of it. */
export function KeepAnswerButton({ notes, selection, parts, question, className }: { notes: AnswerNotes; selection: ExplainSelection; parts: readonly AnswerPart[]; question?: string; className: string }) {
  const note = useNotesStore((state) => readingNoteFor(state.notes, notes.paperId));
  const blocks = answerBlocks(parts, question);
  const state = answerNoteState(note, placeOf(notes.paperId, selection), blocks);
  return (
    <button
      type="button"
      data-keep-answer={state.kind}
      onClick={(event) => {
        if (state.kind !== "open") return notes.save(selection, blocks);
        useWindows.getState().open({ id: state.id, kind: "sticky", title: stickyTitle(state.n), anchorTop: event.currentTarget.getBoundingClientRect().top });
      }}
      className={className}
    >
      {state.kind === "new" ? KEEP_ANSWER.save : state.kind === "add" ? KEEP_ANSWER.add(state.n) : KEEP_ANSWER.open(state.n)}
    </button>
  );
}

// ── The words selected in an answer ────────────────────────────────────────

/** `range` held inside `el`, or null where they do not meet. */
function within(range: Range, el: Node): Range | null {
  if (!range.intersectsNode(el)) return null;
  const own = document.createRange();
  own.selectNodeContents(el);
  if (range.compareBoundaryPoints(Range.START_TO_START, own) > 0) own.setStart(range.startContainer, range.startOffset);
  if (range.compareBoundaryPoints(Range.END_TO_END, own) < 0) own.setEnd(range.endContainer, range.endOffset);
  return own.collapsed ? null : own;
}

const wordsIn = (range: Range, el: Node) => within(range, el)?.toString().trim() ?? "";

export interface PickedWords {
  parts: AnswerPart[];
  /** The reader's message the answer they are in replies to; absent in the first answer. */
  question?: string;
}

/**
 * The words of the card's answers inside `range`, in order. The card marks what may be kept (`data-answer-part`): a part of Peer's prose (its paragraph, not its label), a
 * sentence of the paper (`EvidenceQuote`: its first words, before the attribution) and a table's row. The reader's messages and the passage's quote are not an answer. Null
 * where the range holds none of it, or runs out of the card.
 */
export function pickWords(range: Range, card: Element): PickedWords | null {
  if (!card.contains(range.commonAncestorContainer)) return null;
  const parts: AnswerPart[] = [];
  let first: Element | null = null;
  for (const el of Array.from(card.querySelectorAll("[data-answer-part]"))) {
    const kind = el.getAttribute("data-answer-part");
    let part: AnswerPart | null = null;
    if (kind === "item") {
      const cells = Array.from(el.children).map((cell) => wordsIn(range, cell)).filter(Boolean);
      if (cells.length > 0) part = { kind: "item", cells };
    } else if (kind === "quote") {
      const sentence = el.querySelector("p")?.firstChild;
      const text = sentence ? wordsIn(range, sentence) : "";
      if (text) part = { kind: "quote", text, where: el.getAttribute("data-answer-where") ?? "" };
    } else {
      const prose = Array.from(el.children).find((child) => child.tagName === "P");
      const text = prose ? wordsIn(range, prose) : "";
      if (text) part = { kind: "text", text };
    }
    if (!part) continue;
    first ??= el;
    parts.push(part);
  }
  if (!first) return null;
  const question = first.closest("[data-answer-to]")?.getAttribute("data-answer-to");
  return { parts, ...(question ? { question } : {}) };
}

const GAP_PX = 6;
const EDGE_PX = 8;

/**
 * Where the button stands: just above the first of the selected lines, or just under the last — where there is no room above, or on a touch screen (`under`), whose own menu
 * stands above the words. Null while the words are scrolled out of the card.
 */
export function wordsButtonPlace(input: { first: ViewRect; last: ViewRect; card: ViewRect; size: { width: number; height: number }; viewport: { width: number; height: number }; under: boolean }): { left: number; top: number } | null {
  const { first, last, card, size, viewport, under } = input;
  if (last.bottom <= card.top || first.top >= card.bottom) return null;
  const above = first.top - size.height - GAP_PX;
  const over = !under && above >= EDGE_PX;
  const top = over ? above : last.bottom + GAP_PX;
  return {
    left: Math.max(EDGE_PX, Math.min((over ? first : last).left, viewport.width - size.width - EDGE_PX)),
    top: Math.max(EDGE_PX, Math.min(top, viewport.height - size.height - EDGE_PX)),
  };
}

const rectOf = ({ left, top, right, bottom }: DOMRect): ViewRect => ({ left, top, right, bottom });

/** Beside words selected in an answer: keep them. */
export function KeepWordsButton({ notes, selection, cardRef }: { notes: AnswerNotes; selection: ExplainSelection; cardRef: RefObject<HTMLElement | null> }) {
  const note = useNotesStore((state) => readingNoteFor(state.notes, notes.paperId));
  const [picked, setPicked] = useState<{ words: PickedWords; range: Range } | null>(null);
  const [place, setPlace] = useState<{ left: number; top: number } | null>(null);
  const buttonRef = useRef<HTMLDivElement | null>(null);

  useSettledSelection((live) => {
    const card = cardRef.current;
    const range = live && live.rangeCount > 0 && !live.isCollapsed ? live.getRangeAt(0).cloneRange() : null;
    const words = card && range ? pickWords(range, card) : null;
    setPicked(range && words ? { words, range } : null);
  });

  // The button stands by the words as the card and the page scroll. It is drawn once unseen, to be measured.
  useLayoutEffect(() => {
    if (!picked) return;
    let frame: number | undefined;
    const read = () => {
      frame = undefined;
      const card = cardRef.current;
      const button = buttonRef.current?.getBoundingClientRect();
      const lines = Array.from(picked.range.getClientRects()).filter((rect) => rect.width > 0);
      if (!card || !button || lines.length === 0) return setPlace(null);
      const next = wordsButtonPlace({
        first: rectOf(lines[0]),
        last: rectOf(lines[lines.length - 1]),
        card: rectOf(card.getBoundingClientRect()),
        size: { width: button.width, height: button.height },
        viewport: { width: window.innerWidth, height: window.innerHeight },
        under: window.matchMedia?.("(hover: none)").matches ?? false,
      });
      setPlace((held) => (held && next && held.left === next.left && held.top === next.top ? held : next));
    };
    const onMove = () => { frame ??= window.requestAnimationFrame(read); };
    read();
    window.addEventListener("scroll", onMove, true);
    window.addEventListener("resize", onMove);
    return () => {
      window.removeEventListener("scroll", onMove, true);
      window.removeEventListener("resize", onMove);
      if (frame !== undefined) window.cancelAnimationFrame(frame);
    };
  }, [picked, cardRef]);

  if (!picked) return null;
  const there = noteOnPassage(note, placeOf(notes.paperId, selection));
  return (
    <div
      ref={buttonRef}
      data-keep-words=""
      style={place ? { left: place.left, top: place.top } : { left: 0, top: 0, visibility: "hidden" }}
      className="reader-selection-toolbar fixed z-[70] bg-surface border border-border-strong shadow-card-hover"
    >
      <button
        type="button"
        // A press must not move the selection.
        onMouseDown={(event) => event.preventDefault()}
        onClick={() => {
          notes.save(selection, answerBlocks(picked.words.parts, picked.words.question));
          setPicked(null);
          endSelection();
        }}
        className="reader-selection-action"
      >
        <IconBook size={15} strokeWidth={1.8} />
        {there ? KEEP_ANSWER.add(there.n) : KEEP_ANSWER.save}
      </button>
    </div>
  );
}
