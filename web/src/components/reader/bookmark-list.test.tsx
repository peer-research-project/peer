import type { ReactElement, ReactNode } from "react";
import { beforeEach, describe, expect, it, vi } from "vitest";
import { highlightBlock } from "@/lib/notes/blocks";
import type { Block, HighlightSpot, Note } from "@/lib/notes/types";
import type { Bookmark } from "@/store/bookmarks";

// The "bookmark" tab of the contents pane (the owner, 2026-12-29): the paper's bookmarks and its highlighted sentences, each a way to its place. The components are run as
// functions with the hook runtime, and a press is the handler read off the row. Every paper and every word is invented.

const state = vi.hoisted(() => ({ bookmarks: [] as unknown[], notes: [] as unknown[], removed: [] as unknown[], went: [] as unknown[], found: true }));
vi.mock("react", async (original) => {
  const actual = await original<typeof import("react")>();
  const { hookRuntime } = await import("@/test-support/hook-runtime");
  return { ...actual, ...hookRuntime.hooks, useId: () => "id" };
});
vi.mock("@/store/bookmarks", () => ({ useBookmarks: () => state.bookmarks, useBookmarksStore: { getState: () => ({ remove: (...args: unknown[]) => state.removed.push(args) }) } }));
vi.mock("@/store/notes", () => ({ useNotesStore: (select: (s: unknown) => unknown) => select({ notes: state.notes }), readingNoteFor: (notes: Note[]) => notes[0] }));
vi.mock("@/lib/reader/bookmarks", () => ({
  goToPlace: (place: unknown) => (state.went.push(["place", place]), state.found),
  goToMark: (id: string, segment: unknown) => (state.went.push(["mark", id, segment]), state.found),
}));
vi.mock("@/components/notes/highlight-row", () => ({ goToHighlight: (id: string) => void state.went.push(["page", id]) }));

import { hookRuntime } from "@/test-support/hook-runtime";
import { BookmarkList, bookmarkWords, highlightsOf } from "./bookmark-list";
import { ContentsTabs } from "./contents-tabs";
import { BOOKMARKS } from "./copy";

type Props = Record<string, unknown> & { children?: ReactNode };
const all = (node: ReactNode): ReactElement<Props>[] => {
  if (Array.isArray(node)) return node.flatMap(all);
  if (!node || typeof node !== "object" || !("props" in node)) return [];
  const element = node as ReactElement<Props>;
  return [element, ...all(element.props.children)];
};
const wordsOf = (node: ReactNode): string => (Array.isArray(node) ? node.map(wordsOf).join("") : typeof node === "string" || typeof node === "number" ? String(node) : node && typeof node === "object" && "props" in node ? wordsOf((node as ReactElement<Props>).props.children) : "");
const byClass = (node: ReactNode, name: string) => all(node).filter((one) => String(one.props.className ?? "").split(" ").includes(name));

const bookmark = (id: string, section: string, quote: string): Bookmark => ({ id, section, order: 1, createdAt: "2026-12-29T00:00:00.000Z", place: { id: `block-${id}`, offset: 4, quote } });
/** A highlight's block as the app writes it into the note. */
const highlight = (id: string, paragraphId: string, start: number, quote: string, over: Partial<HighlightSpot> = {}): Block =>
  ({ ...highlightBlock({ paperId: "p1", paragraphId, start, end: start + quote.length, quote, colour: "yellow", ...over } as HighlightSpot), id });

beforeEach(() => void Object.assign(state, { bookmarks: [], notes: [], removed: [], went: [], found: true }));

/** Draws the component, makes one press after each drawing that changed something, and gives the last drawing. */
const play = async (draw: () => ReactNode, ...presses: ((view: ReactNode) => void)[]) =>
  (await hookRuntime.mount(() => {
    const view = draw();
    presses.shift()?.(view);
    return view;
  })).value;
const list = (...presses: ((view: ReactNode) => void)[]) => play(() => BookmarkList({ paperId: "p1", reveal: (run) => run() }), ...presses);
const press = (element: ReactElement<Props>) => (element.props.onClick as () => void)();

describe("the paper's highlights in the bookmark tab", () => {
  it("stand in the paper's order, whatever order they were made in, with those of the page's other parts after them", () => {
    const note = { blocks: [
      highlight("late", "paper-section-10-p0", 4, "Tenth section."),
      highlight("other", "explain-answer-1", 0, "An answer's words."),
      highlight("second", "paper-section-2-p3", 90, "Later in a paragraph."),
      highlight("first", "paper-section-2-p3", 5, "Earlier in a paragraph."),
      highlight("opening", "paper-section-2-p0", 0, "The section's first words."),
      highlight("heading", "paper-section-2-p0", 0, "A heading", { segments: [{ paragraphId: "paper-section-2-p0", start: 0, end: 9, quote: "A heading", kind: "heading" }] }),
      highlight("elsewhere", "paper-section-0-p0", 0, "Another paper's.", { paperId: "p2" }),
      { id: "words", type: "text", text: "The reader's own line." } as Block,
    ] } as Pick<Note, "blocks">;
    expect(highlightsOf(note, "p1").map((one) => one.id)).toEqual(["heading", "opening", "first", "second", "late", "other"]);
    expect(highlightsOf(undefined, "p1")).toEqual([]);
  });

  it("are rows that show how the sentence begins, and go to that highlight", async () => {
    state.notes = [{ blocks: [highlight("h1", "paper-section-3-p1", 7, "The films were cut before they cooled.")] }];
    const row = byClass(await list(), "reader-bookmark-highlight")[0];
    expect(wordsOf(row)).toBe("The films were cut before they cooled.");
    press(row);
    expect(state.went).toEqual([["mark", "h1", expect.objectContaining({ paragraphId: "paper-section-3-p1", start: 7 })]]);
  });
});

