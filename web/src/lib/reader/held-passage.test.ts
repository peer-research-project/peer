// The words a card is about stay lit while the card stands (`held-passage.ts`). In plain Node there is no `CSS.highlights`, no `Range` and no page: each is a stand-in
// here, over the text tree of `fake-text-dom`. How the light looks is seen in a real browser.
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { TextDomNode, el, text, textNodesOf } from "@/test-support/fake-text-dom";
import { HELD_HIGHLIGHT, holdPassage, holdWhileOpen, type HeldSelection } from "./held-passage";
import { useWindows } from "./windows";

class FakeRange {
  startContainer!: TextDomNode & { isConnected?: boolean };
  from = 0;
  to = 0;
  setStart(node: TextDomNode, offset: number) {
    this.startContainer = node;
    this.from = offset;
  }
  setEnd(_node: TextDomNode, offset: number) {
    this.to = offset;
  }
  toString() {
    return this.startContainer.data.slice(this.from, this.to);
  }
}

let page: TextDomNode;
let highlights: Map<string, { ranges: FakeRange[] }>;
let mutated: (() => void) | null;
let frames: (() => void)[];
const lit = () => highlights.get(HELD_HIGHLIGHT)?.ranges.map(String) ?? null;
const all = (node: TextDomNode): TextDomNode[] => [node, ...node.childNodes.flatMap(all)];
const connected = (node: TextDomNode) => all(page).includes(node);
/** What the page does after it has changed: the observer hears of it, and the paint waits for the frame. */
const changed = () => {
  mutated?.();
  frames.splice(0).forEach((run) => run());
};

/** A paragraph of the paper's body as the page draws it: the block carries the id, its `p` the words. */
function paragraph(id: string, ...kids: (TextDomNode | string)[]): TextDomNode {
  const block = el("div", { id }, el("p", {}, ...kids));
  Object.assign(block, { querySelectorAll: (selector: string) => (selector === ":scope > p" ? block.childNodes.filter((kid) => kid.nodeName.toLowerCase() === "p") : []) });
  return block;
}
const WORDS = "Lithium moves through the cobalt layer slowly.";
const chosen = (quote: string, id = "paper-section-1-p0", within = WORDS): HeldSelection => ({
  segments: [{ paragraphId: id, source: "paper", kind: "paragraph", quote, start: 0, end: quote.length }],
  explainSegments: [{ paragraphId: id, source: "paper", start: within.indexOf(quote), end: within.indexOf(quote) + quote.length }],
});

beforeEach(() => {
  page = el("div", {}, paragraph("paper-section-1-p0", WORDS), paragraph("paper-section-1-p1", "Sodium does not."));
  highlights = new Map();
  mutated = null;
  frames = [];
  vi.stubGlobal("Highlight", class { ranges: FakeRange[]; constructor(...ranges: FakeRange[]) { this.ranges = ranges; } });
  vi.stubGlobal("CSS", { highlights, escape: (value: string) => value });
  vi.stubGlobal("requestAnimationFrame", (run: () => void) => frames.push(run));
  vi.stubGlobal("cancelAnimationFrame", () => {});
  vi.stubGlobal("MutationObserver", class { constructor(told: () => void) { mutated = told; } observe() {} disconnect() { mutated = null; } });
  vi.stubGlobal("document", {
    body: {},
    getElementById: (id: string) => all(page).find((node) => node.id === id) ?? null,
    querySelector: (selector: string) => all(page).find((node) => selector === `[data-explain-id="${node.attrs["data-explain-id"]}"]`) ?? null,
    createRange: () => new FakeRange(),
  });
  Object.defineProperty(TextDomNode.prototype, "isConnected", { configurable: true, get(this: TextDomNode) { return connected(this); } });
  useWindows.setState({ windows: [] });
});
afterEach(() => {
  useWindows.setState({ windows: [] });
  delete (TextDomNode.prototype as { isConnected?: boolean }).isConnected;
  vi.unstubAllGlobals();
});

