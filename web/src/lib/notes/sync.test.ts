// Two devices, one account. Each device is the real store storage (`createAtomicNotesStorage`) over its own localStorage
// and IndexedDB; the account is the server's rule (a write names the revision it was made over) in a few lines.

import { IDBFactory } from "fake-indexeddb";
import { beforeEach, describe, expect, it } from "vitest";
import { createAtomicNotesStorage } from "@/store/notes-atomic-storage";
import { anchorMap, block, highlightBlock, stickyBlocks, stickyText } from "./blocks";
import { leaveNotes, NotesUnavailable, SessionChanged, syncNotes, type AccountNote, type Agreed, type NotesAccount, type NotesDevice, type Parked } from "./sync";
import { blankNote, readingNote } from "./templates";
import type { Block, Note } from "./types";

const PAPER = { id: "upload:aaaaaaaaaaaaaaaa", title: "Crystal Tectonics in Cathode Films", authors: [], doi: "10.1021/jacs.5c15436" };
let clock = 0;
const now = () => new Date(Date.UTC(2026, 11, 30, 0, 0, clock++)).toISOString();

class Account implements NotesAccount {
  rows = new Map<string, AccountNote>();
  puts = 0;
  /** Runs once, just before the next write lands: another device getting there first. */
  before: (() => Promise<unknown>) | null = null;
  down: Error | null = null;
  heads = async () => { if (this.down) throw this.down; return [...this.rows.values()].map(({ id, revision }) => ({ id, revision })); };
  fetch = async (ids: readonly string[]) => ids.flatMap((id) => (this.rows.has(id) ? [structuredClone(this.rows.get(id)!)] : []));
  put: NotesAccount["put"] = async (id, base, note) => {
    if (this.down) throw this.down;
    const first = this.before; this.before = null; await first?.();
    const row = this.rows.get(id);
    if ((row?.revision ?? 0) !== base) return { kind: "conflict", current: row ? structuredClone(row) : null };
    this.puts++;
    this.rows.set(id, { id, revision: base + 1, note: structuredClone(note) });
    return { kind: "written", revision: base + 1 };
  };
}

class Device implements NotesDevice {
  notes: Record<string, Note> = {};
  typing = false;
  private data = new Map<string, string>();
  private idb = new IDBFactory();
  private journal!: ReturnType<typeof createAtomicNotesStorage>;
  static async open() { const d = new Device(); await d.reload(); return d; }
  /** A page load: memory starts from the storage. */
  async reload() {
    const data = this.data;
    const storage = { get length() { return data.size; }, clear: () => data.clear(), getItem: (k: string) => data.get(k) ?? null, key: (i: number) => [...data.keys()][i] ?? null, removeItem: (k: string) => void data.delete(k), setItem: (k: string, v: string) => void data.set(k, v) } as Storage;
    this.journal = createAtomicNotesStorage({ storage, indexedDB: this.idb, writer: `tab${Math.random()}`, migrate: (x) => x, status: () => {} });
    this.notes = JSON.parse(await this.journal.getItem()).state.notes;
  }
  refresh = () => this.journal.refresh((notes) => { this.notes = notes; });
  read = () => this.notes;
  write = (notes: Record<string, Note>) => { this.journal.setItem("peer-notes", JSON.stringify({ state: { notes }, version: 2 })); this.notes = notes; };
  settled = () => this.journal.settled();
  forget = (ids: readonly string[]) => this.journal.forget(ids);
  busy = () => this.typing;
  agreed = async (user: string) => new Map(Object.entries(await this.journal.readMeta(`a:${user}:`)) as [string, Agreed][]);
  agree = (user: string, id: string, agreed: Agreed) => this.journal.writeMeta({ [`a:${user}:${id}`]: agreed });
  owner = async () => ((await this.journal.readMeta("owner"))[""] as string) ?? null;
  setOwner = (user: string | null) => this.journal.writeMeta({ owner: user ?? undefined });
  parked = async (user: string) => ((await this.journal.readMeta(`p:${user}`))[""] as Parked[]) ?? [];
  park = (user: string, notes: readonly Parked[]) => this.journal.writeMeta({ [`p:${user}`]: notes });
  forgetAgreed = async (user: string) => this.journal.writeMeta(Object.fromEntries(Object.keys(await this.journal.readMeta(`a:${user}:`)).map((id) => [`a:${user}:${id}`, undefined])));

