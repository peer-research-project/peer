// Many short lives of one account on three devices, written at random: every one must end with the same notes everywhere,
// each word the reader wrote and did not delete there once, and each sticky holding its own words. Seeded, so a failure repeats.

import { describe, expect, it } from "vitest";
import { block, highlightBlock, stickyBlocks, stickySpan } from "./blocks";
import { noteContent } from "./merge";
import { syncNotes, type AccountNote, type Agreed, type NotesAccount, type NotesDevice, type Parked } from "./sync";
import { readingNote } from "./templates";
import type { Block, Note } from "./types";

const PAPER = { id: "upload:aaaaaaaaaaaaaaaa", title: "Crystal Tectonics in Cathode Films", authors: [] };

function random(seed: number) {
  return () => { seed = (seed + 0x6d2b79f5) | 0; let t = Math.imul(seed ^ (seed >>> 15), 1 | seed); t = (t + Math.imul(t ^ (t >>> 7), 61 | t)) ^ t; return ((t ^ (t >>> 14)) >>> 0) / 4294967296; };
}

/** A device in memory: `stored` is what its storage holds, a null for a deleted note. */
function device(): NotesDevice & { stored: Map<string, Note | null> } {
  const stored = new Map<string, Note | null>(); const agreed = new Map<string, Agreed>(); let owner: string | null = null; let parked: Parked[] = [];
  const read = () => Object.fromEntries([...stored].flatMap(([id, n]) => (n ? [[id, n]] : [])));
  return {
    stored, read,
    refresh: async () => [...stored].flatMap(([id, n]) => (n ? [] : [id])),
    write: (notes) => { for (const id of stored.keys()) if (!notes[id]) stored.set(id, null); for (const [id, n] of Object.entries(notes)) stored.set(id, structuredClone(n)); },
    settled: async () => {}, forget: async (ids) => { for (const id of ids) stored.delete(id); }, busy: () => false,
    agreed: async () => new Map(agreed), agree: async (_, id, a) => void agreed.set(id, structuredClone(a)),
    owner: async () => owner, setOwner: async (u) => { owner = u; }, parked: async () => parked, park: async (_, p) => { parked = [...p]; }, forgetAgreed: async () => agreed.clear(),
  };
}

/**
 * `together`: the devices have met before anything is removed. Two devices that each made a note for one paper and never
 * synced may, the first time, bring back a highlight one of them removes in that very moment; nothing is ever lost by it.
 */
