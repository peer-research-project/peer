import type { ReactElement, ReactNode } from "react";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { block, stickyBlocks } from "@/lib/notes/blocks";
import type { Block, Note, NoteAnchor, PassageSegment } from "@/lib/notes/types";

// The "notes" tab of the contents pane (the owner, 2026-12-29: "each single note will show both the sentence highlighted and the notes itself … only show the first two line"; "when
// you click on it, it will bring you to the highlighted sentence and the note will appear on the right panel"). Run as in `bookmark-list.test.tsx`. Every word is invented.

const state = vi.hoisted(() => ({ notes: [] as unknown[], did: [] as unknown[][], found: true, revealed: 0, standing: [] as string[] }));
vi.mock("react", async (original) => {
  const actual = await original<typeof import("react")>();
  const { hookRuntime } = await import("@/test-support/hook-runtime");
  return { ...actual, ...hookRuntime.hooks };
});
vi.mock("@/store/notes", () => ({ useNotesStore: (select: (s: unknown) => unknown) => select({ notes: state.notes }), readingNoteFor: (notes: Note[]) => notes[0] }));
vi.mock("@/store/bookmarks", () => ({ useBookmarks: () => [], useBookmarksStore: { getState: () => ({}) } }));
vi.mock("@/lib/reader/bookmarks", () => ({ goToNoteMark: (n: number, words: unknown) => (state.did.push(["words", n, words]), state.found) }));
vi.mock("@/components/notes/note-tags", () => ({ goToPassage: (anchor: NoteAnchor, env: { navigate: () => void }) => { state.did.push(["page", anchor.n]); if (!state.found) env.navigate(); } }));
vi.mock("@/lib/reader/windows", () => ({ useWindows: { getState: () => ({
  windows: state.standing.map((id) => ({ id })),
  open: (window: { id: string }) => { state.did.push(["open", window]); state.standing = [...new Set([...state.standing, window.id])]; },
}) } }));
vi.mock("@/components/notes/sticky-note", () => ({
  flushSticky: (id: string) => state.did.push(["write", id]),
  closeSticky: (noteId: string, id: string) => { state.did.push(["close", noteId, id]); state.standing = state.standing.filter((one) => one !== id); },
}));

import { hookRuntime } from "@/test-support/hook-runtime";
import { BOOKMARKS, NOTE_LIST } from "./copy";
import { NoteList, notesOf } from "./note-list";

type Props = Record<string, unknown> & { children?: ReactNode };
const all = (node: ReactNode): ReactElement<Props>[] => {
  if (Array.isArray(node)) return node.flatMap(all);
  if (!node || typeof node !== "object" || !("props" in node)) return [];
  const element = node as ReactElement<Props>;
  return [element, ...all(element.props.children)];
};
const byClass = (node: ReactNode, name: string) => all(node).filter((one) => String(one.props.className ?? "").split(" ").includes(name));
const wordsOf = (view: ReactNode, name: string) => byClass(view, name).map((one) => one.props.children);

const part = (paragraphId: string, quote: string, start = 0, over: Partial<PassageSegment> = {}): PassageSegment => ({ paragraphId, quote, start, end: start + quote.length, source: "paper", kind: "paragraph", ...over });
/** A note as the app writes it into the paper's note: its heading with the passage, and what is under it. */
const taken = (n: number, parts: PassageSegment[], content: Block[], over: Partial<NoteAnchor> = {}): Block[] => {
  const { paragraphId, quote, start, end } = parts[0];
  const header = { ...stickyBlocks({ paperId: "p1", paragraphId, quote, n, start, end, segments: parts, ...over }).header, id: `note-${n}` };
  return [header, ...content.map((one) => ({ ...one, stickyId: header.id }))];
};
const noteWith = (...groups: Block[][]) => ({ id: "the-note", blocks: groups.flat(), sources: {} }) as unknown as Note;