  // What a reader does.
  edit(id: string, blocks: (now: Block[]) => Block[]) { this.write({ ...this.notes, [id]: { ...this.notes[id], blocks: blocks(this.notes[id].blocks), updatedAt: now() } }); }
  drop(id: string) { const { [id]: _gone, ...rest } = this.notes; this.write(rest); }
  own(): Note { return Object.values(this.notes).find((n) => n.paperId === PAPER.id) ?? (() => { const n = readingNote(PAPER, now()); this.write({ ...this.notes, [n.id]: n }); return n; })(); }
  highlight(quote: string, start = 0) {
    const id = this.own().id;
    const made = highlightBlock({ paperId: PAPER.id, paragraphId: "paper-section-1-p0", quote, start, end: start + quote.length, colour: "yellow" });
    this.edit(id, (b) => [...b, made]);
    return made.id;
  }
  sticky(text: string) {
    const own = this.own();
    const n = own.blocks.filter((b) => b.anchor).length + 1;
    const { header } = stickyBlocks({ paperId: PAPER.id, paragraphId: "paper-section-1-p1", quote: text, n });
    this.edit(own.id, (b) => [...b, header, block("text", text)]);
    return header.id;
  }
  quotes() { return Object.values(this.notes).flatMap((n) => n.blocks.filter((b) => b.type === "highlight").map((b) => b.highlight!.quote)).sort(); }
}

const ME = "me";
let account: Account; let laptop: Device; let desktop: Device;
const sync = (d: Device, user = ME) => syncNotes(user, d, account);
beforeEach(async () => { account = new Account(); laptop = await Device.open(); desktop = await Device.open(); });

describe("a paper's highlights and notes on another device", () => {
  it("brings the laptop's highlight and sticky to a desktop that never saw them", async () => {
    laptop.highlight("resists cracking"); const sticky = laptop.sticky("ask about the current density");
    expect(await sync(laptop)).toEqual({ complete: true, waiting: false });
    expect(await sync(desktop)).toEqual({ complete: true, waiting: false });
    const note = desktop.own();
    expect(note).toEqual(laptop.own());
    expect(Object.keys(anchorMap(note, PAPER.id))).toEqual(["paper-section-1-p0", "paper-section-1-p1"]);
    expect(stickyText(note.blocks, sticky)).toBe("ask about the current density");
    await desktop.reload();
    expect(desktop.quotes()).toEqual(["resists cracking"]);
  });

  it("uploads what was written before there was a sync, at the first run", async () => {
    laptop.highlight("written long ago"); await laptop.settled(); await laptop.reload();
    await sync(laptop); await sync(desktop);
    expect(desktop.quotes()).toEqual(["written long ago"]);
  });

  it("shows both devices' marks when each made its own note for the same paper", async () => {
    laptop.highlight("from the laptop"); laptop.sticky("laptop note");
    desktop.highlight("from the desktop", 40); const mine = desktop.sticky("desktop note");
    await sync(laptop); await sync(desktop); await sync(laptop);
    for (const d of [laptop, desktop]) {
      const own = Object.values(d.notes).filter((n) => n.paperId === PAPER.id);
      expect(own).toHaveLength(1);
      expect(d.quotes()).toEqual(["from the desktop", "from the laptop"]);
      expect(own[0].blocks.filter((b) => b.type === "h1")).toHaveLength(1);
      const stickies = own[0].blocks.filter((b) => b.anchor);
      expect(stickies.map((b) => [b.text, b.anchor!.n])).toEqual([["Note 1", 1], ["Note 2", 2]]);
      expect(stickyText(own[0].blocks, mine)).toBe("desktop note");
    }
  });

  it("keeps one of two identical highlights", async () => {
    laptop.highlight("same words"); desktop.highlight("same words");
    await sync(laptop); await sync(desktop); await sync(laptop);
    expect(laptop.quotes()).toEqual(["same words"]);
    expect(desktop.quotes()).toEqual(["same words"]);
  });
});