describe("the paper's bookmarks in the bookmark tab", () => {
  it("say the heading and the page's first words, once each", () => {
    const words = (section: string, quote: string) => bookmarkWords(bookmark("a", section, quote));
    expect(words("2 Methods", "the films   were\ncut")).toEqual({ section: "2 Methods", words: "the films were cut" });
    expect(words("2 Methods", "2 Methods")).toEqual({ section: "2 Methods", words: "" });
    expect(words("", "where \u0000 is small")).toEqual({ section: "", words: "where … is small" });
  });

  it("go to their place, and are taken away by their cross alone", async () => {
    state.bookmarks = [bookmark("a", "1 Start", "First words"), bookmark("b", "", "Second words")];
    const view = await list();
    const rows = byClass(view, "reader-bookmark");
    expect(rows.map(wordsOf)).toEqual(["1 StartFirst words", "Second words"]);
    press(rows[1]);
    expect(state.went).toEqual([["place", (state.bookmarks[1] as Bookmark).place]]);
    const crosses = byClass(view, "reader-bookmark-remove");
    expect(crosses.map((one) => one.props["aria-label"])).toEqual([BOOKMARKS.removeOne("1 Start"), BOOKMARKS.removeOne("Second words")]);
    expect(state.removed).toEqual([]);
    press(crosses[0]);
    expect(state.removed).toEqual([["p1", ["a"]]]);
  });

  it("say so under the row when the paper no longer has those words", async () => {
    state.bookmarks = [bookmark("a", "1 Start", "First words"), bookmark("b", "", "Second words")];
    state.found = false;
    expect(byClass(await list(), "reader-bookmark-lost")).toHaveLength(0);
    const items = all(await list((view) => press(byClass(view, "reader-bookmark")[1]))).filter((one) => one.type === "li");
    expect(items.map((item) => byClass(item, "reader-bookmark-lost").map(wordsOf))).toEqual([[], [BOOKMARKS.lost]]);
  });

  it("says how to begin where there is nothing yet", async () => {
    expect(byClass(await list(), "reader-bookmarks-empty").map(wordsOf)).toEqual([BOOKMARKS.noBookmarks, BOOKMARKS.noHighlights]);
  });
});

describe("the contents pane's three tabs", () => {
  const tabs = (...presses: ((view: ReactNode) => void)[]) => play(() => ContentsTabs({ contents: "the map", bookmarks: "the list", notes: "the notes" }), ...presses);
  const parts = (view: ReactNode, role: string) => all(view).filter((one) => one.props.role === role);
  const read = (view: ReactNode) => ({
    tabs: parts(view, "tab").map((one) => [wordsOf(one), one.props["aria-selected"], one.props.tabIndex]),
    panels: parts(view, "tabpanel").map((one) => [wordsOf(one), one.props.hidden]),
  });

  it("are Contents, bookmark and notes; the ones that are not on show keep their panels", async () => {
    const shown = (on: number) => ({
      tabs: ["Contents", "bookmark", "notes"].map((name, i) => [name, i === on, i === on ? 0 : -1]),
      panels: ["the map", "the list", "the notes"].map((words, i) => [words, i !== on]),
    });
    expect(read(await tabs())).toEqual(shown(0));
    for (const on of [1, 2]) expect(read(await tabs((view) => press(parts(view, "tab")[on])))).toEqual(shown(on));
  });

  it("change by the arrow keys, which the page's own shortcuts then do not see; other keys are left alone", async () => {
    const focused: string[] = [];
    vi.stubGlobal("document", { getElementById: (id: string) => ({ focus: () => focused.push(id) }) });
    const event = { preventDefault: vi.fn(), stopPropagation: vi.fn() };
    const key = (name: string) => (view: ReactNode) => (parts(view, "tablist")[0].props.onKeyDown as (e: unknown) => void)({ ...event, key: name });
    const after = async (...names: string[]) => read(await tabs(...names.map(key))).tabs.findIndex((one) => one[1]);
    expect([await after("ArrowRight"), await after("ArrowRight", "ArrowRight", "ArrowRight"), await after("ArrowLeft"), await after("End", "Home")]).toEqual([1, 0, 2, 0]);
    expect(focused).toEqual(["bookmarks", "bookmarks", "notes", "contents", "notes", "notes", "contents"].map((name) => `id-tab-${name}`));
    expect(event.stopPropagation).toHaveBeenCalledTimes(7);
    event.stopPropagation.mockClear();
    expect([await after("j"), event.stopPropagation.mock.calls.length, focused.length]).toEqual([0, 0, 7]);
    vi.unstubAllGlobals();
  });
});
