// The browser's side with the real notes store over the real storage: what a pass reads and writes is what the page shows,
// and the sync's own writes are told apart from the reader's (else each pass would ask for the next one, for ever).

import { IDBFactory } from "fake-indexeddb";
import { afterEach, beforeEach, expect, it, vi } from "vitest";
import type { AccountNote, NotesAccount } from "./sync";

function browser() {
  const target = new EventTarget(); const data = new Map<string, string>();
  const localStorage = { get length() { return data.size; }, key: (i: number) => [...data.keys()][i] ?? null, getItem: (k: string) => data.get(k) ?? null, setItem: (k: string, v: string) => void data.set(k, v), removeItem: (k: string) => void data.delete(k), clear: () => data.clear() };
  vi.stubGlobal("window", { localStorage, indexedDB: new IDBFactory(), addEventListener: target.addEventListener.bind(target), removeEventListener: target.removeEventListener.bind(target), dispatchEvent: target.dispatchEvent.bind(target) });
  vi.stubGlobal("localStorage", localStorage);
}
/** A page load: every module anew, over the browser's storage. */
async function page() {
  vi.resetModules();
  const { useNotesStore } = await import("@/store/notes");
  const { browserNotes, syncIsWriting } = await import("./sync-device");
  const { syncNotes, leaveNotes } = await import("./sync");
  await useNotesStore.persist.rehydrate();
  return { store: useNotesStore, device: browserNotes(), syncIsWriting, syncNotes, leaveNotes };
}
function account(): NotesAccount & { rows: Map<string, AccountNote> } {
  const rows = new Map<string, AccountNote>();
  return {
    rows,
    heads: async () => [...rows.values()].map(({ id, revision }) => ({ id, revision })),
    fetch: async (ids) => ids.flatMap((id) => (rows.has(id) ? [structuredClone(rows.get(id)!)] : [])),
    put: async (id, base, note) => {
      const row = rows.get(id);
      if ((row?.revision ?? 0) !== base) return { kind: "conflict", current: row ? structuredClone(row) : null };
      rows.set(id, { id, revision: base + 1, note: structuredClone(note) });
      return { kind: "written", revision: base + 1 };
    },
  };
}
const PAPER = { id: "upload:aaaaaaaaaaaaaaaa", title: "Crystal Tectonics in Cathode Films", authors: [] };
/** What the reader's highlighter does (`components/notes/highlight.tsx`). */
function highlight(store: Awaited<ReturnType<typeof page>>["store"], quote: string, start: number) {
  const id = store.getState().ensureReadingNote(PAPER);
  store.getState().addHighlight(id, { paperId: PAPER.id, paragraphId: "paper-section-1-p0", passage: quote, hint: start, colour: "yellow", paragraphText: " ".repeat(start) + quote });
}
const quotes = (notes: Record<string, import("./types").Note>) => Object.values(notes).flatMap((n) => n.blocks.flatMap((b) => (b.highlight ? [b.highlight.quote] : []))).sort();

beforeEach(browser);
afterEach(() => { vi.unstubAllGlobals(); vi.resetModules(); });

it("carries a highlight made in one browser into the store of another, and settles", async () => {
  const server = account();
  const laptop = await page();
  highlight(laptop.store, "resists cracking", 0);
  expect(await laptop.syncNotes("me", laptop.device, server)).toEqual({ complete: true, waiting: false });
  expect(server.rows.size).toBe(1);

  browser();
  const desktop = await page();
  let reader = 0; let sync = 0;
  desktop.store.subscribe((now, before) => { if (now.notes !== before.notes) { if (desktop.syncIsWriting()) sync++; else reader++; } });
  await desktop.syncNotes("me", desktop.device, server);
  expect(quotes(desktop.store.getState().notes)).toEqual(["resists cracking"]);
  expect([reader, sync > 0]).toEqual([0, true]);

  // Nothing new anywhere: the page is not redrawn, and nothing asks for another pass.
  const shown = desktop.store.getState().notes; sync = 0;
  await desktop.syncNotes("me", desktop.device, server);
  expect(desktop.store.getState().notes).toBe(shown);
  expect([reader, sync]).toEqual([0, 0]);

  highlight(desktop.store, "another", 40);
  expect(reader).toBeGreaterThan(0);
  await desktop.syncNotes("me", desktop.device, server);
  const again = await page();
  expect(quotes(again.store.getState().notes)).toEqual(["another", "resists cracking"]);
});

it("takes the account's notes out of the browser at sign-out, with the old whole-store copy of them", async () => {
  const old = { state: { notes: { n: { id: "n", title: "Old draft", blocks: [{ id: "b", type: "text", text: "words" }], sources: {}, createdAt: "2026-01-01", updatedAt: "2026-01-01" } } }, version: 2 };
  localStorage.setItem("peer-notes", JSON.stringify(old));
  const server = account();
  const p = await page();
  expect(Object.keys(p.store.getState().notes)).toEqual(["n"]);
  await p.syncNotes("me", p.device, server);
  expect(await p.leaveNotes(p.device)).toBe(true);
  expect(p.store.getState().notes).toEqual({});
  expect(Array.from({ length: localStorage.length }, (_, i) => localStorage.getItem(localStorage.key(i)!)).join()).not.toContain("words");
  const next = await page();
  expect(next.store.getState().notes).toEqual({});
  await next.syncNotes("me", next.device, server);
  expect(next.store.getState().notes.n.blocks[0].text).toBe("words");
});
