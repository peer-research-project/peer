// An "Explain this" answer kept as a note on the passage it explains (the owner, 2026-12-29: "我希望能够选中这个解释回答里边的某些文字，或者是整个这个回答，
// 把它一键变成一个 note").
//
// Pure: what an answer's words are as a note's blocks, and which note of the paper is the passage's. The words are kept as the card shows them. Peer's words and the
// paper's own sentence stay apart (§1f.17): the first line says the words are Peer's, and the paper's sentence is a `quote` block — which, like every quoted text, no
// export carries (P10-09e).

import type { ExplainAnswer, ExplainItem } from "@/lib/papers/explain";
import type { ExplainTurn } from "@/store/explain-threads";
import { block, stickyQuote, stickySpan } from "./blocks";
import { plainInline } from "./inline";
import type { Block, Note, NoteAnchor, PassageSegment } from "./types";

/** One piece of an answer, in the card's order. */
export type AnswerPart =
  /** Peer's prose; `label` is the card's own name for the part. */
  | { kind: "text"; text: string; label?: string }
  /** The paper's own sentence; `where` is its attribution, as the card writes it. */
  | { kind: "quote"; text: string; where: string }
  /** A row of the term table: its cells, or the ones selected. */
  | { kind: "item"; cells: readonly string[] };

const oneLine = (text: string) => text.replace(/\s+/g, " ").trim();
const escaped = (text: string) => text.replace(/[*_=]/g, "\\$&");

/** Plain words as a block's source (inline Markdown): a star or an underscore of theirs that would read as a mark is written escaped. */
export function literalInline(text: string): string {
  return plainInline(text) === text ? text : escaped(text);
}

/** The most characters of the reader's question a note repeats. */
const QUESTION_CHARS = 160;

/** The first line of what is kept: whose words they are and, for a reply, the question it answers. */
export function answerHead(question?: string): string {
  const asked = question === undefined ? "" : oneLine(question);
  if (!asked) return "*Peer's explanation*";
  let cut = asked;
  if (asked.length > QUESTION_CHARS) {
    const space = asked.lastIndexOf(" ", QUESTION_CHARS);
    cut = `${asked.slice(0, space > 0 ? space : QUESTION_CHARS).trimEnd()}…`;
  }
  return `*Peer's answer to “${escaped(cut)}”*`;
}

function partBlock(part: AnswerPart): Block | null {
  if (part.kind === "item") {
    const cells = part.cells.map(oneLine).filter(Boolean);
    if (cells.length === 0) return null;
    if (cells.length < 3) return block("bullet", literalInline(cells.join(" — ")));
    const [term, ...rest] = cells;
    return block("bullet", `**${escaped(term)}:** ${literalInline(rest.join(" — "))}`);
  }
  const text = oneLine(part.text);
  if (!text) return null;
  if (part.kind === "quote") return block("quote", literalInline(`${text} — ${part.where}`));
  return block("text", part.label ? `**${escaped(part.label)}:** ${literalInline(text)}` : literalInline(text));
}

/** The blocks a note gets for these pieces: its first line, then one block for each piece. None where the pieces hold no words. */
export function answerBlocks(parts: readonly AnswerPart[], question?: string): Block[] {
  const blocks = parts.map(partBlock).filter((one): one is Block => one !== null);
  return blocks.length === 0 ? [] : [block("text", answerHead(question)), ...blocks];
}

const itemParts = (items: readonly ExplainItem[] = []): AnswerPart[] => items.map((item) => ({ kind: "item", cells: [item.term, item.here, item.read] }));

/** How the card writes where a sentence of the paper stands. */
export type WhereOf = (where: string | undefined, page: number | undefined) => string;

/** The first answer whole, in the card's order. `labels` are the card's names for its two parts. */
export function firstAnswerParts(answer: ExplainAnswer, labels: { meaning: string; here: string }, whereOf: WhereOf): AnswerPart[] {
  const { here } = answer;
  return [
    { kind: "text", text: answer.meaning, label: labels.meaning },
    { kind: "text", text: here.text, label: labels.here },
    ...(here.evidence && here.peer !== true ? [{ kind: "quote", text: here.evidence, where: whereOf(here.evidenceWhere, here.page) } as const] : []),
    ...itemParts(answer.items),
  ];
}

/** One of Peer's replies whole, in the card's order. */
export function replyParts(turn: ExplainTurn, whereOf: WhereOf): AnswerPart[] {
  return [
    { kind: "text", text: turn.text },
    ...itemParts(turn.items),
    ...(turn.evidence && turn.peer !== true ? [{ kind: "quote", text: turn.evidence, where: whereOf(turn.evidenceWhere, turn.page) } as const] : []),
  ];
}

/** The reader's message the turn at `index` answers. */
export function questionOf(turns: readonly ExplainTurn[], index: number): string | undefined {
  return turns.slice(0, index).findLast((turn) => turn.role === "reader")?.text;
}

/** Where a note stands: the paper, the block and the passage, as `addSticky` writes them into its anchor. */
export interface PassagePlace {
  paperId: string;
  paragraphId: string;
  passage: string;
  segments?: readonly PassageSegment[];
}

const spots = (segments: readonly PassageSegment[]) => segments.map((s) => `${s.paragraphId}:${s.start}-${s.end}`).join(" ");

function standsAt(anchor: NoteAnchor, place: PassagePlace): boolean {
  if (anchor.paperId !== place.paperId) return false;
  if (anchor.segments && place.segments) return spots(anchor.segments) === spots(place.segments);
  return anchor.paragraphId === place.paragraphId && anchor.quote === stickyQuote(place.passage);
}

/** The note on exactly this passage, the latest where there are more; null with none. */
export function noteOnPassage(note: Pick<Note, "blocks"> | undefined, place: PassagePlace): { id: string; n: number } | null {
  const header = note?.blocks.findLast((b) => b.type === "h3" && b.anchor !== undefined && standsAt(b.anchor, place));
  return header?.anchor ? { id: header.id, n: header.anchor.n } : null;
}

/** What a sticky holds, its heading left out. */
export function contentOf(blocks: readonly Block[], headerId: string): Block[] {
  const span = stickySpan(blocks, headerId);
  return span ? blocks.slice(span.start + 1, span.end) : [];
}

/** Whether the note already holds all of `added`: its blocks, one after the other. */
export function holdsBlocks(content: readonly Block[], added: readonly Block[]): boolean {
  if (added.length === 0) return false;
  const words = (b: Block) => `${b.type}\n${plainInline(b.text)}`;
  const wanted = added.map(words);
  const held = content.map(words);
  return held.some((_, i) => wanted.every((one, j) => held[i + j] === one));
}

/** The note's content with `added` after what it holds; the empty lines at its end give way. */
export function withAdded(content: readonly Block[], added: readonly Block[]): Block[] {
  let end = content.length;
  while (end > 0 && content[end - 1].text.trim() === "" && content[end - 1].type === "text") end--;
  return [...content.slice(0, end), ...added];
}