describe("both devices change one note", () => {
  beforeEach(async () => { laptop.highlight("first"); await sync(laptop); await sync(desktop); });

  it("keeps both additions, also when the other device writes in the middle of the push", async () => {
    laptop.highlight("L", 10); desktop.highlight("D", 20);
    account.before = () => sync(desktop);
    expect((await sync(laptop)).complete).toBe(true);
    await sync(desktop);
    expect(laptop.quotes()).toEqual(["D", "L", "first"]);
    expect(desktop.quotes()).toEqual(["D", "L", "first"]);
  });

  it("carries a removed highlight over, and does not bring it back", async () => {
    laptop.highlight("L", 10); await sync(laptop);
    desktop.edit(desktop.own().id, (b) => b.filter((x) => x.highlight?.quote !== "first"));
    await sync(desktop); await sync(laptop); await sync(desktop);
    expect(laptop.quotes()).toEqual(["L"]);
    expect(desktop.quotes()).toEqual(["L"]);
  });

  it("deletes a deleted note everywhere, unless the other device wrote in it since", async () => {
    const id = laptop.own().id;
    laptop.drop(id); await sync(laptop); await sync(desktop);
    expect(desktop.notes[id]).toBeUndefined();
    expect(account.rows.get(id)).toMatchObject({ note: null });

    const other = { ...blankNote(now()), title: "Draft" };
    laptop.write({ ...laptop.notes, [other.id]: other }); await sync(laptop); await sync(desktop);
    laptop.drop(other.id); desktop.edit(other.id, () => [block("text", "still needed")]);
    await sync(laptop); await sync(desktop); await sync(laptop);
    expect(laptop.notes[other.id].blocks[0].text).toBe("still needed");
  });

  it("does not take a note that is merely missing here for a deleted one", async () => {
    const id = laptop.own().id;
    await laptop.forget([id]); await laptop.reload();
    await sync(laptop);
    expect(account.rows.get(id)?.note).not.toBeNull();
  });

  it("sends nothing when only the place of a passage was worked out again", async () => {
    const puts = account.puts;
    desktop.write({ ...desktop.notes, [desktop.own().id]: { ...desktop.own(), blocks: desktop.own().blocks.map((b) => (b.highlight ? { ...b, highlight: { ...b.highlight, paragraphId: "paper-section-2-p3", start: 5, end: 10 } } : b)) } });
    await sync(desktop); await sync(laptop); await sync(desktop);
    expect(account.puts).toBe(puts);
  });

  it("is quiet once both agree", async () => {
    const puts = account.puts;
    await sync(laptop); await sync(desktop); await sync(laptop);
    expect(account.puts).toBe(puts);
  });
});

describe("when something is in the way", () => {
  it("leaves the notes alone while the site has no table, and offline", async () => {
    laptop.highlight("kept");
    for (const error of [new NotesUnavailable(), new TypeError("Failed to fetch")]) {
      account.down = error;
      await expect(sync(laptop)).rejects.toBe(error);
      await leaveNotes(laptop);
      expect(laptop.quotes()).toEqual(["kept"]);
    }
    account.down = null;
    await sync(laptop); await sync(desktop);
    expect(desktop.quotes()).toEqual(["kept"]);
  });

  it("does not fold two notes together under the reader's hands", async () => {
    laptop.highlight("L"); await sync(laptop);
    desktop.highlight("D", 9); desktop.typing = true;
    expect(await sync(desktop)).toEqual({ complete: false, waiting: true });
    expect(Object.values(desktop.notes)).toHaveLength(2);
    desktop.typing = false;
    expect(await sync(desktop)).toEqual({ complete: true, waiting: false });
    expect(Object.values(desktop.notes)).toHaveLength(1);
    expect(desktop.quotes()).toEqual(["D", "L"]);
  });

  it("stops when the session becomes another one's", async () => {
    laptop.highlight("mine");
    let signedIn = true;
    const pass = syncNotes(ME, laptop, { ...account, heads: async () => { signedIn = false; return []; }, fetch: account.fetch, put: account.put }, () => signedIn);
    await expect(pass).rejects.toBeInstanceOf(SessionChanged);
    expect(account.rows.size).toBe(0);
  });
});

describe("signing out", () => {
  it("takes the account's notes out of the browser and brings them back at the next sign-in", async () => {
    laptop.highlight("private"); await sync(laptop);
    await leaveNotes(laptop);
    expect(laptop.notes).toEqual({});
    await laptop.reload();
    expect(laptop.notes).toEqual({});
    expect([...account.rows.values()].every((r) => r.note)).toBe(true);
    await sync(laptop);
    expect(laptop.quotes()).toEqual(["private"]);
  });

  it("keeps what never reached the account for that account, and never gives it to the next one", async () => {
    laptop.highlight("sent"); await sync(laptop);
    laptop.highlight("not sent", 30);
    await leaveNotes(laptop);
    expect(laptop.notes).toEqual({});
    const theirs = new Account(); const mine = account;
    account = theirs; await sync(laptop, "someone else");
    expect(theirs.rows.size).toBe(0);
    account = mine; await sync(laptop); await sync(desktop);
    expect(desktop.quotes()).toEqual(["not sent", "sent"]);
  });

  it("puts one account's notes away when another signs in with no sign-out between", async () => {
    laptop.highlight("first person"); await sync(laptop);
    const mine = account; account = new Account();
    await sync(laptop, "second person");
    expect(laptop.notes).toEqual({});
    expect(account.rows.size).toBe(0);
    account = mine; await sync(laptop);
    expect(laptop.quotes()).toEqual(["first person"]);
  });
});
