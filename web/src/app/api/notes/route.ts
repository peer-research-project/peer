// GET /api/notes            — every note's id and revision, no words
// GET /api/notes?id=a&id=b  — those notes, whole (at most NOTES_FETCH_MAX)
// PUT /api/notes            — { id, baseRevision, note } writes one note; `note: null` deletes it
//
// A reader's notes and highlights, against their account, so every device they
// sign in on has them (table: supabase/migrations/20261230000000_reader_notes.sql).
//
// A PUT says which revision it was written over. When the account holds another
// one, nothing is written: the answer is 409 with the note as it stands, and the
// client merges and tries again (`lib/notes/sync.ts`).
//
// RLS ensures ownership and `user_id` is the session's, never the body's. The
// client also names the account it means (`x-peer-account`): two people taking
// turns at one browser must never have the first one's notes written into the
// second one's account by a request that was already on its way.

import { NextResponse, type NextRequest } from "next/server";
import { createClient } from "@/lib/supabase/server";
import { NOTE_MAX_CHARS, NOTES_ACCOUNT_HEADER, NOTES_FETCH_MAX } from "@/lib/notes/sync-contract";

export const dynamic = "force-dynamic";

const HEADERS = { "Cache-Control": "private, no-store" };
/** PostgREST answers at most this many rows at once. */
const PAGE = 1000;

interface NoteRow {
  note_id: string;
  revision: number;
  payload: unknown;
}

const json = (body: unknown, status = 200) => NextResponse.json(body, { status, headers: HEADERS });
const wire = (row: NoteRow) => ({ id: row.note_id, revision: Number(row.revision), note: row.payload ?? null });

/** The table is not there yet: the site runs ahead of its database. Notes stay on the device, as before. */
function storeMissing(error: { code?: string } | null): boolean {
  return error?.code === "42P01" || error?.code === "PGRST205";
}

function failed(where: string, error: { code?: string; message?: string }): NextResponse {
  if (storeMissing(error)) return json({ error: "notes-store-missing" }, 503);
  console.error(`[notes] ${where} failed:`, error.code, error.message);
  return json({ error: "Could not reach your notes." }, 500);
}

type Session = { refuse: NextResponse } | { supabase: Awaited<ReturnType<typeof createClient>>; userId: string };

async function session(request: NextRequest): Promise<Session> {
  const supabase = await createClient();
  const { data: { user } } = await supabase.auth.getUser();
  if (!user) return { refuse: json({ error: "unauthenticated" }, 401) };
  if (request.headers.get(NOTES_ACCOUNT_HEADER) !== user.id) {
    return { refuse: json({ error: "account-changed" }, 403) };
  }
  return { supabase, userId: user.id };
}

export async function GET(request: NextRequest) {
  const at = await session(request);
  if ("refuse" in at) return at.refuse;
  const ids = request.nextUrl.searchParams.getAll("id");
  if (ids.length > NOTES_FETCH_MAX) return json({ error: "too many ids" }, 400);

  if (ids.length > 0) {
    const { data, error } = await at.supabase
      .from("reader_notes")
      .select("note_id, revision, payload")
      .eq("user_id", at.userId)
      .in("note_id", ids);
    if (error) return failed("read", error);
    return json({ notes: ((data ?? []) as NoteRow[]).map(wire) });
  }

  const heads: { id: string; revision: number }[] = [];
  for (let from = 0; ; from += PAGE) {
    const { data, error } = await at.supabase
      .from("reader_notes")
      .select("note_id, revision")
      .eq("user_id", at.userId)
      .order("note_id")
      .range(from, from + PAGE - 1);
    if (error) return failed("list", error);
    const rows = (data ?? []) as Pick<NoteRow, "note_id" | "revision">[];
    for (const row of rows) heads.push({ id: row.note_id, revision: Number(row.revision) });
    if (rows.length < PAGE) return json({ heads });
  }
}

function isNoteFor(id: string, note: unknown): note is Record<string, unknown> {
  if (!note || typeof note !== "object" || Array.isArray(note)) return false;
  const n = note as Record<string, unknown>;
  return n.id === id && typeof n.title === "string" && Array.isArray(n.blocks) &&
    !!n.sources && typeof n.sources === "object" && typeof n.createdAt === "string" && typeof n.updatedAt === "string";
}

export async function PUT(request: NextRequest) {
  const at = await session(request);
  if ("refuse" in at) return at.refuse;

  const body = (await request.json().catch(() => null)) as { id?: unknown; baseRevision?: unknown; note?: unknown } | null;
  const id = body?.id;
  const base = body?.baseRevision;
  const note = body?.note;
  if (typeof id !== "string" || !id || id.length > 1000 || !Number.isSafeInteger(base) || (base as number) < 0 ||
    (note !== null && !isNoteFor(id, note))) {
    return json({ error: "invalid body" }, 400);
  }
  if (note !== null && JSON.stringify(note).length > NOTE_MAX_CHARS) return json({ error: "note too large" }, 413);

  const written = base === 0
    ? await at.supabase
        .from("reader_notes")
        .insert({ user_id: at.userId, note_id: id, revision: 1, payload: note })
        .select("revision")
    : await at.supabase
        .from("reader_notes")
        .update({ revision: (base as number) + 1, payload: note, updated_at: new Date().toISOString() })
        .eq("user_id", at.userId)
        .eq("note_id", id)
        .eq("revision", base as number)
        .select("revision");
  // 23505: another device made this note's row first — a conflict like any other.
  if (written.error && written.error.code !== "23505") return failed("write", written.error);
  const row = written.data?.[0] as { revision: number } | undefined;
  if (row) return json({ revision: Number(row.revision) });

  const { data, error } = await at.supabase
    .from("reader_notes")
    .select("note_id, revision, payload")
    .eq("user_id", at.userId)
    .eq("note_id", id);
  if (error) return failed("read after conflict", error);
  const current = (data as NoteRow[] | null)?.[0];
  return json({ current: current ? wire(current) : null }, 409);
}
