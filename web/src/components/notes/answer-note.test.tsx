import { createElement, type ReactElement } from "react";
import { renderToStaticMarkup } from "react-dom/server";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

// The two buttons run on the staged hook runtime.
vi.mock("react", async (importOriginal) => {
  const actual = await importOriginal<typeof import("react")>();
  const { stagedRuntime } = await import("@/test-support/staged-runtime");
  return { ...actual, ...stagedRuntime.hooks };
});
// zustand reads React from outside the mock: the notes are read as they stand at the render.
vi.mock("@/store/notes", async (importOriginal) => {
  const actual = await importOriginal<typeof import("@/store/notes")>();
  const store = actual.useNotesStore;
  return { ...actual, useNotesStore: Object.assign(<T,>(pick: (state: ReturnType<typeof store.getState>) => T): T => pick(store.getState()), store) };
});

import { ExplainCard, type ExplainStatus } from "@/components/reader/explain-box";
import type { ExplainSelection } from "@/components/reader/paper-body";
import { answerBlocks, contentOf, type AnswerPart } from "@/lib/notes/answer-note";
import { block } from "@/lib/notes/blocks";
import { plainInline } from "@/lib/notes/inline";
import type { Block } from "@/lib/notes/types";
import { useWindows } from "@/lib/reader/windows";
import { readingNoteFor, useNotesStore } from "@/store/notes";
import { textNodesOf, treeOfMarkup, type TextDomNode } from "@/test-support/fake-text-dom";
import { stagedRuntime } from "@/test-support/staged-runtime";
import type { Paper } from "@/types";
import { KeepAnswerButton, KeepWordsButton, keepAnswer, pickWords, useKeepAnswer, wordsButtonPlace } from "./answer-note";
import { registerStickyWriter } from "./sticky-note";

// The owner, 2026-12-29: "我希望能够选中这个解释回答里边的某些文字，或者是整个这个回答，把它一键变成一个 note". The rules of the words are `lib/notes/answer-note.test.ts`'s; here, the
// note that is made, which words of the real card a selection keeps, and the two buttons. Every text is invented.

const paper = { id: "p1", title: "Slow creep", authors: ["Ann Lee"], publishedDate: "2024" } as unknown as Paper;
const PARAGRAPH = "The ratio rose as the specimen crept.";
const body = [{ paragraphs: [PARAGRAPH] }];
const bounds = { left: 0, top: 100, right: 10, bottom: 120 };
const selectionOf = (quote: string, over: Partial<ExplainSelection> = {}): ExplainSelection => {
  const start = PARAGRAPH.indexOf(quote);
  return { sectionIndex: 0, paragraphIndex: 0, passage: quote, source: "paper", paragraphId: "paper-section-0-p0", bounds, last: bounds,
    segments: [{ paragraphId: "paper-section-0-p0", quote, start, end: start + quote.length, source: "paper", kind: "paragraph" }], ...over } as unknown as ExplainSelection;
};
const passage = selectionOf("The ratio rose");
const words = (text: string): Block[] => answerBlocks([{ kind: "text", text }]);
const note = () => readingNoteFor(useNotesStore.getState().notes, "p1");
const stickies = () => (note()?.blocks ?? []).filter((b) => b.anchor);
const inNote = (n: number) => contentOf(note()!.blocks, stickies().find((b) => b.anchor!.n === n)!.id).map((b) => plainInline(b.text));

beforeEach(() => { useNotesStore.setState({ notes: {} }); useWindows.setState({ windows: [], clock: 0, origin: null }); });
afterEach(() => vi.unstubAllGlobals());

