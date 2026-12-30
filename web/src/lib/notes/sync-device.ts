// This browser's side of the notes sync: the notes store, its storage, and the sync's own records beside it.

import { migrateNotes, useNotesStore } from "@/store/notes";
import { getNotesJournal, notesStorageSnapshot } from "@/store/notes-storage-runtime";
import type { Agreed, NotesDevice, Parked } from "./sync";
import type { Note } from "./types";

const OWNER = "sync-owner";
const AGREED = "sync-agreed:";
const PARKED = "sync-parked:";

/** The reader's caret is in something they write in, or an editor holds words it has not saved. */
function typing(): boolean {
  if (notesStorageSnapshot().drafts > 0) return true;
  const at = typeof document === "undefined" ? null : (document.activeElement as HTMLElement | null);
  return !!at && (at.isContentEditable || at.tagName === "TEXTAREA");
}

let own = false;
/** True while the sync itself changes the store: such a change is no reason for another pass (`notes-sync.tsx`). */
export const syncIsWriting = () => own;
function set(notes: Record<string, Note>): void {
  own = true;
  try { useNotesStore.setState({ notes }); } finally { own = false; }
}

/** `next`, with every note that did not change still the same object, so the page redraws only what did. */
function keepingSame(now: Record<string, Note>, next: Record<string, Note>): Record<string, Note> {
  let changed = Object.keys(now).length !== Object.keys(next).length;
  const out = Object.fromEntries(Object.entries(next).map(([id, note]) => {
    if (now[id] && JSON.stringify(now[id]) === JSON.stringify(note)) return [id, now[id]];
    changed = true;
    return [id, note];
  }));
  return changed ? out : now;
}

export function browserNotes(): NotesDevice {
  const journal = () => getNotesJournal(migrateNotes);
  return {
    // Memory already equals the storage's baseline inside `adopt`, so this stores nothing.
    refresh: () => journal().refresh((stored) => {
      const now = useNotesStore.getState().notes;
      const notes = keepingSame(now, stored);
      if (notes !== now) set(notes);
    }),
    read: () => useNotesStore.getState().notes,
    write: set,
    settled: () => journal().settled(),
    forget: (ids) => journal().forget(ids),
    busy: typing,
    agreed: async (user) => new Map(Object.entries(await journal().readMeta(`${AGREED}${user}:`)) as [string, Agreed][]),
    agree: (user, id, agreed) => journal().writeMeta({ [`${AGREED}${user}:${id}`]: agreed }),
    owner: async () => ((await journal().readMeta(OWNER))[""] as string | undefined) ?? null,
    setOwner: (user) => journal().writeMeta({ [OWNER]: user ?? undefined }),
    parked: async (user) => ((await journal().readMeta(`${PARKED}${user}`))[""] as Parked[] | undefined) ?? [],
    park: (user, notes) => journal().writeMeta({ [`${PARKED}${user}`]: notes.length > 0 ? notes : undefined }),
    forgetAgreed: async (user) => {
      const ids = Object.keys(await journal().readMeta(`${AGREED}${user}:`));
      await journal().writeMeta(Object.fromEntries(ids.map((id) => [`${AGREED}${user}:${id}`, undefined])));
    },
  };
}
