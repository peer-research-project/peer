// A reader's notes and highlights on every device they sign in on.
//
// The browser stays where notes are written and read — offline, at once, as
// before (`store/notes-atomic-storage.ts`). This brings that copy and the
// account's together: take in what the account has that this browser has not
// seen, fold in this browser's own changes, send those up.
//
// `base` is what makes a merge possible: for each note, the version this
// browser and the account last agreed on, with the account's revision of it.
// "Changed here" is this browser's note against `base`, "changed there" is the
// account's revision against `base`'s. A note is a delete only when this
// browser's storage SAYS it was deleted; a note that is merely not here is
// never taken for one.
//
// Everything it touches is handed in, so the tests run two whole devices
// against one account without a browser (`sync.test.ts`).

import { isUntouched } from "./blocks";
import { foldReadingNotes, mergeNotes, noteContent } from "./merge";
import type { Note } from "./types";

/** A note as the account holds it; `note` null when it was deleted there. */
export interface AccountNote { id: string; revision: number; note: Note | null }
export interface Agreed { revision: number; note: Note | null }

export type PutAnswer =
  | { kind: "written"; revision: number }
  /** Another device wrote first: what the account holds now (null: nothing). */
  | { kind: "conflict"; current: AccountNote | null }
  /** This note will never be taken as it is (too large); the others can go on. */
  | { kind: "refused" };

/** The account's side. A method throws `NotesUnavailable` when there is no store, any other error when it could not be reached. */
export interface NotesAccount {
  heads(): Promise<{ id: string; revision: number }[]>;
  fetch(ids: readonly string[]): Promise<AccountNote[]>;
  put(id: string, baseRevision: number, note: Note | null): Promise<PutAnswer>;
}

/** This site has no table for notes yet: they stay in the browser, as they did before. */
export class NotesUnavailable extends Error {}
/** The session is over, or is somebody else's now. */
export class SessionChanged extends Error {}

/** What a session left behind that never reached its account, kept for that account alone. */
export interface Parked { note: Note; agreed: Agreed | null }

/** This browser's side. */
export interface NotesDevice {
  /** Make memory what the storage holds. The ids stored as deleted; null while a write is not on disk. */
  refresh(): Promise<string[] | null>;
  read(): Record<string, Note>;
  /** Replaces the notes in memory and starts storing them; throws when they cannot be stored. */
  write(notes: Record<string, Note>): void;
  settled(): Promise<void>;
  forget(ids: readonly string[]): Promise<void>;
  /** The reader is typing in a note: nothing under their hands is moved. */
  busy(): boolean;
  agreed(user: string): Promise<Map<string, Agreed>>;
  agree(user: string, id: string, agreed: Agreed): Promise<void>;
  /** Whose notes these are; null when nobody's account has met them. */
  owner(): Promise<string | null>;
  setOwner(user: string | null): Promise<void>;
  parked(user: string): Promise<Parked[]>;
  park(user: string, notes: readonly Parked[]): Promise<void>;
  forgetAgreed(user: string): Promise<void>;
}

export interface SyncResult {
  /** Every change of this browser's is in the account, and the other way round. */
  complete: boolean;
  /** Something was left for the next run only because the reader is typing. */
  waiting: boolean;
}

const FETCH = 20;
const ATTEMPTS = 5;

/**
 * One whole pass, for one account. `current` says whether that account is still the one signed in; it is asked after
 * every wait, and a pass that finds it is not stops where it stands. Callers run passes one at a time (`notes-sync.tsx`).
 */
