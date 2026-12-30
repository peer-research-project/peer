// One note written on two devices, in one. Pure functions; `lib/notes/sync.ts` calls them.
//
// The rule behind every choice here: a merge may keep a line twice as long as
// the reader needs, and never drops one they wrote. Blocks (a paragraph, a
// sticky's heading, a highlight) carry ids that never change, so "the same
// block, changed twice" and "two new blocks" are told apart by id, against the
// version both devices last agreed on (`base`).

import { mergeWholeNote } from "@/store/notes";
import { highlightSegments, ownStickyContents, readHighlight, stickyTitle } from "./blocks";
import type { Block, Note, Source } from "./types";

/** A copy the storage made of an edit it could not place. It is the reader's to sort out, so nothing folds it away. */
export const isConflictCopy = (id: string) => id.startsWith("conflict:");

/**
 * What the reader wrote, as a string to compare: everything but the two stamps and the places a passage stands at.
 * A place is worked out again on each device (`repairAnchors`), so two devices that lay a paper out differently
 * would otherwise go on correcting each other for ever.
 */
export function noteContent(note: Pick<Note, "title" | "blocks" | "sources" | "paperId">): string {
  const blocks = note.blocks.map((b) => {
    const { anchor, highlight, ...rest } = b;
    const spot = (s: { quote: string; paperId?: string; n?: number; colour?: string; mark?: string }) =>
      [s.quote, s.paperId ?? null, s.n ?? null, s.colour ?? null, s.mark ?? null];
    return [
      rest.id, rest.type, rest.text, rest.indent ?? 0, rest.checked ?? false, rest.cite ?? null, rest.hint ?? null,
      rest.stickyId ?? null, rest.stickySaved ?? false,
      anchor ? [spot(anchor), (anchor.segments ?? []).map((s) => s.quote)] : null,
      highlight ? [spot(highlight), (highlight.segments ?? []).map((s) => s.quote)] : null,
    ];
  });
  const sources = Object.keys(note.sources).sort().map((key) => [key, note.sources[key].paperId]);
  return JSON.stringify([note.title, note.paperId ?? null, blocks, sources]);
}

/** Two stickies made apart can both be "Note 2". The ones `theirs` holds keep their numbers; the others take the next free ones. */
function renumbered(blocks: Block[], held: ReadonlySet<string>, count: number): { blocks: Block[]; count: number } {
  const numbered = blocks.filter((b) => b.type === "h3" && b.anchor);
  let top = numbered.reduce((most, b) => Math.max(most, b.anchor!.n), count);
  const taken = new Set(numbered.filter((b) => held.has(b.id)).map((b) => b.anchor!.n));
  const out = blocks.map((b) => {
    if (b.type !== "h3" || !b.anchor || held.has(b.id)) return b;
    const was = b.anchor.n;
    if (!taken.has(was)) { taken.add(was); return b; }
    top += 1;
    taken.add(top);
    return { ...b, text: b.text === stickyTitle(was) ? stickyTitle(top) : b.text, anchor: { ...b.anchor, n: top } };
  });
  return { blocks: out, count: top };
}

/** The same words highlighted on two devices are one highlight: the one `theirs` holds stays. */
function withoutTwinHighlights(blocks: Block[], held: ReadonlySet<string>): Block[] {
  const key = (b: Block): string | null => {
    const spot = b.type === "highlight" ? readHighlight(b) : null;
    return spot ? JSON.stringify([spot.paperId, highlightSegments(spot).map((s) => [s.paragraphId, s.start, s.end, s.quote])]) : null;
  };
  const kept = new Set(blocks.filter((b) => held.has(b.id)).map(key).filter((k): k is string => k !== null));
  return blocks.filter((b) => {
    const k = key(b);
    if (k === null || held.has(b.id)) return true;
    if (kept.has(k)) return false;
    kept.add(k);
    return true;
  });
}