beforeEach(() => void Object.assign(state, { notes: [], did: [], found: true, revealed: 0, standing: [] }));
beforeEach(() => void vi.stubGlobal("document", { querySelector: () => null }));
afterEach(() => void vi.unstubAllGlobals());

/** Draws the list, makes one press after each drawing that changed something, and gives the last drawing. */
const list = async (...presses: number[]) =>
  (await hookRuntime.mount(() => {
    const view = NoteList({ paperId: "p1", reveal: (run) => { state.revealed += 1; run(); } });
    const next = presses.shift();
    if (next !== undefined) (byClass(view, "reader-note")[next].props.onClick as () => void)();
    return view;
  })).value;

describe("the paper's notes in the notes tab", () => {
  it("stand in reading order, each with the words it was taken on and what it says", () => {
    const note = noteWith(
      [block("h1", "A paper"), block("text", "Words of the paper's note, under no note of the text.")],
      taken(1, [part("paper-section-2-p0", "A later claim.")], [block("text", "First.")]),
      taken(2, [part("summary-found", "Found.", 0, { source: "summary" })], [block("text", "Second.")]),
      taken(3, [part("paper-section-0-p1", "A claim."), part("paper-section-0-p2", "And its end.")], [block("text", "Third.")]),
      taken(4, [part("paper-section-0-p5", "1 Start", 0, { kind: "heading" })], [block("text", "Fourth.")]),
      taken(5, [part("paper-section-0-p0", "Of another paper.")], [block("text", "Fifth.")], { paperId: "p2" }),
    );
    expect(notesOf(note, "p1").map(({ id, passage, text }) => [id, passage, text])).toEqual([
      ["note-4", "1 Start", "Fourth."],
      ["note-3", "A claim. And its end.", "Third."],
      ["note-1", "A later claim.", "First."],
      ["note-2", "Found.", "Second."],
    ]);
    expect(notesOf(undefined, "p1")).toEqual([]);
  });

  it("show a note's first two lines with words in them, as they read and not as they are stored", () => {
    const lines = (...content: Block[]) => notesOf(noteWith(taken(1, [part("paper-section-0-p0", "A claim.")], content)), "p1")[0].text;
    expect(lines(block("text", "**What it means:** a *lot*"), block("text", " "), block("divider"), block("bullet", "Then this."), block("text", "And a third line."))).toBe("What it means: a lot\nThen this.");
    expect(lines(block("text", ""))).toBe("");
  });

  it("know a note of before words were marked by its paragraph and its quote", () => {
    const old = { ...block("h3", "Note 1"), id: "old", anchor: { paperId: "p1", paragraphId: "paper-section-1-p0", quote: "An old claim.", n: 1 } };
    const note = noteWith(taken(2, [part("paper-section-3-p0", "Later.")], [block("text", "x")]), [old, block("text", "Old words.")]);
    expect(notesOf(note, "p1").map(({ passage, text }) => [passage, text])).toEqual([["An old claim.", "Old words."], ["Later.", "x"]]);
  });
});

