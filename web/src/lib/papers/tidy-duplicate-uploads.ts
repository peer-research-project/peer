// The same paper uploaded more than once, before the upload route knew better: one copy from here on.
//
// The copy that stays is the one the server keeps longest. Every other copy's
// notes and highlights become notes on it (`withPaperId`; the notes sync then
// folds them into one), and Saved lists it once. No PDF is deleted: the other
// files leave by their own expiry date, or when the reader deletes them.

import { create } from "zustand";
import type { Paper } from "@/types";
import { withPaperId } from "@/lib/notes/merge";
import { useFeedStore } from "@/store/feed";
import { useNotesStore } from "@/store/notes";
import type { Note } from "@/lib/notes/types";
import { sameArticle, sameDocument, type DocumentFacts } from "./same-document";

export interface LiveUpload { paper: Paper; expiresAt: string }

/** Where a copy that was put together with another now lives: its page sends the reader on (`papers/[id]/page.tsx`). */
export const useUploadMoves = create<{ to: Record<string, string> }>(() => ({ to: {} }));

const isUpload = (paper: Pick<Paper, "id">) => paper.id.startsWith("upload:");

/** The uploads that notes were written on, as the notes remember them: a PDF that expired leaves its notes behind. */
function noted(notes: Record<string, Note>): (DocumentFacts & { id: string })[] {
  return Object.values(notes).flatMap((note) => {
    const source = note.paperId?.startsWith("upload:") ? Object.values(note.sources).find((s) => s.paperId === note.paperId) : undefined;
    return source ? [{ id: source.paperId, title: source.title, doi: source.doi }] : [];
  });
}

/** Each copy's id → the id of the copy that stays. Only a copy the server still has, and can read, can stay. */
export function duplicateMoves(live: readonly LiveUpload[], saved: readonly Paper[], notes: Record<string, Note> = {}): Record<string, string> {
  const alive = [...live].sort((a, b) => b.expiresAt.localeCompare(a.expiresAt) || a.paper.id.localeCompare(b.paper.id)).map((u) => u.paper);
  const moves: Record<string, string> = {};
  const stays: Paper[] = [];
  for (const paper of [...alive, ...saved.filter((p) => isUpload(p) && !alive.some((a) => a.id === p.id))]) {
    const kept = stays.find((s) => sameDocument(s, paper) === "same");
    if (kept) moves[paper.id] = kept.id;
    else if (alive.includes(paper) && paper.textStatus !== "empty") stays.push(paper);
  }
  for (const gone of noted(notes)) {
    if (moves[gone.id] || alive.some((a) => a.id === gone.id)) continue;
    const kept = stays.find((s) => sameArticle(s, gone));
    if (kept) moves[gone.id] = kept.id;
  }
  return moves;
}

/** Saved lists the copy that stays, once. Asked again whenever Saved changes: the account's list can arrive after the moves are known. */
function tidySaved(moves: Record<string, string>, live: readonly LiveUpload[]): void {
  const saved = () => useFeedStore.getState().savedPapers;
  for (const [from, to] of Object.entries(moves)) {
    if (!saved().some((p) => p.id === from)) continue;
    if (!saved().some((p) => p.id === to)) useFeedStore.getState().savePaper(live.find((u) => u.paper.id === to)!.paper);
    useFeedStore.getState().unsavePaper(from);
  }
}
let stopWatching: (() => void) | null = null;

/** True when it changed a note. */
export async function tidyDuplicateUploads(): Promise<boolean> {
  const res = await fetch("/api/papers/upload", { cache: "no-store" });
  if (!res.ok) throw new Error(`GET /api/papers/upload → HTTP ${res.status}`);
  const live = ((await res.json()) as { uploads?: LiveUpload[] }).uploads ?? [];
  const notes = useNotesStore.getState().notes;
  const moves = duplicateMoves(live, useFeedStore.getState().savedPapers, notes);
  stopWatching?.();
  stopWatching = null;
  if (Object.keys(moves).length === 0) return false;

  const moved = Object.fromEntries(Object.entries(notes).map(([id, note]) => [id, withPaperId(note, moves)]));
  const changed = Object.keys(notes).some((id) => moved[id] !== notes[id]);
  if (changed) useNotesStore.setState({ notes: moved });

  tidySaved(moves, live);
  stopWatching = useFeedStore.subscribe((now, before) => { if (now.savedPapers !== before.savedPapers) tidySaved(moves, live); });
  useUploadMoves.setState({ to: moves });
  return changed;
}
