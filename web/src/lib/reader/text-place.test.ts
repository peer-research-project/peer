import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { TextDomNode, el, textNodesOf } from "@/test-support/fake-text-dom";
import { blockBox, characterBox, findQuote, findTextPlace, quoteFrom, rangesOfPlace, spotBox, textPlaceOf, wordFrom } from "./text-place";

// A place in the paper's words (`text-place.ts`), over the repository's stand-in DOM. Every sentence is invented.

const LONG = "The lattice was annealed at nine temperatures and each film was then measured twice in the same chamber before it was cut.";
let paper: TextDomNode;
let doc: Document;

/** The paper's blocks, each with its id, as the body draws them. */
function draw(...blocks: TextDomNode[]) {
  paper = el("div", { id: "paper-body" }, ...blocks);
  const all = () => paper.childNodes;
  doc = {
    getElementById: (id: string) => all().find((one) => one.id === id) ?? null,
    querySelectorAll: () => all().filter((one) => one.id),
    createRange: () => {
      const range = { from: null as unknown, to: null as unknown, setStart: (node: TextDomNode, at: number) => void (range.from = [node.data, at]), setEnd: (node: TextDomNode, at: number) => void (range.to = [node.data, at]) };
      return range;
    },
  } as unknown as Document;
}
const block = (id: string, ...kids: (TextDomNode | string)[]) => el("div", { id }, el("p", {}, ...kids));
const node = (words: string) => textNodesOf(paper).find((one) => one.data.includes(words)) as unknown as Node;
const at = (words: string) => textPlaceOf(node(words), textNodesOf(paper).find((one) => one.data.includes(words))!.data.indexOf(words))!;
/** What stands at the place now: the rest of its text node. */
const found = (place: Parameters<typeof findTextPlace>[0]) => {
  const spot = findTextPlace(place, doc);
  return spot && (spot.character ? (spot.character.node as unknown as TextDomNode).data.slice(spot.character.offset) : `<${spot.block.id}>`);
};

beforeEach(() => {
  const blockOf = (one: TextDomNode | null): TextDomNode | null => (one === null || one === paper ? null : one.nodeType === 1 && one.id ? one : blockOf(one.parentNode));
  vi.spyOn(TextDomNode.prototype, "closest").mockImplementation(function (this: TextDomNode, selector: string) {
    return selector === "#paper-body [id]" ? blockOf(this) : null;
  });
  Object.assign(TextDomNode.prototype, {
    compareDocumentPosition(this: TextDomNode, other: TextDomNode) {
      const order = textNodesOf(paper);
      return order.indexOf(other) > order.indexOf(this) ? 4 : 2;
    },
  });
});
afterEach(() => vi.restoreAllMocks());

describe("a place is counted in the block's words", () => {
  it("is found again after a note's mark and tag, or a highlight, has cut its paragraph into other nodes", () => {
    draw(block("b1", LONG));
    const place = at("each film");
    expect(place).toEqual({ id: "b1", offset: LONG.indexOf("each film"), quote: LONG.slice(LONG.indexOf("each film")) });
    draw(block("b1", "The ", el("mark", {}, "lattice"), el("sup", {}, "\u2060Note 1"), " was annealed at nine temperatures and ", el("mark", {}, "each"), " film was then measured twice in the same chamber before it was cut."));
    expect(found(place)).toBe("each");
  });

  it("goes with its words when they have moved inside their block, to the nearest of them", () => {
    draw(block("b1", LONG));
    const place = at("each film");
    draw(block("b1", `Added first. ${LONG}`));
    expect(found(place)).toMatch(/^each film was then/);
    expect(findQuote("ab x ab x ab", { offset: 6, quote: "ab" })).toBe(5);
    expect(findQuote("ab x ab x ab", { offset: 9, quote: "ab" })).toBe(10);
    expect(findQuote("ab x ab", { offset: 5, quote: "ab" })).toBe(5);
    expect(findQuote("ab x ab", { offset: 0, quote: "cd" })).toBe(-1);
    expect(findQuote("ab x ab", { offset: 0, quote: "" })).toBe(-1);
  });

  it("goes with its words to another block when the paper was read again and numbered anew, but never to other words", () => {
    draw(block("b1", LONG));
    const place = at("annealed at nine");
    draw(block("b1", "A new abstract."), block("b2", LONG));
    expect(found(place)).toMatch(/^annealed at nine/);
    draw(block("b1", "A new abstract."), block("b2", LONG.replace("nine", "ten")));
    expect(found(place)).toBeNull();
  });

  it("finds a short quote in another block only where it is all that block says, and in one block only", () => {
    draw(el("h3", { id: "h1" }, "Results"), block("b1", LONG));
    const place = textPlaceOf(textNodesOf(paper)[0] as unknown as Node, 0)!;
    expect(place).toEqual({ id: "h1", offset: 0, quote: "Results" });
    draw(block("h1", "Results of this kind are rare."), el("h3", { id: "h9" }, "Results"));
    // Its own block still begins with the word.
    expect(found(place)).toBe("Results of this kind are rare.");
    draw(block("h1", "Other words."), block("b2", "Results of this kind are rare."), el("h3", { id: "h9" }, "Results"));
    expect(findTextPlace(place, doc)?.block.id).toBe("h9");
    draw(block("h1", "Other words."), el("h3", { id: "h8" }, "Results"), el("h3", { id: "h9" }, "Results"));
    expect(found(place)).toBeNull();
  });

  it("is a figure as a whole, known by its caption's words and not its frame's", () => {
    const figure = (caption: string) => el("figure", { id: "f1" }, el("button", {}, "Click to enlarge"), el("figcaption", {}, caption));
    draw(figure("Figure 1. Nine films."));
    const place = textPlaceOf(paper.querySelector("figure") as unknown as Node)!;
    expect(place).toEqual({ id: "f1", offset: 0, quote: "Figure 1. Nine films." });
    expect(found(place)).toBe("<f1>");
    draw(figure("Figure 2. Another."));
    expect(found(place)).toBeNull();
  });

  it("takes the next word where it is asked for a node that is not words (a note's tag), and the last where none follows", () => {
    draw(block("b1", "Before. ", el("sup", {}, "Note 1"), "After it."));
    expect(textPlaceOf(node("Note 1"), 2)).toEqual({ id: "b1", offset: 8, quote: "After it." });
    draw(block("b1", "Before.", el("sup", {}, "Note 1")));
    expect(textPlaceOf(node("Note 1"), 2)).toEqual({ id: "b1", offset: 6, quote: "." });
  });

  it("is null outside the paper", () => {
    draw(block("b1", LONG));
    expect(textPlaceOf(el("p", {}, "Elsewhere").childNodes[0] as unknown as Node, 0)).toBeNull();
  });
});