function life(seed: number, together: boolean) {
  const next = random(seed); const pick = <T,>(all: readonly T[]) => all[Math.floor(next() * all.length)];
  let clock = 0; let made = 0;
  const now = () => new Date(Date.UTC(2026, 0, 1, 0, 0, clock++)).toISOString();
  const rows = new Map<string, AccountNote>();
  let between: (() => void) | null = null;
  const account: NotesAccount = {
    heads: async () => [...rows.values()].map(({ id, revision }) => ({ id, revision })),
    fetch: async (ids) => ids.flatMap((id) => (rows.has(id) ? [structuredClone(rows.get(id)!)] : [])),
    put: async (id, base, note) => {
      const write = between; between = null; write?.();
      const row = rows.get(id);
      if ((row?.revision ?? 0) !== base) return { kind: "conflict", current: row ? structuredClone(row) : null };
      rows.set(id, { id, revision: base + 1, note: structuredClone(note) });
      return { kind: "written", revision: base + 1 };
    },
  };
  const devices = [device(), device(), device()];
  const words = new Map<string, "free" | "highlight" | string>(); // each word → where it belongs: a sticky's first word, or neither
  const deleted = new Set<string>();

  function act(d: (typeof devices)[number]) {
    const own = Object.values(d.read()).find((n) => n.paperId === PAPER.id) ?? readingNote(PAPER, now());
    const word = `w${made++}`;
    const stickies = own.blocks.filter((b) => b.anchor);
    const to = (blocks: Block[]) => d.write({ ...d.read(), [own.id]: { ...own, blocks, updatedAt: now() } });
    const what = pick(["highlight", "sticky", "sticky line", "sticky line", "paragraph", "remove highlight"]);
    if (what === "highlight") {
      words.set(word, "highlight");
      to([...own.blocks, highlightBlock({ paperId: PAPER.id, paragraphId: "p", quote: word, start: made * 10, end: made * 10 + 3, colour: "yellow" })]);
    } else if (what === "sticky" || (what === "sticky line" && stickies.length === 0)) {
      words.set(word, word);
      const { header } = stickyBlocks({ paperId: PAPER.id, paragraphId: "p", quote: "q", n: stickies.length + 1 });
      to([...own.blocks, header, block("text", word)]);
    } else if (what === "sticky line") {
      const { start, end } = stickySpan(own.blocks, pick(stickies).id)!;
      words.set(word, own.blocks[start + 1].text);
      to([...own.blocks.slice(0, end), block("text", word), ...own.blocks.slice(end)]);
    } else if (what === "paragraph") {
      words.set(word, "free");
      to([own.blocks[0], block("text", word), ...own.blocks.slice(1)]);
    } else {
      const gone = pick(own.blocks.filter((b) => b.highlight));
      const at = own.blocks.findIndex((b) => b.id === gone?.id);
      // On one device alone too, words right under a removed highlight can join the sticky above it: not the sync's doing.
      if (!gone || own.blocks[at + 1]?.type === "text") return;
      deleted.add(gone.highlight!.quote);
      to(own.blocks.filter((b) => b.id !== gone.id));
    }
  }

  return { async run() {
    if (together) { while (devices[0].stored.size === 0) act(devices[0]); for (const d of devices) await syncNotes("me", d, account); }
    for (let i = 0; i < 14; i++) {
      const d = pick(devices);
      if (next() < 0.6) act(d);
      else { if (next() < 0.4) between = () => act(d); await syncNotes("me", d, account); between = null; }
    }
    for (let i = 0; i < 3; i++) for (const d of devices) await syncNotes("me", d, account);

    const all = devices.map((d) => Object.values(d.read()));
    for (const notes of all) expect(notes).toHaveLength(all[0].length);
    if (all[0].length === 0) return;
    for (const notes of all) { expect(notes).toHaveLength(1); expect(noteContent(notes[0])).toBe(noteContent(all[0][0])); }
    const { blocks } = all[0][0];
    const seen = blocks.flatMap((b) => (b.highlight ? [b.highlight.quote] : b.type === "text" ? [b.text] : [])).sort();
    expect(new Set(seen).size).toBe(seen.length);
    expect(seen.filter((w) => !deleted.has(w))).toEqual([...words.keys()].filter((w) => !deleted.has(w)).sort());
    if (together) expect(seen.filter((w) => deleted.has(w))).toEqual([]);
    const inSticky = new Map(blocks.filter((b) => b.anchor).flatMap((h) => { const { start, end } = stickySpan(blocks, h.id)!; const own = blocks.slice(start + 1, end).map((b) => b.text); return own.map((w) => [w, own[0]] as const); }));
    for (const [word, where] of words) if (!deleted.has(word)) expect([word, inSticky.get(word) ?? null]).toEqual([word, where === "free" || where === "highlight" ? null : where]);
    const numbers = blocks.filter((b) => b.anchor).map((b) => b.anchor!.n);
    expect(new Set(numbers).size).toBe(numbers.length);
  } };
}

describe("any order of writing and syncing", () => {
  it.each([true, false])("ends the same everywhere with nothing lost (devices that met before: %s)", async (together) => {
    for (let seed = 0; seed < 1000; seed++) {
      try { await life(seed, together).run(); } catch (error) { throw new Error(`seed ${seed}: ${(error as Error).message}`); }
    }
  });
});
