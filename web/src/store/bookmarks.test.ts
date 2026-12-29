import { readFileSync } from "node:fs";
import { resolve } from "node:path";
import { beforeEach, describe, expect, it, vi } from "vitest";

// The store is made with the browser's storage in place, or it has none to keep in.
const kept = vi.hoisted(() => {
  const items = new Map<string, string>();
  const listeners = new Map<string, (event: { key: string | null }) => void>();
  vi.stubGlobal("window", {
    localStorage: { getItem: (key: string) => items.get(key) ?? null, setItem: (key: string, value: string) => void items.set(key, value), removeItem: (key: string) => void items.delete(key) },
    addEventListener: (type: string, run: never) => listeners.set(type, run),
    removeEventListener: (type: string) => listeners.delete(type),
  });
  return { items, listeners };
});

import { BOOKMARKS_STORAGE_KEY, cleanBookmarks, followOtherTabs, useBookmarksStore, type BookmarkedPlace } from "./bookmarks";

// The reader's bookmarks (the owner, 2026-12-29). Every paper and every word below is invented.

const at = (order: number, over: Partial<BookmarkedPlace["place"]> = {}): BookmarkedPlace => ({ place: { id: `paper-section-0-p${Math.floor(order)}`, offset: 12, quote: `Words of block ${order}`, ...over }, section: "1 Methods", order });
const store = () => useBookmarksStore.getState();
const orders = (paperId: string) => (store().byPaper[paperId] ?? []).map((one) => one.order);

beforeEach(() => useBookmarksStore.setState({ byPaper: {} }));

describe("the bookmarks of a paper", () => {
  it("are kept for each paper, in reading order and not in the order they were set", () => {
    for (const order of [7, 2.5, 2.1]) store().add("p1", at(order, { offset: order * 10 }));
    store().add("p2", at(4));
    expect(orders("p1")).toEqual([2.1, 2.5, 7]);
    expect(orders("p2")).toEqual([4]);
    expect(new Set(store().byPaper.p1.map((one) => one.id)).size).toBe(3);
  });

  it("holds one bookmark for one place, and two for two places of one paragraph", () => {
    store().add("p1", at(3));
    const before = store().byPaper;
    store().add("p1", at(3));
    expect(store().byPaper).toBe(before);
    store().add("p1", at(3, { offset: 400 }));
    expect(orders("p1")).toEqual([3, 3]);
  });

  it("are taken away one by one; the paper goes with its last, and an unknown id changes nothing", () => {
    store().add("p1", at(1));
    store().add("p1", at(2));
    const [first, second] = store().byPaper.p1;
    const before = store().byPaper;
    store().remove("p1", ["other"]);
    store().remove("p2", [first.id]);
    expect(store().byPaper).toBe(before);
    store().remove("p1", [first.id]);
    expect(orders("p1")).toEqual([2]);
    store().remove("p1", [second.id]);
    expect(store().byPaper).toEqual({});
  });
});

describe("what is stored", () => {
  it("reads back only what is a bookmark, whatever else stands in the record", () => {
    const good = { ...at(1), id: "a", createdAt: "2026-12-29T00:00:00.000Z" };
    const broken = [null, 7, {}, { ...good, place: null }, { ...good, place: { ...good.place, offset: -1 } }, { ...good, place: { ...good.place, quote: 3 } }, { ...good, order: "1" }, { ...good, id: undefined }];
    expect(cleanBookmarks({ byPaper: { p1: [good, ...broken], p2: broken, p3: "x" } })).toEqual({ p1: [good] });
    for (const stored of [undefined, null, 5, [], { byPaper: null }, { byPaper: [] }]) expect(cleanBookmarks(stored)).toEqual({});
  });

  it("comes back after the page is loaded again", async () => {
    store().add("p1", at(5));
    const written = kept.items.get(BOOKMARKS_STORAGE_KEY)!;
    useBookmarksStore.setState({ byPaper: {} });
    kept.items.set(BOOKMARKS_STORAGE_KEY, written);
    await useBookmarksStore.persist.rehydrate();
    expect(orders("p1")).toEqual([5]);
  });

  it("is loaded with the other stores, after the first render", () => {
    expect(useBookmarksStore.persist.getOptions()).toMatchObject({ name: BOOKMARKS_STORAGE_KEY, version: 1, skipHydration: true });
    const hydrator = readFileSync(resolve(process.cwd(), "src/components/store-hydrator.tsx"), "utf8");
    expect(hydrator).toContain("useBookmarksStore.persist.rehydrate();\n    return followOtherTabs();".replace("\n", hydrator.includes("\r\n") ? "\r\n" : "\n"));
  });

  it("is read again when another tab writes it, so this tab's next write does not take that one's bookmark away", () => {
    const rehydrate = vi.spyOn(useBookmarksStore.persist, "rehydrate").mockImplementation(() => {});
    const stop = followOtherTabs();
    kept.listeners.get("storage")!({ key: "peer-notes" });
    expect(rehydrate).not.toHaveBeenCalled();
    kept.listeners.get("storage")!({ key: BOOKMARKS_STORAGE_KEY });
    kept.listeners.get("storage")!({ key: null });
    expect(rehydrate).toHaveBeenCalledTimes(2);
    stop();
    expect(kept.listeners.size).toBe(0);
    rehydrate.mockRestore();
  });
});