describe("held-passage: the words a card is about stay lit", () => {
  it("lights the very words, and puts the light out when the card lets them go", () => {
    const release = holdPassage("explain", chosen("the cobalt layer"));
    expect(lit()).toEqual(["the cobalt layer"]);
    release();
    expect(lit()).toBeNull();
    expect(mutated).toBeNull();
  });

  it("keeps them lit when the paragraph is drawn again around them: a note's mark and its tag cut the words into pieces", () => {
    const release = holdPassage("explain", chosen("the cobalt layer slowly"));
    page.removeChild(page.childNodes[0]);
    page.insertBefore(
      paragraph("paper-section-1-p0", "Lithium moves through ", el("mark", { "data-note": "1" }, text("the cobalt layer")), el("sup", {}, "1"), " slowly."),
      page.childNodes[0],
    );
    changed();
    expect(lit()).toEqual(["the cobalt layer", " slowly"]);
    release();
  });

  it("does not paint again for a change that leaves the words alone (typing in a note)", () => {
    const release = holdPassage("explain", chosen("the cobalt layer"));
    const before = highlights.get(HELD_HIGHLIGHT);
    page.appendChild(el("div", {}, "typed in a note"));
    changed();
    expect(highlights.get(HELD_HIGHLIGHT)).toBe(before);
    release();
  });

  it("lights nothing where the block no longer holds the words, and lights them again when it does", () => {
    const release = holdPassage("explain", chosen("the cobalt layer"));
    const words = textNodesOf(page)[0];
    words.data = "Another paper's paragraph, with other words in it.";
    changed();
    expect(lit()).toBeNull();
    words.data = WORDS;
    changed();
    expect(lit()).toEqual(["the cobalt layer"]);
    release();
  });

  it("holds one passage for each card: a new one takes the old one's place, and the old one's release does not touch it", () => {
    const first = holdPassage("explain", chosen("Lithium moves"));
    const second = holdPassage("explain", chosen("the cobalt layer"));
    first();
    expect(lit()).toEqual(["the cobalt layer"]);
    const note = holdPassage("note", chosen("Sodium", "paper-section-1-p1", "Sodium does not."));
    expect(lit()).toEqual(["the cobalt layer", "Sodium"]);
    second();
    expect(lit()).toEqual(["Sodium"]);
    note();
  });

  it("lights a passage that comes back to the page while another card's stands lit", () => {
    const block = page.childNodes[1];
    page.removeChild(block);
    const first = holdPassage("explain", chosen("the cobalt layer"));
    const note = holdPassage("note", chosen("Sodium", "paper-section-1-p1", "Sodium does not."));
    expect(lit()).toEqual(["the cobalt layer"]);
    page.appendChild(block);
    changed();
    expect(lit()).toEqual(["the cobalt layer", "Sodium"]);
    first();
    note();
  });

  it("lights a Summary block's words by the id the selection was read from", () => {
    page.appendChild(el("div", { "data-explain-id": "summary-proposal" }, "A short claim."));
    const release = holdPassage("explain", {
      segments: [{ paragraphId: "summary-proposal", source: "summary", quote: "short claim", start: 2, end: 13 }],
      explainSegments: [{ paragraphId: "summary-proposal", source: "summary", start: 2, end: 13 }],
    });
    expect(lit()).toEqual(["short claim"]);
    release();
  });

  it("holds a note's words until its window closes, not when another card does", () => {
    const { open, close } = useWindows.getState();
    open({ id: "note-1", kind: "sticky", title: "Note 1" });
    open({ id: "other", kind: "notes", title: "Notes" });
    holdWhileOpen("note-1", chosen("the cobalt layer"));
    close("other");
    expect(lit()).toEqual(["the cobalt layer"]);
    close("note-1");
    expect(lit()).toBeNull();
  });

  it("does nothing, and breaks nothing, in a browser that cannot paint a highlight", () => {
    vi.stubGlobal("CSS", {});
    expect(() => holdPassage("explain", chosen("the cobalt layer"))()).not.toThrow();
    expect(highlights.size).toBe(0);
  });
});
