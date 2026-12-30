"use client";

// Runs the notes sync (`lib/notes/sync.ts`) for the signed-in reader: when the
// page opens, a moment after a note changes, and when the reader comes back to
// the tab — which is when another device may have written something.
//
// Mount once, near the root, beside <FeedSync />. Signed out it does nothing:
// notes stay in the browser, as they always did.

import { useEffect } from "react";
import { isAuthSessionMissingError } from "@supabase/supabase-js";
import { supabase } from "@/lib/supabase/client";
import { useNotesStore } from "@/store/notes";
import { useNotesPlace, type NotesPlace } from "@/store/notes-place";
import { followOtherNoteTabs, markOtherTabRead, notesStorageSnapshot } from "@/store/notes-storage-runtime";
import { accountNotes } from "@/lib/notes/sync-account";
import { browserNotes, syncIsWriting } from "@/lib/notes/sync-device";
import { leaveNotes, NotesUnavailable, SessionChanged, syncNotes } from "@/lib/notes/sync";
import { tidyDuplicateUploads } from "@/lib/papers/tidy-duplicate-uploads";

const AFTER_AN_EDIT_MS = 1_500;
const WHILE_TYPING_MS = 5_000;
const AFTER_A_FAILURE_MS = 30_000;
const FLUSH_LIMIT_MS = 6_000;

let flush: (() => Promise<boolean>) | null = null;
/** Before a sign-out: send what is left. True when nothing of the notes is unsent — or none of them are the account's to begin with. */
export function requestNotesFlush(): Promise<boolean> {
  return flush ? flush() : Promise.resolve(true);
}

let retidy: (() => void) | null = null;
/** A PDF was just uploaded: look again for copies of it, and for notes written on one that has since expired. */
export function requestUploadTidy(): void { retidy?.(); }

/** One tab at a time: two passes over one storage would each take the other's writes for the reader's. */
function alone<T>(run: () => Promise<T>): Promise<T> {
  return navigator.locks ? (navigator.locks.request("peer-notes-sync", run) as Promise<T>) : run();
}

const loaded = () =>
  new Promise<void>((resolve) => {
    if (useNotesStore.persist.hasHydrated()) return resolve();
    const stop = useNotesStore.persist.onFinishHydration(() => { stop(); resolve(); });
  });

export function NotesSync() {
  useEffect(() => {
    const auth = supabase?.auth;
    if (!auth) return;
    const device = browserNotes();
    let user: string | null = null;
    let timer: ReturnType<typeof setTimeout> | undefined;
    let running: Promise<boolean> | null = null;
    let again = false;
    let tidied: string | null = null;
    let over = false;
    const say = (place: NotesPlace) => { if (useNotesPlace.getState().place !== place) useNotesPlace.setState({ place }); };

    const soon = (ms: number) => {
      if (over || !user) return;
      clearTimeout(timer);
      timer = setTimeout(() => void pass(), ms);
    };

    const once = async (): Promise<boolean> => {
      const who = user;
      if (!who) return true;
      await loaded();
      if (useNotesPlace.getState().place !== "synced") say("syncing");
      try {
        const result = await alone(() => syncNotes(who, device, accountNotes(who), () => !over && user === who));
        if (user !== who) return true;
        say(result.complete ? "synced" : result.waiting ? "syncing" : "behind");
        if (!result.complete) soon(result.waiting ? WHILE_TYPING_MS : AFTER_A_FAILURE_MS);
        if (result.complete && tidied !== who && !device.busy()) {
          tidied = who;
          // The same paper uploaded more than once: one of them from here on, with every copy's notes.
          if (await tidyDuplicateUploads().catch(() => { tidied = null; return false; })) again = true;
        }
        return result.complete;
      } catch (error) {
        if (over || user !== who) return true;
        if (error instanceof NotesUnavailable) { say("device"); return true; }
        say("behind");
        if (error instanceof SessionChanged) void look();
        else { console.warn("[NotesSync] will try again", error); soon(AFTER_A_FAILURE_MS); }
        return false;
      }
    };

    /** One pass at a time in this tab; a call while one runs asks for another after it. */
    const pass = (): Promise<boolean> => {
      clearTimeout(timer);
      if (running) { again = true; return running; }
      running = (async () => {
        let done: boolean;
        do { again = false; done = await once(); } while (again && !over);
        return done;
      })().finally(() => { running = null; });
      return running;
    };

    const session = async (id: string | null) => {
      if (id && id === user) return soon(0);
      user = id;
      clearTimeout(timer);
      if (id) { void pass(); return; }
      say("device");
      await loaded();
      if (!user) await alone(() => leaveNotes(device));
    };
    const look = async () => {
      const { data, error } = await auth.getUser();
      if (over) return;
      if (data.user) await session(data.user.id);
      // Only a session that is certainly gone signs the notes out; offline is "could not tell" (feed-sync.tsx).
      else if (isAuthSessionMissingError(error)) await session(null);
    };

    void look();
    const { data: sub } = auth.onAuthStateChange((event, now) => {
      if (event === "SIGNED_OUT") void session(null);
      else if (now?.user) void session(now.user.id);
    });

    const stopNotes = useNotesStore.subscribe((now, before) => { if (now.notes !== before.notes && !syncIsWriting()) soon(AFTER_AN_EDIT_MS); });
    const back = () => { if (user) soon(0); };
    const seen = () => back(); // coming back asks what is new; leaving sends what is left
    document.addEventListener("visibilitychange", seen);
    window.addEventListener("focus", back);
    window.addEventListener("online", back);
    followOtherNoteTabs(() => {
      // An editor with unsaved words keeps its page as it is, and the reader is told, as before.
      if (notesStorageSnapshot().drafts > 0) markOtherTabRead(false);
      else void loaded().then(() => device.refresh()).then((read) => markOtherTabRead(read !== null), () => markOtherTabRead(false));
    });
    retidy = () => { tidied = null; soon(0); };
    flush = async () => {
      if (!user || useNotesPlace.getState().place === "device") return true;
      return Promise.race([pass(), new Promise<boolean>((resolve) => setTimeout(() => resolve(false), FLUSH_LIMIT_MS))]);
    };

    return () => {
      over = true;
      flush = null;
      retidy = null;
      clearTimeout(timer);
      sub.subscription.unsubscribe();
      stopNotes();
      followOtherNoteTabs(null);
      document.removeEventListener("visibilitychange", seen);
      window.removeEventListener("focus", back);
      window.removeEventListener("online", back);
    };
  }, []);
  return null;
}