/**
 * Each sticky whole again after a merge: its heading, then every block that is its own. A merge places a new block after its
 * neighbour, so one device's highlight can land inside a sticky the other device went on writing, and a plain paragraph can
 * land right under one, where it would read as the sticky's last line (`stickySpan`): the first goes below, the second above.
 * Both sides' blocks must have come through `ownStickyContents`.
 */
function stickiesWhole(blocks: Block[]): Block[] {
  const headers = new Set(blocks.filter((b) => b.type === "h3" && b.anchor).map((b) => b.id));
  const ownerOf = (b: Block) => (headers.has(b.id) ? b.id : b.stickyId && headers.has(b.stickyId) ? b.stickyId : null);
  const out: Block[] = [];
  for (const b of blocks) {
    if (headers.has(b.id)) { out.push(b, ...blocks.filter((x) => x.id !== b.id && ownerOf(x) === b.id)); continue; }
    if (ownerOf(b)) continue;
    let at = out.length;
    if (b.type === "text" && !b.stickyId) {
      for (let owner = at > 0 ? ownerOf(out[at - 1]) : null; owner; owner = at > 0 ? ownerOf(out[at - 1]) : null) at = out.findIndex((x) => x.id === owner);
    }
    out.splice(at, 0, b);
  }
  return out;
}

const later = (a: string, b: string) => (a > b ? a : b);
const earlier = (a: string, b: string) => (a < b ? a : b);

/**
 * `mine` (this device) and `theirs` (the account), both grown from `base` — null when the two never agreed on one.
 * Whichever side did not move gives way whole; otherwise block by block. Where both rewrote one title, or — with no
 * base — one block, the later writing stands.
 */
export function mergeNotes(base: Note | null, mine: Note, theirs: Note): Note {
  const [m, t] = [noteContent(mine), noteContent(theirs)];
  if (m === t) return theirs;
  if (base) {
    const b = noteContent(base);
    if (b === m) return theirs;
    if (b === t) return mine;
  }
  const mineIsLater = mine.updatedAt > theirs.updatedAt;
  const [mineBlocks, theirBlocks] = [ownStickyContents(mine.blocks), ownStickyContents(theirs.blocks)];
  const merged = base
    ? mergeWholeNote(ownStickyContents(base.blocks), mineBlocks, theirBlocks)
    : mineIsLater
      ? mergeWholeNote([], theirBlocks, mineBlocks)
      : mergeWholeNote([], mineBlocks, theirBlocks);
  const held = new Set(theirs.blocks.map((b) => b.id));
  const blocks = stickiesWhole(withoutTwinHighlights(merged, held));
  const numbers = renumbered(blocks, held, Math.max(mine.stickyCount ?? 0, theirs.stickyCount ?? 0));
  const title = base && base.title === mine.title ? theirs.title : base && base.title === theirs.title ? mine.title : mineIsLater ? mine.title : theirs.title;
  return {
    ...theirs,
    title,
    blocks: numbers.blocks,
    sources: { ...mine.sources, ...theirs.sources },
    ...(theirs.paperId ?? mine.paperId ? { paperId: theirs.paperId ?? mine.paperId } : {}),
    ...(numbers.count > 0 ? { stickyCount: numbers.count } : {}),
    createdAt: earlier(mine.createdAt, theirs.createdAt),
    updatedAt: later(mine.updatedAt, theirs.updatedAt),
  };
}

/**
 * A paper has one note of its own (`readingNoteFor`), and each device makes that note for itself the first time it is
 * needed. Once they meet there are two, and the page would draw only one of them. This folds the paper's notes into the
 * oldest: its blocks, then the others' after them, less the title line every such note opens with. Null when there is
 * nothing to fold.
 */