describe("the words kept with a place", () => {
  it("end at the end of a word, and are not cut short where there is no space to end at", () => {
    const quote = quoteFrom(LONG, 0);
    expect(quote.length).toBeLessThanOrEqual(90);
    expect(LONG.slice(quote.length)[0]).toBe(" ");
    expect(quoteFrom("x".repeat(200), 5)).toHaveLength(90);
    expect(quoteFrom("Short.", 0)).toBe("Short.");
  });

  it("begin with a whole word where a page begins in the middle of a hyphenated one", () => {
    const words = "an extraordinary film";
    expect(wordFrom(words, 0)).toBe(0);
    expect(wordFrom(words, 3)).toBe(3);
    expect(wordFrom(words, 8)).toBe(17);
    // The last word, and a language without spaces: the place stays where it is.
    expect(wordFrom(words, 19)).toBe(19);
    expect(wordFrom(`${"字".repeat(60)} 完`, 10)).toBe(10);
    draw(block("b1", words));
    expect(textPlaceOf(node(words), 8, { wholeWord: true })).toEqual({ id: "b1", offset: 17, quote: "film" });
    expect(textPlaceOf(node(words), 8)).toEqual({ id: "b1", offset: 8, quote: "ordinary film" });
  });

  it("are given as ranges, one for each node they stand in", () => {
    draw(block("b1", LONG));
    const place = { ...at("each film"), quote: "each film was" };
    draw(block("b1", LONG.slice(0, LONG.indexOf("film")), el("mark", {}, "film"), LONG.slice(LONG.indexOf("film") + 4)));
    const ranges = rangesOfPlace(place, doc) as unknown as { from: [string, number]; to: [string, number] }[];
    expect(ranges.map(({ from, to }) => from[0].slice(from[1], to[1])).join("")).toBe("each film was");
    expect(ranges).toHaveLength(3);
    expect(rangesOfPlace({ ...place, quote: "not there" }, doc)).toEqual([]);
  });
});

describe("where a place is drawn", () => {
  const textNode = (data: string, blank: number[] = []) => {
    const ownerDocument = { createRange: () => { let from = 0; return { setStart: (_: unknown, i: number) => void (from = i), setEnd: () => {}, getBoundingClientRect: () => ({ left: from, width: blank.includes(from) ? 0 : 5 }) }; } };
    return { data, length: data.length, ownerDocument } as unknown as Text;
  };
  const own = { getClientRects: () => [{ left: 900, width: 10 }] } as unknown as Element;

  it("is its character; the next one where that is a space at a line's end; its block where it has none", () => {
    expect(spotBox({ block: own, character: { node: textNode("abc"), offset: 1 } })).toMatchObject({ left: 1 });
    expect(spotBox({ block: own, character: { node: textNode("a c", [1]), offset: 1 } })).toMatchObject({ left: 2 });
    expect(spotBox({ block: own, character: null })).toMatchObject({ left: 900 });
  });

  it("is where a figure was taken from, while a card shows it beside the text: the block after it, or the end of the one before", () => {
    const blocks: Element[] = [];
    const add = (...lefts: number[]) => void blocks.push({ isConnected: true, ownerDocument: { querySelectorAll: () => blocks }, getClientRects: () => lefts.map((left) => ({ left })) } as unknown as Element);
    add(1, 2);
    add();
    add();
    add(3, 4);
    add();
    expect(blocks.map((block) => blockBox(block)?.left)).toEqual([1, 3, 3, 3, 4]);
    expect(blockBox({ ...blocks[1], isConnected: false } as Element)).toBeNull();
    expect(blockBox({ isConnected: true, ownerDocument: { querySelectorAll: () => [] }, getClientRects: () => [] } as unknown as Element)).toBeNull();
  });

  it("is nothing past the end of a node that was cut short", () => {
    expect(characterBox(textNode("abc"), 3)).toBeNull();
    expect(characterBox(textNode("abc"), -1)).toBeNull();
  });
});