describe("keeping an answer", () => {
  it("makes a note on the passage the card explains, with the answer in it, and opens nothing over the card", () => {
    expect(keepAnswer(passage, words("It grew."), { paper, body })).toEqual({ n: 1, added: true });
    expect(stickies()).toHaveLength(1);
    expect(stickies()[0]).toMatchObject({ text: "Note 1", anchor: { paperId: "p1", paragraphId: "paper-section-0-p0", quote: "The ratio rose", start: 0, end: 14 } });
    expect(inNote(1)).toEqual(["Peer's explanation", "It grew."]);
    expect(useWindows.getState().windows).toEqual([]);
  });

  it("adds the next answer to the passage's note, and another passage gets its own", () => {
    keepAnswer(passage, words("One."), { paper, body });
    expect(keepAnswer(passage, words("Two."), { paper, body })).toEqual({ n: 1, added: true });
    expect(keepAnswer(selectionOf("the specimen"), words("Three."), { paper, body })).toEqual({ n: 2, added: true });
    expect(inNote(1)).toEqual(["Peer's explanation", "One.", "Peer's explanation", "Two."]);
    expect(inNote(2)).toEqual(["Peer's explanation", "Three."]);
  });

  it("does not write the same answer twice", () => {
    keepAnswer(passage, words("One."), { paper, body });
    const before = note();
    expect(keepAnswer(passage, words("One."), { paper, body })).toEqual({ n: 1, added: false });
    expect(note()).toBe(before);
  });

  it("does not ask the selection that made the card whether it still stands: the reader has selected and typed since", () => {
    const gone = selectionOf("The ratio rose", { selectionStillHolds: () => false, measure: () => null } as Partial<ExplainSelection>);
    expect(keepAnswer(gone, words("It grew."), { paper, body })).toEqual({ n: 1, added: true });
  });

  it("writes what is typed in the open note first, so neither is lost", () => {
    keepAnswer(passage, words("One."), { paper, body });
    const id = stickies()[0].id;
    const flush = vi.fn(() => useNotesStore.getState().setStickyBlocks(note()!.id, id, [...contentOf(note()!.blocks, id), block("text", "typed just now")]));
    const done = registerStickyWriter(id, { flush } as never);
    keepAnswer(passage, words("Two."), { paper, body });
    done();
    expect(flush).toHaveBeenCalledTimes(1);
    expect(inNote(1)).toEqual(["Peer's explanation", "One.", "typed just now", "Peer's explanation", "Two."]);
  });

  it("anchors a passage of the Summary to its own block, and finds its note again there", () => {
    const summary = { sectionIndex: -1, paragraphIndex: -1, passage: "What they found", source: "summary", paragraphId: "summary-found", bounds } as unknown as ExplainSelection;
    keepAnswer(summary, words("One."), { paper, body });
    expect(stickies()[0].anchor).toMatchObject({ paragraphId: "summary-found", quote: "What they found" });
    expect(keepAnswer(summary, words("Two."), { paper, body })).toEqual({ n: 1, added: true });
  });

  it("makes no note for nothing", () => {
    expect(keepAnswer(passage, [], { paper, body })).toBeNull();
    expect(note()).toBeUndefined();
  });

  it("tells the reader where the answer went", () => {
    const say = vi.fn();
    const save = stagedRuntime.mount(() => useKeepAnswer({ paper, body, say })).value;
    save(passage, words("One."));
    save(passage, words("One."));
    save(passage, []);
    expect(say.mock.calls.flat()).toEqual(["Saved in Note 1", "Note 1 already has this", "This passage could not take a note. Select the text again."]);
  });
});

// ── The real card's markup ──────────────────────────────────────────────

const SENTENCE = "We define the ratio as the fraction covered.";
const status: ExplainStatus = { kind: "answer", answer: {
  meaning: "It says how much has turned.", here: { text: "They compare alloys with it.", evidence: SENTENCE, evidenceWhere: "2 Methods", page: 2 },
  items: [{ term: "f_cell", here: "share of cells", read: "0.57 is most" }],
} };
const cardMarkup = (over: Partial<Parameters<typeof ExplainCard>[0]> = {}) => renderToStaticMarkup(createElement(ExplainCard, {
  passage: "The ratio rose", heading: "2 Methods", term: null, termWhere: null, canAsk: true, status, onClose: () => {},
  thread: { turns: [{ role: "reader", text: "Why now?" }, { role: "peer", text: "The heat is new.", evidence: SENTENCE, evidenceWhere: "3 Results" }], draft: "", pending: false, failed: false, onDraft: () => {}, onSend: () => {}, onSayMore: () => {} },
  ...over,
}));

