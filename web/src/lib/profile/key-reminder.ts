// The one-time reminder about the AI key (the owner, 2026-12-30: "a reminder … each time they sign in on a new device … the system first checks whether it has a key").
//
// A key is kept only in the browser it was typed in, so a reader who signs in on another device arrives with their topics and notes but without it, and nothing said so.
// The rule: signed in, set up, no key in this browser, and not told "no" here before → ask. "No thanks" is kept in this browser for good. Anything else keeps the question
// open: pressing "Add a key" and leaving without one asks again on the next visit, not on this one.
//
// The answer is one flag, like the home page's key row (`lib/briefing/key-hint.ts`): it says nothing about who used this browser, so it outlives a sign-out — which removes the
// key — and it is never synced. A browser that will not keep it is asked again on the next visit.

import { create } from "zustand";
import type { AuthOutcome } from "@/components/profile-sync";
import { KEY_HINT_EVENT, writeKeyHintDismissed } from "@/lib/briefing/key-hint";

/** Where a "No thanks" lives in this browser. */
export const KEY_REMINDER_STORAGE_KEY = "peer-key-reminder-declined";

/** Where a key is added, or where the reader is on their way in: no reminder stands over these. */
const QUIET_PATHS = ["/welcome", "/profile", "/auth"];

/** `quiet`: the reader has answered, or has met the key step, since this page was loaded. */
export const useKeyReminder = create<{ quiet: boolean }>(() => ({ quiet: false }));

function browserStorage(): Storage | null {
  try {
    return window.localStorage;
  } catch {
    return null;
  }
}

export function keyReminderDeclined(): boolean {
  try {
    return browserStorage()?.getItem(KEY_REMINDER_STORAGE_KEY) === "1";
  } catch {
    return false;
  }
}

/** Not again on this visit: the reader is on their way to the key step, or is on it. */
export function quietKeyReminder(): void {
  useKeyReminder.setState({ quiet: true });
}

/** "No thanks": never again in this browser, and the home page's key row goes with it. */
export function declineKeyReminder(): void {
  const storage = browserStorage();
  try {
    storage?.setItem(KEY_REMINDER_STORAGE_KEY, "1");
  } catch {
    // Blocked or full: `quiet` holds for this visit.
  }
  writeKeyHintDismissed(storage);
  window.dispatchEvent(new Event(KEY_HINT_EVENT));
  quietKeyReminder();
}

/** Whether the reminder is owed now. Pure. */
export function keyReminderDue(input: {
  /** The browser's own profile is read and the sign-in's pull has answered (`useProfileSettled`). */
  settled: boolean;
  auth: AuthOutcome;
  /** `hasUserLlmOverride`: a company is chosen and a key is there. */
  hasKey: boolean;
  /** `onboardedAt`: a new reader is offered the key by the walkthrough, and is not asked before it or over it. */
  onboarded: boolean;
  declined: boolean;
  quiet: boolean;
  pathname: string | null;
}): boolean {
  const { settled, auth, hasKey, onboarded, declined, quiet, pathname } = input;
  if (!settled || auth !== "signed-in" || !onboarded || hasKey || declined || quiet || !pathname) return false;
  return !QUIET_PATHS.some((path) => pathname === path || pathname.startsWith(`${path}/`));
}