export function foldReadingNotes(notes: Record<string, Note>): { notes: Record<string, Note>; folded: string[] } | null {
  const byPaper = new Map<string, Note[]>();
  for (const note of Object.values(notes)) {
    if (!note.paperId || isConflictCopy(note.id)) continue;
    byPaper.set(note.paperId, [...(byPaper.get(note.paperId) ?? []), note]);
  }
  const out = { ...notes };
  const folded: string[] = [];
  for (const group of byPaper.values()) {
    if (group.length < 2) continue;
    const [keep, ...rest] = group.sort((a, b) => a.createdAt.localeCompare(b.createdAt) || a.id.localeCompare(b.id));
    out[keep.id] = rest.reduce(foldInto, keep);
    for (const note of rest) {
      delete out[note.id];
      folded.push(note.id);
    }
  }
  return folded.length > 0 ? { notes: out, folded } : null;
}

function foldInto(keep: Note, other: Note): Note {
  const held = new Set(keep.blocks.map((b) => b.id));
  const opening = keep.blocks[0]?.type === "h1" ? keep.blocks[0].text : keep.title;
  // One paper is cited under one key in the folded note, whatever key the other note gave it.
  const rekey = new Map<string, string>();
  const sources: Record<string, Source> = { ...keep.sources };
  for (const [key, source] of Object.entries(other.sources)) {
    const same = Object.values(sources).find((s) => s.paperId === source.paperId);
    if (same) { if (same.key !== key) rekey.set(key, same.key); continue; }
    let free = key;
    for (let i = 2; sources[free]; i++) free = `${key}-${i}`;
    sources[free] = { ...source, key: free };
    if (free !== key) rekey.set(key, free);
  }
  const cited = (b: Block): Block => {
    if (rekey.size === 0) return b;
    // Only inside a citation's brackets (`[@a; @b]`, `inline.ts`): an "@" in the reader's prose is their own.
    const text = b.type === "code" ? b.text : b.text.replace(/\[@[^\]\n]+\]/g, (all) => all.replace(/@([\w:.-]+)/g, (one, key: string) => (rekey.has(key) ? `@${rekey.get(key)}` : one)));
    const cite = b.cite && rekey.has(b.cite) ? rekey.get(b.cite) : b.cite;
    return text === b.text && cite === b.cite ? b : { ...b, text, ...(cite ? { cite } : {}) };
  };
  const added = ownStickyContents(other.blocks)
    .filter((b, i) => !held.has(b.id) && !(i === 0 && b.type === "h1" && (b.text === opening || b.text === other.title)))
    .map(cited);
  const blocks = stickiesWhole(withoutTwinHighlights([...ownStickyContents(keep.blocks), ...added], held));
  const numbers = renumbered(blocks, held, Math.max(keep.stickyCount ?? 0, other.stickyCount ?? 0));
  return {
    ...keep,
    title: keep.title || other.title,
    blocks: numbers.blocks,
    sources,
    ...(numbers.count > 0 ? { stickyCount: numbers.count } : {}),
    updatedAt: later(keep.updatedAt, other.updatedAt),
  };
}

/** The note with every mention of one paper id read as another: the note's own paper, its passages, its sources. The same object when it names none of them. */
export function withPaperId(note: Note, ids: Readonly<Record<string, string>>): Note {
  const to = (id: string) => (Object.hasOwn(ids, id) ? ids[id] : id);
  let touched = false;
  const move = <T extends { paperId: string }>(at: T): T => {
    const next = to(at.paperId);
    if (next === at.paperId) return at;
    touched = true;
    return { ...at, paperId: next };
  };
  const blocks = note.blocks.map((b) => {
    const anchor = b.anchor && move(b.anchor);
    const highlight = b.highlight && move(b.highlight);
    return anchor === b.anchor && highlight === b.highlight ? b : { ...b, ...(anchor ? { anchor } : {}), ...(highlight ? { highlight } : {}) };
  });
  const sources = Object.fromEntries(Object.entries(note.sources).map(([key, source]) => [key, move(source)]));
  const paperId = note.paperId && to(note.paperId);
  if (paperId !== note.paperId) touched = true;
  return touched ? { ...note, blocks, sources, ...(paperId ? { paperId } : {}) } : note;
}
