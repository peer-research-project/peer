// The account's side of the notes sync: `/api/notes`, spoken for one account.

import { NOTES_ACCOUNT_HEADER } from "./sync-contract";
import { NotesUnavailable, SessionChanged, type AccountNote, type NotesAccount } from "./sync";

export function accountNotes(user: string): NotesAccount {
  const ask = async (path: string, init: RequestInit = {}) => {
    const res = await fetch(path, {
      cache: "no-store",
      ...init,
      headers: { "Content-Type": "application/json", [NOTES_ACCOUNT_HEADER]: user },
    });
    if (res.status === 401 || res.status === 403) throw new SessionChanged();
    if (res.status === 503) throw new NotesUnavailable();
    return res;
  };
  const read = async <T>(path: string): Promise<T> => {
    const res = await ask(path);
    if (!res.ok) throw new Error(`GET /api/notes → HTTP ${res.status}`);
    return (await res.json()) as T;
  };
  return {
    heads: async () => (await read<{ heads: { id: string; revision: number }[] }>("/api/notes")).heads,
    fetch: async (ids) => {
      if (ids.length === 0) return [];
      const query = ids.map((id) => `id=${encodeURIComponent(id)}`).join("&");
      return (await read<{ notes: AccountNote[] }>(`/api/notes?${query}`)).notes;
    },
    put: async (id, baseRevision, note) => {
      const res = await ask("/api/notes", { method: "PUT", body: JSON.stringify({ id, baseRevision, note }) });
      if (res.ok) return { kind: "written", revision: ((await res.json()) as { revision: number }).revision };
      if (res.status === 409) return { kind: "conflict", current: ((await res.json()) as { current: AccountNote | null }).current };
      if (res.status === 400 || res.status === 413) return { kind: "refused" };
      throw new Error(`PUT /api/notes → HTTP ${res.status}`);
    },
  };
}