/** The few members of a `Range` the reading uses, over the stand-in tree: a point is a text node and an offset, or an element's start or end. */
class TreeRange {
  static START_TO_START = 0;
  static END_TO_END = 2;
  constructor(private root: TextDomNode, public startContainer = root, public startOffset = 0, public endContainer = root, public endOffset = root.childNodes.length) {}
  private spot(node: TextDomNode, offset: number): number {
    let at = 0;
    for (const t of textNodesOf(this.root)) {
      if (t === node) return at + offset;
      if (node.nodeType === 1 && node.contains(t)) return offset === 0 ? at : at + textNodesOf(node).reduce((sum, one) => sum + one.data.length, 0);
      at += t.data.length;
    }
    return at;
  }
  get from() { return this.spot(this.startContainer, this.startOffset); }
  get to() { return this.spot(this.endContainer, this.endOffset); }
  get collapsed() { return this.from >= this.to; }
  get commonAncestorContainer(): TextDomNode {
    for (let n: TextDomNode | null = this.startContainer; n; n = n.parentNode) if (n.contains(this.endContainer)) return n;
    return this.root;
  }
  selectNodeContents(node: TextDomNode) { this.setStart(node, 0); this.setEnd(node, node.nodeType === 3 ? node.data.length : node.childNodes.length); }
  setStart(node: TextDomNode, offset: number) { this.startContainer = node; this.startOffset = offset; }
  setEnd(node: TextDomNode, offset: number) { this.endContainer = node; this.endOffset = offset; }
  intersectsNode(node: TextDomNode) { const own = new TreeRange(this.root); own.selectNodeContents(node); return own.from <= this.to && own.to >= this.from; }
  compareBoundaryPoints(how: number, other: TreeRange) { return how === 0 ? Math.sign(this.from - other.from) : Math.sign(this.to - other.to); }
  toString() { return textNodesOf(this.root).map((t) => t.data).join("").slice(this.from, this.to); }
}

/** The card, and what is kept of the words from `from` to `to` in it (`to` is the first after `from`). */
function picked(from: string, to: string, markup = cardMarkup()) {
  const root = treeOfMarkup(`<main><p>outside</p>${markup}</main>`);
  const card = root.querySelector("[data-explain-card]")!;
  vi.stubGlobal("document", { createRange: () => new TreeRange(root) });
  vi.stubGlobal("Range", TreeRange);
  const nodes = textNodesOf(root);
  const first = nodes.findIndex((t) => t.data.includes(from));
  const last = nodes.findIndex((t, i) => i >= first && t.data.includes(to));
  const range = new TreeRange(root, nodes[first], nodes[first].data.indexOf(from), nodes[last], nodes[last].data.indexOf(to) + to.length);
  return pickWords(range as unknown as Range, card as unknown as Element);
}

describe("the words of the card that a selection keeps", () => {
  it("is just the words selected in a part", () => {
    expect(picked("how much", "has")).toEqual({ parts: [{ kind: "text", text: "how much has" }] });
  });

  it("is the words of each part it runs through, without the card's labels", () => {
    expect(picked("has turned", "compare")).toEqual({ parts: [{ kind: "text", text: "has turned." }, { kind: "text", text: "They compare" }] });
  });

  it("keeps the paper's sentence as a quote, with where it stands and without the attribution's own words", () => {
    expect(picked("the ratio as", "p.2")).toEqual({ parts: [{ kind: "quote", text: "the ratio as the fraction covered.", where: "§2 Methods · p.2" }] });
  });

  it("keeps a table's row by its cells, and not the table's headers", () => {
    expect(picked("Term", "0.57 is")).toEqual({ parts: [{ kind: "item", cells: ["f_cell", "share of cells", "0.57 is"] }] });
    expect(picked("share", "of")).toEqual({ parts: [{ kind: "item", cells: ["share of"] }] });
  });

  it("names the question for words of a reply", () => {
    expect(picked("The heat", "new")).toEqual({ parts: [{ kind: "text", text: "The heat is new" }], question: "Why now?" });
  });

  it("is nothing for the card's labels, the reader's message, the passage's quote or its buttons", () => {
    expect(picked("What it", "means")).toBeNull();
    expect(picked("Why now", "?")).toBeNull();
    expect(picked("The ratio rose", "rose")).toBeNull();
    expect(picked("Say more", "more")).toBeNull();
  });

  it("is nothing for words that run out of the card", () => {
    expect(picked("outside", "how much")).toBeNull();
  });
});

