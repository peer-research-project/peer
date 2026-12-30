// Where the reader's notes are, and how the app says so. Set by <NotesSync />, read by the Saved page, the notes window
// and the delete questions, so no line claims "only in this browser" of a note that is in the account, or the reverse.

import { create } from "zustand";

/**
 * "device": only in this browser (signed out, or a site with no store for notes). "synced": all of them in the account.
 * "syncing": on the way. "behind": some could not be sent yet; it is tried again.
 */
export type NotesPlace = "device" | "syncing" | "synced" | "behind";

export const useNotesPlace = create<{ place: NotesPlace }>(() => ({ place: "device" }));

export const NOTES_PLACE_LINE: Record<NotesPlace, string> = {
  device: "Kept in this browser",
  syncing: "Saving to your account…",
  synced: "Saved to your account, on every device you sign in on",
  behind: "Kept in this browser. Not in your account yet: Peer keeps trying",
};

export function deleteNoteQuestion(name: string, place: NotesPlace): string {
  return place === "device"
    ? `Delete ${name}? It is kept only in this browser, so it cannot be brought back.`
    : `Delete ${name}? It goes from your account and from every device you sign in on, and cannot be brought back.`;
}
