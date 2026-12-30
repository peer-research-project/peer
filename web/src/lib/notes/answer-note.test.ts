import { describe, expect, it } from "vitest";
import type { ExplainAnswer } from "@/lib/papers/explain";
import type { ExplainTurn } from "@/store/explain-threads";
import { answerBlocks, answerHead, contentOf, firstAnswerParts, holdsBlocks, literalInline, noteOnPassage, questionOf, replyParts, withAdded, type PassagePlace } from "./answer-note";
import { block } from "./blocks";
import { toMarkdown } from "./export";
import { plainInline } from "./inline";
import type { Block, NoteAnchor } from "./types";

// The owner, 2026-12-29: an "Explain this" answer kept as a note. Here, what its words are as a note's blocks, and which note is the passage's. Every text is invented.

const where = (heading: string | undefined, page: number | undefined) => `§${heading ?? "abstract"}${page ? ` · p.${page}` : ""}`;
const LABELS = { meaning: "What it means", here: "Why it is here" };
const SENTENCE = "We define the ratio as the fraction covered by plates.";
const answer: ExplainAnswer = {
  meaning: "The ratio says how much\n of a sample has turned.",
  here: { text: "It lets the authors compare alloys.", evidence: SENTENCE, evidenceWhere: "Methods", page: 2 },
  items: [{ term: "f_cell", here: "share of the cells", read: "0.57 means most of it" }],
};
const lines = (blocks: readonly Block[]) => blocks.map((b) => `${b.type}: ${b.text}`);
const said = (blocks: readonly Block[]) => blocks.map((b) => plainInline(b.text));