describe("the card's buttons", () => {
  const notes = { paperId: "p1", save: vi.fn(), selection: passage };
  const buttons = (html: string) => [...html.matchAll(/<button[^>]*>([^<]+)<\/button>/g)].map((m) => m[1]);

  it("offers to keep the first answer and each reply, beside Say more, and nothing without the page's notes", () => {
    expect(buttons(cardMarkup({ notes }))).toEqual(["Save as note", "Save as note", "Say more", "Send"]);
    expect(buttons(cardMarkup())).toEqual(["Say more", "Send"]);
    for (const kind of ["loading", "unavailable", "not_in_paper", "none"] as const) expect(buttons(cardMarkup({ notes, status: { kind }, thread: undefined }))).toEqual([]);
  });

  type Pressed = ReactElement<{ children: string; onClick: (event: unknown) => void; "data-keep-answer": string }>;
  const button = (parts: AnswerPart[], question?: string) => stagedRuntime.mount(() => KeepAnswerButton({ notes, selection: passage, parts, question, className: "" }) as Pressed).value;

  it("says what a press does: make a note, add to the passage's, or open the one that has it", () => {
    const save = (_: ExplainSelection, blocks: readonly Block[]) => void keepAnswer(passage, blocks, { paper, body });
    notes.save.mockImplementation(save);
    const event = { currentTarget: { getBoundingClientRect: () => ({ top: 300 }) } };
    const one = button([{ kind: "text", text: "One." }]);
    expect(one.props.children).toBe("Save as note");
    one.props.onClick(event);
    expect(inNote(1)).toEqual(["Peer's explanation", "One."]);
    const reply = button([{ kind: "text", text: "Two." }], "Why?");
    expect(reply.props.children).toBe("Add to Note 1");
    reply.props.onClick(event);
    expect(inNote(1)).toEqual(["Peer's explanation", "One.", "Peer's answer to “Why?”", "Two."]);
    const kept = button([{ kind: "text", text: "One." }]);
    expect(kept.props.children).toBe("Saved — open Note 1");
    expect(useWindows.getState().windows).toEqual([]);
    notes.save.mockClear();
    kept.props.onClick(event);
    expect(notes.save).not.toHaveBeenCalled();
    expect(useWindows.getState().windows).toMatchObject([{ id: stickies()[0].id, kind: "sticky", title: "Note 1" }]);
  });
});

