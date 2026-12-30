import { beforeEach, describe, expect, it, vi } from "vitest";
import { NextRequest } from "next/server";
import { NOTE_MAX_CHARS, NOTES_FETCH_MAX } from "@/lib/notes/sync-contract";

/** The table, with only the calls the route makes: filters add up, a write answers the rows it touched. */
const db = vi.hoisted(() => ({ user: null as string | null, rows: [] as Record<string, unknown>[], error: null as { code: string; message: string } | null }));
vi.mock("@/lib/supabase/server", () => {
  const from = () => {
    let kind = "select"; let values: Record<string, unknown> = {}; let range: [number, number] | null = null;
    const tests: ((row: Record<string, unknown>) => boolean)[] = [];
    const run = () => {
      if (db.error) return { data: null, error: db.error };
      if (kind === "insert") {
        if (db.rows.some((r) => r.user_id === values.user_id && r.note_id === values.note_id)) return { data: null, error: { code: "23505", message: "duplicate" } };
        db.rows.push({ ...values });
        return { data: [values], error: null };
      }
      const hit = db.rows.filter((r) => tests.every((t) => t(r)));
      if (kind === "update") for (const r of hit) Object.assign(r, values);
      return { data: range ? hit.slice(range[0], range[1] + 1) : hit, error: null };
    };
    const q = {
      select: () => q,
      insert: (v: Record<string, unknown>) => { kind = "insert"; values = v; return q; },
      update: (v: Record<string, unknown>) => { kind = "update"; values = v; return q; },
      eq: (k: string, v: unknown) => { tests.push((r) => r[k] === v); return q; },
      in: (k: string, v: unknown[]) => { tests.push((r) => v.includes(r[k])); return q; },
      order: () => q,
      range: (a: number, b: number) => { range = [a, b]; return q; },
      then: (ok: (v: unknown) => unknown) => Promise.resolve(run()).then(ok),
    };
    return q;
  };
  return { createClient: async () => ({ auth: { getUser: async () => ({ data: { user: db.user ? { id: db.user } : null } }) }, from }) };
});

import { GET, PUT } from "./route";

const note = (id: string, title = "t") => ({ id, title, blocks: [], sources: {}, createdAt: "2026-12-01", updatedAt: "2026-12-01" });
const as = (account: string | null) => ({ "Content-Type": "application/json", ...(account ? { "x-peer-account": account } : {}) });
const get = (query = "", account: string | null = "me") => GET(new NextRequest(`http://localhost/api/notes${query}`, { headers: as(account) }));
const put = (body: unknown, account: string | null = "me") => PUT(new NextRequest("http://localhost/api/notes", { method: "PUT", headers: as(account), body: JSON.stringify(body) }));

beforeEach(() => { db.user = "me"; db.rows = []; db.error = null; vi.spyOn(console, "error").mockImplementation(() => {}); });

describe("/api/notes", () => {
  it("refuses a request with no session, and one meant for another account", async () => {
    expect((await get("", "someone else")).status).toBe(403);
    expect((await put({ id: "a", baseRevision: 0, note: note("a") }, null)).status).toBe(403);
    db.user = null;
    expect((await get()).status).toBe(401);
    expect((await put({ id: "a", baseRevision: 0, note: note("a") })).status).toBe(401);
    expect(db.rows).toEqual([]);
  });

  it("writes a note over the revision it was made from, and answers a stale write with what is there", async () => {
    expect(await (await put({ id: "a", baseRevision: 0, note: note("a", "one") })).json()).toEqual({ revision: 1 });
    expect(await (await put({ id: "a", baseRevision: 1, note: note("a", "two") })).json()).toEqual({ revision: 2 });
    for (const baseRevision of [0, 1, 7]) {
      const stale = await put({ id: "a", baseRevision, note: note("a", "stale") });
      expect(stale.status).toBe(409);
      expect(await stale.json()).toEqual({ current: { id: "a", revision: 2, note: note("a", "two") } });
    }
    expect(await (await put({ id: "gone", baseRevision: 3, note: note("gone") })).json()).toEqual({ current: null });
  });

  it("keeps a deleted note's row without its words", async () => {
    await put({ id: "a", baseRevision: 0, note: note("a") });
    expect((await put({ id: "a", baseRevision: 1, note: null })).status).toBe(200);
    expect(await (await get()).json()).toEqual({ heads: [{ id: "a", revision: 2 }] });
    expect(await (await get("?id=a")).json()).toEqual({ notes: [{ id: "a", revision: 2, note: null }] });
  });

  it("answers only this account's notes, and every one of them past a thousand", async () => {
    db.rows = Array.from({ length: 1500 }, (_, i) => ({ user_id: "me", note_id: `n${i}`, revision: 1, payload: note(`n${i}`) }));
    db.rows.push({ user_id: "someone else", note_id: "theirs", revision: 1, payload: note("theirs") });
    const { heads } = (await (await get()).json()) as { heads: { id: string }[] };
    expect(heads).toHaveLength(1500);
    expect(await (await get("?id=theirs")).json()).toEqual({ notes: [] });
  });

  it("refuses what is not a note, and one too large", async () => {
    for (const body of [null, {}, { id: "a", baseRevision: 0 }, { id: "a", baseRevision: 0, note: note("b") }, { id: "a", baseRevision: -1, note: note("a") }, { id: "a", baseRevision: 0, note: { id: "a" } }, { id: "", baseRevision: 0, note: null }]) {
      expect((await put(body)).status).toBe(400);
    }
    expect((await put({ id: "a", baseRevision: 0, note: note("a", "x".repeat(NOTE_MAX_CHARS)) })).status).toBe(413);
    expect((await get(`?${Array.from({ length: NOTES_FETCH_MAX + 1 }, (_, i) => `id=${i}`).join("&")}`)).status).toBe(400);
    expect(db.rows).toEqual([]);
  });

  it("says so when the site has no table yet, and hides any other database error", async () => {
    for (const code of ["42P01", "PGRST205"]) {
      db.error = { code, message: "no table" };
      expect((await get()).status).toBe(503);
      expect((await put({ id: "a", baseRevision: 0, note: note("a") })).status).toBe(503);
    }
    db.error = { code: "XX000", message: "secret detail" };
    const res = await get();
    expect(res.status).toBe(500);
    expect(await res.text()).not.toContain("secret");
  });
});