export async function syncNotes(user: string, device: NotesDevice, account: NotesAccount, current: () => boolean = () => true): Promise<SyncResult> {
  const check = () => { if (!current()) throw new SessionChanged(); };
  let deleted = await device.refresh();
  if (!deleted) return { complete: false, waiting: true };
  const heads = await account.heads();
  check();
  await adoptOwner(user, device);
  const agreed = await device.agreed(user);

  const take = async (row: AccountNote) => {
    check();
    const notes = device.read();
    const next = received(row, agreed.get(row.id) ?? null, notes[row.id], deleted!.includes(row.id));
    if (next === null) { const { [row.id]: _gone, ...rest } = notes; device.write(rest); }
    else if (next !== undefined && next !== notes[row.id]) device.write({ ...notes, [row.id]: next });
    // The note is on disk before this browser says it has seen it: cut short between the two, it only looks again.
    await device.settled();
    const seen = { revision: row.revision, note: row.note };
    await device.agree(user, row.id, seen);
    agreed.set(row.id, seen);
  };

  const unseen = heads.filter((h) => agreed.get(h.id)?.revision !== h.revision).map((h) => h.id);
  for (let i = 0; i < unseen.length; i += FETCH) {
    for (const row of await account.fetch(unseen.slice(i, i + FETCH))) await take(row);
  }

  const fold = foldReadingNotes(device.read());
  const waiting = fold !== null && device.busy();
  if (fold && !waiting) { check(); device.write(fold.notes); await device.settled(); }

  // What this browser changed, read again from its storage: the folding above deleted, and another tab may have written.
  deleted = await device.refresh();
  if (!deleted) return { complete: false, waiting: true };
  let complete = !waiting;
  const local = new Set([...Object.keys(device.read()), ...deleted.filter((id) => agreed.get(id)?.note)]);
  for (const id of local) {
    for (let attempt = 0; ; attempt++) {
      const mine = device.read()[id] ?? null;
      const was = agreed.get(id) ?? null;
      if (!changedHere(mine, was, deleted.includes(id))) break;
      if (attempt === ATTEMPTS) { complete = false; break; }
      check();
      const answer = await account.put(id, was?.revision ?? 0, mine);
      check();
      if (answer.kind === "refused") { complete = false; break; }
      if (answer.kind === "written") {
        const now = { revision: answer.revision, note: mine };
        await device.agree(user, id, now);
        agreed.set(id, now);
      } else if (answer.current) {
        await take(answer.current);
      } else {
        // The account's row is gone altogether: start it again.
        agreed.delete(id);
      }
    }
  }
  return { complete, waiting };
}

function changedHere(mine: Note | null, was: Agreed | null, deletedHere: boolean): boolean {
  if (!mine) return deletedHere && !!was?.note;
  if (!was?.note) return !isUntouched(mine);
  return noteContent(mine) !== noteContent(was.note);
}

/** What this browser should hold once it has seen `row`: a note, null for none, undefined to leave things as they are. An edit outlives a delete, on either side. */
function received(row: AccountNote, was: Agreed | null, mine: Note | undefined, deletedHere: boolean): Note | null | undefined {
  if (row.note === null) {
    return mine && was?.note && noteContent(mine) === noteContent(was.note) ? null : undefined;
  }
  if (!mine) {
    return deletedHere && was?.note && noteContent(was.note) === noteContent(row.note) ? undefined : row.note;
  }
  return mergeNotes(was?.note ?? null, mine, row.note);
}

/** From here the notes in this browser are this account's — another account's are put away first, and this one's own leftovers brought back. */
async function adoptOwner(user: string, device: NotesDevice): Promise<void> {
  const owner = await device.owner();
  if (owner === user) return;
  // The last account's notes could not be put away: none of them may go on into this one.
  if (owner && !(await leaveNotes(device))) throw new Error("The last account's notes are still being stored");
  const left = await device.parked(user);
  if (left.length > 0) {
    const notes = { ...device.read() };
    for (const { note, agreed } of left) {
      notes[note.id] = notes[note.id] ? mergeNotes(agreed?.note ?? null, note, notes[note.id]) : note;
      if (agreed) await device.agree(user, note.id, agreed);
    }
    device.write(notes);
    await device.settled();
  }
  await device.setOwner(user);
  if (left.length > 0) await device.park(user, []);
}

/**
 * The account's session in this browser is over: its notes go, as its saved papers do, so the next person here does not
 * read them. One that never reached the account is put away under that account's id and comes back with it. When no
 * account ever met these notes they are the browser's own, and stay. False when it could not be done yet.
 */
export async function leaveNotes(device: NotesDevice): Promise<boolean> {
  const owner = await device.owner();
  if (!owner) return true;
  // A write still not on disk is the newest there is: leave everything for the next load, which reads it first.
  if (!(await device.refresh())) return false;
  const agreed = await device.agreed(owner);
  const notes = Object.values(device.read());
  const unsent = notes.filter((note) => changedHere(note, agreed.get(note.id) ?? null, false));
  const before = await device.parked(owner);
  const parked = [...before.filter((p) => !unsent.some((n) => n.id === p.note.id)), ...unsent.map((note) => ({ note, agreed: agreed.get(note.id) ?? null }))];
  await device.park(owner, parked);
  await device.forget(notes.map((note) => note.id));
  await device.forgetAgreed(owner);
  await device.setOwner(null);
  await device.refresh();
  return true;
}