describe("the button beside the selected words", () => {
  const size = { width: 120, height: 40 };
  const viewport = { width: 1000, height: 800 };
  const card = { left: 640, top: 100, right: 1000, bottom: 700 };
  const line = (top: number, left = 700) => ({ left, top, right: left + 100, bottom: top + 20 });
  const place = (over: Partial<Parameters<typeof wordsButtonPlace>[0]> = {}) => wordsButtonPlace({ first: line(300), last: line(330, 650), card, size, viewport, under: false, ...over });

  it("stands just above the first line, or just under the last where there is no room or on a touch screen", () => {
    expect(place()).toEqual({ left: 700, top: 254 });
    expect(place({ under: true })).toEqual({ left: 650, top: 356 });
    expect(place({ first: line(50), last: line(110, 650), card: { ...card, top: 0 } })).toEqual({ left: 650, top: 136 });
  });

  it("stays inside the window", () => {
    expect(place({ first: line(300, 950) })).toEqual({ left: 872, top: 254 });
    expect(place({ first: line(300, -5) })?.left).toBe(8);
    expect(place({ last: line(690), under: true, viewport: { width: 1000, height: 720 } })?.top).toBe(672);
  });

  it("goes while the words are scrolled out of the card", () => {
    expect(place({ first: line(20), last: line(80) })).toBeNull();
    expect(place({ first: line(700), last: line(730) })).toBeNull();
    expect(place({ first: line(20), last: line(81) })).not.toBeNull();
    expect(place({ first: line(699), last: line(730) })).not.toBeNull();
  });

  it("comes once the reader has let go of the words, keeps them on a press, and goes with them", () => {
    vi.useFakeTimers();
    const root = treeOfMarkup(cardMarkup());
    const cardEl = Object.assign(root.querySelector("[data-explain-card]")!, { getBoundingClientRect: () => card });
    const prose = textNodesOf(root).find((t) => t.data.startsWith("It says"))!;
    const range = Object.assign(new TreeRange(root, prose, 3, prose, 7), { getClientRects: () => [{ ...line(300), width: 100 }], cloneRange: () => range });
    const live = { rangeCount: 1, isCollapsed: false, getRangeAt: () => range, removeAllRanges: vi.fn() };
    const heard: Record<string, ((event?: unknown) => void)[]> = {};
    const target = { addEventListener: (type: string, run: () => void) => void (heard[type] ??= []).push(run), removeEventListener: () => {} };
    vi.stubGlobal("Range", TreeRange);
    vi.stubGlobal("document", { ...target, createRange: () => new TreeRange(root) });
    vi.stubGlobal("window", { ...target, setTimeout, clearTimeout, getSelection: () => live, requestAnimationFrame: () => 1, cancelAnimationFrame: () => {}, innerWidth: 1000, innerHeight: 800 });
    const notes = { paperId: "p1", save: vi.fn() };
    type Shown = ReactElement<{ style: object; ref: { current: unknown }; children: ReactElement<{ onClick: () => void; onMouseDown: (event: unknown) => void; children: unknown[] }> }> | null;
    const mounted = stagedRuntime.mount(() => KeepWordsButton({ notes, selection: passage, cardRef: { current: cardEl as never } }) as Shown,
      (shown) => { if (shown) shown.props.ref.current = { getBoundingClientRect: () => size }; });
    stagedRuntime.flush();
    expect(mounted.value).toBeNull();
    const settle = () => stagedRuntime.event(() => { heard.selectionchange.forEach((run) => run()); vi.advanceTimersByTime(200); });
    settle();
    stagedRuntime.rerender();
    expect(mounted.value!.props.style).toEqual({ left: 700, top: 254 });
    const press = mounted.value!.props.children;
    expect(press.props.children[1]).toBe("Save as note");
    const down = { preventDefault: vi.fn() };
    press.props.onMouseDown(down);
    expect(down.preventDefault).toHaveBeenCalled();
    stagedRuntime.event(press.props.onClick);
    expect(notes.save.mock.calls[0][0]).toBe(passage);
    expect(notes.save.mock.calls[0][1].map((b: Block) => b.text)).toEqual(["*Peer's explanation*", "says"]);
    expect(live.removeAllRanges).toHaveBeenCalled();
    expect(mounted.value).toBeNull();
    // Words of a reply, selected and let go of: they are kept under the question they answer.
    const reply = textNodesOf(root).find((t) => t.data === "The heat is new.")!;
    range.setStart(reply, 4);
    range.setEnd(reply, 8);
    settle();
    stagedRuntime.event(mounted.value!.props.children.props.onClick);
    expect(notes.save.mock.calls[1][1].map((b: Block) => b.text)).toEqual(["*Peer's answer to “Why now?”*", "heat"]);
    settle();
    expect(mounted.value).not.toBeNull();
    live.isCollapsed = true;
    settle();
    expect(mounted.value).toBeNull();
    vi.useRealTimers();
  });
});
