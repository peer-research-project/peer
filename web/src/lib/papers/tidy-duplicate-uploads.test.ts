import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import type { Paper } from "@/types";
import { block, highlightBlock } from "@/lib/notes/blocks";
import { foldReadingNotes } from "@/lib/notes/merge";
import { readingNote } from "@/lib/notes/templates";
import type { Note } from "@/lib/notes/types";

const feed = vi.hoisted(() => {
  const listeners = new Set<(now: { savedPapers: Paper[] }, before: { savedPapers: Paper[] }) => void>();
  const set = (savedPapers: Paper[]) => { const before = state; state = { ...state, savedPapers }; for (const l of [...listeners]) l(state, before); };
  let state = {
    savedPapers: [] as Paper[],
    savePaper: (p: Paper) => set([p, ...state.savedPapers]),
    unsavePaper: (id: string) => set(state.savedPapers.filter((p) => p.id !== id)),
  };
  return { set, getState: () => state, subscribe: (l: Parameters<typeof listeners.add>[0]) => { listeners.add(l); return () => listeners.delete(l); } };
});
const notes = vi.hoisted(() => { let state = { notes: {} as Record<string, Note> }; return { getState: () => state, setState: (s: typeof state) => { state = s; } }; });
vi.mock("@/store/feed", () => ({ useFeedStore: feed }));
vi.mock("@/store/notes", async (original) => ({ ...(await original<typeof import("@/store/notes")>()), useNotesStore: notes }));

import { duplicateMoves, tidyDuplicateUploads, useUploadMoves, type LiveUpload } from "./tidy-duplicate-uploads";

const TITLE = "Crystal Tectonics in Crack-Resistant Cathode Films";
const copy = (id: string, more: Partial<Paper> = {}) => ({ id: `upload:${id}`, title: TITLE, doi: "10.1021/jacs.5c15436", pageCount: 12, textStatus: "ok", authors: [], ...more }) as unknown as Paper;
const live = (paper: Paper, day: number): LiveUpload => ({ paper, expiresAt: `2027-01-${String(day).padStart(2, "0")}T00:00:00.000Z` });
const written = (paper: Paper, words: string, at: string): Note => {
  const note = readingNote({ id: paper.id, title: paper.title, authors: [], doi: paper.doi }, at);
  return { ...note, blocks: [...note.blocks, block("text", words), highlightBlock({ paperId: paper.id, paragraphId: "p", quote: words, start: 0, end: words.length, colour: "yellow" })] };
};
const table = (...all: Note[]) => Object.fromEntries(all.map((n) => [n.id, n]));

beforeEach(() => { feed.set([]); notes.setState({ notes: {} }); useUploadMoves.setState({ to: {} }); });
afterEach(() => vi.unstubAllGlobals());

describe("duplicateMoves", () => {
  it("keeps the copy the server holds longest", () => {
    expect(duplicateMoves([live(copy("a"), 3), live(copy("b"), 20), live(copy("c"), 9)], [])).toEqual({ "upload:a": "upload:b", "upload:c": "upload:b" });
  });
  it("leaves a supplement, another paper and a copy with no text alone", () => {
    expect(duplicateMoves([live(copy("a"), 20), live(copy("si", { title: "Supporting Information", pageCount: 40 }), 9), live(copy("x", { doi: "10.1/x" }), 9)], [])).toEqual({});
    expect(duplicateMoves([live(copy("scan", { textStatus: "empty" }), 20), live(copy("a"), 9)], [])).toEqual({});
  });
  it("never moves anything onto a copy the server no longer has", () => {
    expect(duplicateMoves([], [copy("a"), copy("b")])).toEqual({});
    expect(duplicateMoves([live(copy("new"), 20)], [copy("old")])).toEqual({ "upload:old": "upload:new" });
  });
  it("finds the notes of an expired copy, also one whose DOI was never read", () => {
    const old = copy("old", { doi: undefined });
    expect(duplicateMoves([live(copy("new"), 20)], [], table(written(old, "words", "2026-10-01")))).toEqual({ "upload:old": "upload:new" });
  });
});

describe("tidyDuplicateUploads", () => {
  const answer = (...uploads: LiveUpload[]) => vi.stubGlobal("fetch", vi.fn(async () => Response.json({ uploads })));

  it("puts every copy's notes on the one that stays, where they fold into one note", async () => {
    const [a, b] = [copy("a"), copy("b")];
    const other = written(copy("z", { title: "Another paper entirely, on anodes", doi: "10.1/z" }), "elsewhere", "2026-12-03");
    notes.setState({ notes: table(written(a, "on the first copy", "2026-12-01"), written(b, "on the second copy", "2026-12-02"), other) });
    feed.set([a, b]);
    answer(live(a, 3), live(b, 20));
    expect(await tidyDuplicateUploads()).toBe(true);

    const now = notes.getState().notes;
    const own = Object.values(foldReadingNotes(now)!.notes).filter((n) => n.paperId === b.id);
    expect(own).toHaveLength(1);
    expect(own[0].blocks.filter((x) => x.type === "text").map((x) => x.text)).toEqual(["on the first copy", "on the second copy"]);
    expect(own[0].blocks.flatMap((x) => (x.highlight ? [x.highlight.paperId] : []))).toEqual([b.id, b.id]);
    expect(Object.values(own[0].sources).map((s) => s.paperId)).toEqual([b.id]);
    expect(now[other.id]).toBe(other);
    expect(feed.getState().savedPapers.map((p) => p.id)).toEqual([b.id]);
    expect(useUploadMoves.getState().to).toEqual({ [a.id]: b.id });
  });

  it("cleans Saved also when the account's list arrives later, and saves the copy that stays", async () => {
    const [a, b] = [copy("a"), copy("b")];
    answer(live(a, 3), live(b, 20));
    expect(await tidyDuplicateUploads()).toBe(false);
    feed.set([a]);
    expect(feed.getState().savedPapers.map((p) => p.id)).toEqual([b.id]);
  });

  it("changes nothing when the list cannot be read", async () => {
    const note = written(copy("a"), "w", "2026-12-01");
    notes.setState({ notes: table(note) });
    vi.stubGlobal("fetch", vi.fn(async () => new Response(null, { status: 500 })));
    await expect(tidyDuplicateUploads()).rejects.toThrow();
    expect(notes.getState().notes[note.id]).toBe(note);
  });
});
