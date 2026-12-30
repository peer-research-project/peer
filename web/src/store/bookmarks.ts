// The reader's bookmarks, for each paper, kept in this browser (the owner, 2026-12-29: "模仿pdf reader … 记录并保存书签位置").
//
// A bookmark is a place in the paper's words (`lib/reader/text-place.ts`), not a page number: Book view has as many pages as the window's width and the reader's text size
// make, so page 14 today is other words tomorrow. The heading it stands under is kept with it, for the list.
//
// They are the reader's own, like notes, and stay where notes stay: in this browser, through a sign-out. No cap on the papers — a bookmark that went by itself would be a
// place the reader believes is kept. Two tabs with two papers write the same record, so each reads what the other wrote (`followOtherTabs`) before it writes its own.
//
// Rehydrated after mount by <StoreHydrator/>, like the other stores, so the first client render matches the server's.

import { create } from "zustand";
import { persist } from "zustand/middleware";
import type { TextPlace } from "@/lib/reader/text-place";

export const BOOKMARKS_STORAGE_KEY = "peer-bookmarks-v1";

/** What the page reads from the spread on show. */
export interface BookmarkedPlace {
  place: TextPlace;
  /** The heading it stands under; empty where the paper has none there. */
  section: string;
  /** Its order in the paper: the list is in reading order, as a PDF reader's is. */
  order: number;
}

export interface Bookmark extends BookmarkedPlace {
  id: string;
  createdAt: string;
}

interface BookmarksState {
  /** Keyed by the paper's id as the page knows it (`upload:<hash16>` for a standalone upload). */
  byPaper: Record<string, Bookmark[]>;
  add: (paperId: string, place: BookmarkedPlace, at?: string) => void;
  remove: (paperId: string, ids: readonly string[]) => void;
}

const isObject = (value: unknown): value is Record<string, unknown> => typeof value === "object" && value !== null && !Array.isArray(value);

function isBookmark(value: unknown): value is Bookmark {
  if (!isObject(value) || !isObject(value.place)) return false;
  const { id, offset, quote } = value.place;
  return (
    typeof value.id === "string" && typeof value.section === "string" && Number.isFinite(value.order) && typeof value.createdAt === "string" &&
    typeof id === "string" && Number.isInteger(offset) && (offset as number) >= 0 && typeof quote === "string"
  );
}

/** What was stored, without anything that is not a bookmark: a broken entry must not take the list, or the page, with it. */
export function cleanBookmarks(stored: unknown): Record<string, Bookmark[]> {
  const byPaper = isObject(stored) && isObject(stored.byPaper) ? stored.byPaper : {};
  return Object.fromEntries(
    Object.entries(byPaper).flatMap(([paperId, list]) => {
      const kept = Array.isArray(list) ? list.filter(isBookmark) : [];
      return kept.length > 0 ? [[paperId, kept]] : [];
    }),
  );
}

export const useBookmarksStore = create<BookmarksState>()(
  persist(
    (set) => ({
      byPaper: {},
      add: (paperId, { place, section, order }, at = new Date().toISOString()) =>
        set((s) => {
          const list = s.byPaper[paperId] ?? [];
          if (list.some((one) => one.place.id === place.id && one.place.offset === place.offset)) return s;
          const added = { id: crypto.randomUUID(), place, section, order, createdAt: at };
          return { byPaper: { ...s.byPaper, [paperId]: [...list, added].sort((a, b) => a.order - b.order) } };
        }),
      remove: (paperId, ids) =>
        set((s) => {
          const list = s.byPaper[paperId] ?? [];
          const kept = list.filter((one) => !ids.includes(one.id));
          if (kept.length === list.length) return s;
          const byPaper = { ...s.byPaper, [paperId]: kept };
          if (kept.length === 0) delete byPaper[paperId];
          return { byPaper };
        }),
    }),
    {
      name: BOOKMARKS_STORAGE_KEY,
      version: 1,
      skipHydration: true,
      partialize: (s) => ({ byPaper: s.byPaper }),
      merge: (stored, current) => ({ ...current, byPaper: cleanBookmarks(stored) }),
    },
  ),
);

const NONE: readonly Bookmark[] = [];

/** The paper's bookmarks, in reading order (one shared empty list for a paper without any). */
export function useBookmarks(paperId: string | undefined): readonly Bookmark[] {
  return useBookmarksStore((s) => (paperId === undefined ? undefined : s.byPaper[paperId]) ?? NONE);
}

/** Reads the record again whenever another tab has written it; returns the way to stop. */
export function followOtherTabs(): () => void {
  const onStorage = (event: StorageEvent) => {
    // A null key: the whole storage was cleared.
    if (event.key === BOOKMARKS_STORAGE_KEY || event.key === null) void useBookmarksStore.persist.rehydrate();
  };
  window.addEventListener("storage", onStorage);
  return () => window.removeEventListener("storage", onStorage);
}