describe("a row of the notes tab", () => {
  const claim = part("paper-section-0-p1", "A claim.", 7);

  it("shows the note's number, the passage and the note, and says when nothing is written", async () => {
    state.notes = [noteWith(taken(1, [claim], [block("text", "My words.")]), taken(2, [part("paper-section-4-p0", "Another.")], [block("text", "")]))];
    const view = await list();
    expect(wordsOf(view, "reader-bookmark-section")).toEqual(["Note 1", "Note 2"]);
    expect(wordsOf(view, "reader-note-passage")).toEqual(["A claim.", "Another."]);
    expect(wordsOf(view, "reader-note-text")).toEqual(["My words.", NOTE_LIST.empty]);
    expect(byClass(view, "reader-note-text").map((one) => one.props["data-empty"])).toEqual([undefined, true]);
    // Each of the two is held to two lines by the class the bookmark tab's words have.
    expect(byClass(view, "reader-bookmark-words")).toHaveLength(4);
  });

  it("goes to the words, and then opens the note at the right", async () => {
    state.notes = [noteWith(taken(3, [claim, part("paper-section-0-p2", "Its end.")], [block("text", "My words.")]))];
    const view = await list(0);
    expect(state.did).toEqual([["words", 3, claim], ["open", { id: "note-3", kind: "sticky", title: "Note 3" }]]);
    expect(state.revealed).toBe(1);
    expect(byClass(view, "reader-bookmark-lost")).toEqual([]);
  });

  it("opens it level with its bookmark in the text, where that stands after the jump", async () => {
    state.notes = [noteWith(taken(3, [claim], [block("text", "x")]))];
    vi.stubGlobal("document", { querySelector: (selector: string) => (selector === '#paper-body [data-note-bookmark="3"]' ? { getBoundingClientRect: () => ({ top: state.did.length ? 240 : 9000 }) } : null) });
    await list(0);
    expect(state.did.at(-1)).toEqual(["open", { id: "note-3", kind: "sticky", title: "Note 3", anchorTop: 240 }]);
  });

  it("goes to words of the Summary by the page's own way there", async () => {
    state.notes = [noteWith(taken(1, [part("summary-found", "Found.", 0, { source: "summary" })], [block("text", "x")]))];
    await list(0);
    expect(state.did).toEqual([["page", 1], ["open", { id: "note-1", kind: "sticky", title: "Note 1" }]]);
    expect(state.revealed).toBe(0);
  });

  it("opens the note also where the paper no longer has the words, and says that under that row", async () => {
    state.notes = [noteWith(taken(1, [claim], [block("text", "x")]), taken(2, [part("paper-section-4-p0", "Another.")], [block("text", "y")]))];
    state.found = false;
    const rows = all(await list(1)).filter((one) => one.type === "li");
    expect(rows.map((row) => wordsOf(row, "reader-bookmark-lost"))).toEqual([[], [BOOKMARKS.lost]]);
    expect(state.did.at(-1)).toEqual(["open", { id: "note-2", kind: "sticky", title: "Note 2" }]);
  });

  describe("pressed after another", () => {
    /** Presses these rows one after the other, on one list. */
    const pressing = async (rows: number[], between: () => void = () => {}) => {
      state.notes = [noteWith(...[1, 2, 3].map((n) => taken(n, [part(`paper-section-${n}-p0`, `Claim ${n}.`)], [block("text", "x")])))];
      const view = await list();
      for (const row of rows) { (byClass(view, "reader-note")[row].props.onClick as () => void)(); between(); }
      return state.standing;
    };

    it("puts its note in the place of the one before, whose words are written first; the cards the reader opened stay", async () => {
      state.standing = ["explain-window", "note-3"];
      expect(await pressing([0, 1])).toEqual(["explain-window", "note-3", "note-2"]);
      expect(state.did.filter(([what]) => what !== "words").map((one) => one.map((part) => (part as { id?: string }).id ?? part))).toEqual([["open", "note-1"], ["write", "note-1"], ["close", "the-note", "note-1"], ["open", "note-2"]]);
    });

    it("keeps the note of a row pressed twice, and never closes one that stood before its row was pressed", async () => {
      expect(await pressing([0, 0])).toEqual(["note-1"]);
      expect(state.did.some(([what]) => what === "close")).toBe(false);
      state.standing = [];
      expect(await pressing([0, 0, 1])).toEqual(["note-2"]);
      state.standing = ["note-2"];
      expect(await pressing([0, 1, 2])).toEqual(["note-2", "note-3"]);
    });

    it("leaves alone a note the reader has closed since", async () => {
      expect(await pressing([0, 1], () => void (state.standing = []))).toEqual([]);
      expect(state.did.some(([what]) => what === "close")).toBe(false);
    });
  });

  it("says how to begin where there is no note yet", async () => {
    expect(wordsOf(await list(), "reader-bookmarks-empty")).toEqual([NOTE_LIST.none]);
  });
});