describe("the words of an answer, as a note's blocks", () => {
  it("keeps the first answer whole and in the card's order, its parts named, the paper's sentence a quote", () => {
    expect(lines(answerBlocks(firstAnswerParts(answer, LABELS, where)))).toEqual([
      "text: *Peer's explanation*",
      "text: **What it means:** The ratio says how much of a sample has turned.",
      "text: **Why it is here:** It lets the authors compare alloys.",
      `quote: ${SENTENCE} — §Methods · p.2`,
      "bullet: **f\\_cell:** share of the cells — 0.57 means most of it",
    ]);
  });

  it("keeps a reply under the question it answers, the table above the quote", () => {
    const turn: ExplainTurn = { role: "peer", text: "Two values.", items: answer.items, evidence: SENTENCE };
    expect(lines(answerBlocks(replyParts(turn, where), "What do\nthey  mean?"))).toEqual([
      "text: *Peer's answer to “What do they mean?”*",
      "text: Two values.",
      "bullet: **f\\_cell:** share of the cells — 0.57 means most of it",
      `quote: ${SENTENCE} — §abstract`,
    ]);
  });

  it("takes no quote from an answer that is labelled Peer's own reading", () => {
    expect(firstAnswerParts({ ...answer, here: { ...answer.here, peer: true } }, LABELS, where).some((part) => part.kind === "quote")).toBe(false);
    expect(replyParts({ role: "peer", text: "x", evidence: SENTENCE, peer: true }, where).some((part) => part.kind === "quote")).toBe(false);
  });

  it("keeps the words as they are read: a star or an underscore of theirs is no mark", () => {
    for (const words of ["the *weights* and __x__", "a ==b== c", "x*y*z", "p_i and q_i", "2 * 3 * 4", "a \\* b", "**not bold**"]) expect(plainInline(literalInline(words))).toBe(words);
    // Words that read as themselves are stored as they are.
    expect(literalInline("p_i and 2 * 3")).toBe("p_i and 2 * 3");
    expect(said(answerBlocks([{ kind: "text", text: "the *weights*", label: "A" }], "why *this* or 2 * 3?"))).toEqual(["Peer's answer to “why *this* or 2 * 3?”", "A: the *weights*"]);
  });

  it("cuts a long question at a word", () => {
    const head = plainInline(answerHead("words ".repeat(100)));
    expect(head).toMatch(/^Peer's answer to “(words )+words…”$/);
    expect(head.length).toBeLessThan(200);
    expect(plainInline(answerHead("x".repeat(400)))).toHaveLength("Peer's answer to “…”".length + 160);
  });

  it("keeps the cells of a row that were selected, and nothing for pieces with no words", () => {
    expect(lines(answerBlocks([{ kind: "item", cells: ["of the cells", "0.57 means"] }])).slice(1)).toEqual(["bullet: of the cells — 0.57 means"]);
    expect(answerBlocks([{ kind: "text", text: "  " }, { kind: "item", cells: [" "] }, { kind: "quote", text: "", where: "§1" }])).toEqual([]);
  });

  it("leaves the paper's sentence out of an export, as every quote (P10-09e)", () => {
    const note = { id: "n", title: "N", blocks: answerBlocks(firstAnswerParts(answer, LABELS, where)), sources: {}, createdAt: "", updatedAt: "" };
    const markdown = toMarkdown(note);
    expect(markdown).toContain("**What it means:** The ratio");
    expect(markdown).not.toContain(SENTENCE);
  });

  it("finds the reader's message a reply answers: the last before it, also for a longer reply to the same one", () => {
    const turns: ExplainTurn[] = [{ role: "reader", text: "one" }, { role: "peer", text: "a" }, { role: "reader", text: "two" }, { role: "peer", text: "b" }, { role: "peer", text: "b, longer", detail: true }];
    expect([1, 3, 4].map((i) => questionOf(turns, i))).toEqual(["one", "two", "two"]);
    expect(questionOf(turns, 0)).toBeUndefined();
  });
});

describe("which note is the passage's", () => {
  const segment = (paragraphId: string, start: number, end: number) => ({ paragraphId, quote: "words", start, end, source: "paper" as const });
  const sticky = (n: number, anchor: Partial<NoteAnchor>, id = `s${n}`): Block[] => [
    { ...block("h3", `Note ${n}`), id, anchor: { paperId: "p1", paragraphId: "paper-section-0-p0", quote: "words", n, ...anchor } },
    { ...block("text", `in ${n}`), stickyId: id },
  ];
  const place: PassagePlace = { paperId: "p1", paragraphId: "paper-section-0-p0", passage: "words", segments: [segment("paper-section-0-p0", 4, 9)] };
  const at = (...blocks: Block[][]) => noteOnPassage({ blocks: blocks.flat() }, place);

  it("is the one on the very same words, the latest of them", () => {
    const same = { segments: [segment("paper-section-0-p0", 4, 9)] };
    expect(at(sticky(1, same), sticky(2, { segments: [segment("paper-section-0-p0", 5, 9)] }))).toEqual({ id: "s1", n: 1 });
    expect(at(sticky(1, same), sticky(4, same))).toEqual({ id: "s4", n: 4 });
  });

  it("is none on other words: another place, another paragraph, more paragraphs, another paper, a plain heading, no note", () => {
    expect(at(sticky(1, { segments: [segment("paper-section-0-p1", 4, 9)] }))).toBeNull();
    expect(at(sticky(1, { segments: [segment("paper-section-0-p0", 4, 9), segment("paper-section-0-p1", 0, 5)] }))).toBeNull();
    expect(at(sticky(1, { paperId: "p2", segments: [segment("paper-section-0-p0", 4, 9)] }))).toBeNull();
    expect(at([block("h3", "Note 1")])).toBeNull();
    expect(noteOnPassage(undefined, place)).toBeNull();
  });

  it("goes by the paragraph and the words where a note or a selection has no segments", () => {
    const loose = { ...place, segments: undefined };
    expect(noteOnPassage({ blocks: sticky(1, {}) }, loose)).toEqual({ id: "s1", n: 1 });
    expect(noteOnPassage({ blocks: sticky(1, {}) }, place)).toEqual({ id: "s1", n: 1 });
    expect(noteOnPassage({ blocks: sticky(1, { quote: "other" }) }, loose)).toBeNull();
    expect(noteOnPassage({ blocks: sticky(1, { paragraphId: "x" }) }, loose)).toBeNull();
  });

  it("reads a note's content without its heading or the next note's", () => {
    const blocks = [...sticky(1, {}), ...sticky(2, {})];
    expect(said(contentOf(blocks, "s1"))).toEqual(["in 1"]);
    expect(contentOf(blocks, "none")).toEqual([]);
  });
});

describe("what a note holds already", () => {
  const added = answerBlocks([{ kind: "text", text: "One." }, { kind: "text", text: "Two." }]);

  it("knows an answer that is in it whole, whatever is around it", () => {
    expect(holdsBlocks([block("text", "mine"), ...added.map((b) => ({ ...b, id: "other", stickyId: "s1" })), block("text", "more")], added)).toBe(true);
  });

  it("does not take a part of it, a changed line, another kind of line or nothing for it", () => {
    expect(holdsBlocks(added.slice(0, 2), added)).toBe(false);
    expect(holdsBlocks([added[0], block("text", "One, changed."), added[2]], added)).toBe(false);
    expect(holdsBlocks([added[0], block("quote", "One."), added[2]], added)).toBe(false);
    expect(holdsBlocks([added[0], block("text", "between"), added[1], added[2]], added)).toBe(false);
    expect(holdsBlocks([block("text", "x")], [])).toBe(false);
  });

  it("puts new words under what is there; the empty lines at the end give way, the ones between do not", () => {
    const content = [block("text", "mine"), block("text", ""), block("text", "also mine"), block("text", " "), block("text", "")];
    expect(said(withAdded(content, added))).toEqual(["mine", "", "also mine", "Peer's explanation", "One.", "Two."]);
    expect(said(withAdded([block("text", "")], added))).toEqual(["Peer's explanation", "One.", "Two."]);
    expect(withAdded([block("divider", "")], added)).toHaveLength(4);
  });
});
