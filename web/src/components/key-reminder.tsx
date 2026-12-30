"use client";

// Asked once, on a device where the reader is signed in and Peer finds no AI key: do they want to add it here? The rule and the memory of a "no" are in
// `lib/profile/key-reminder.ts`. It never says "new device": it cannot know that, and what it does know — this browser has no key — is what matters to the reader.

import { useEffect, useRef, useSyncExternalStore } from "react";
import Link from "next/link";
import { usePathname } from "next/navigation";
import { useProfileSettled } from "@/components/first-run";
import { useSyncGate } from "@/components/profile-sync";
import { Button, buttonVariants } from "@/components/ui/button";
import { hasUserLlmOverride } from "@/lib/feed/ai-tier";
import { ADD_KEY_HREF } from "@/lib/navigation/add-key-destination";
import { declineKeyReminder, keyReminderDeclined, keyReminderDue, quietKeyReminder, useKeyReminder } from "@/lib/profile/key-reminder";
import { useProfileStore } from "@/store/profile";

export const KEY_REMINDER = {
  title: "This browser has no AI key",
  body: "Peer keeps your AI key only in the browser where you typed it, so on a new device you add it again. Once is enough: it stays here until you sign out. Explain this, summaries and Deep reports need it.",
  without: "Reading, notes and highlights work without one. If you say no, Peer will not ask again in this browser; you can add a key in Profile at any time.",
  add: "Add a key",
  decline: "No thanks",
};

/** Another tab may have said no. */
function onOtherTab(changed: () => void) {
  window.addEventListener("storage", changed);
  return () => window.removeEventListener("storage", changed);
}

export function KeyReminder() {
  const settled = useProfileSettled();
  const auth = useSyncGate((s) => s.authOutcome);
  const hasKey = useProfileStore((s) => hasUserLlmOverride(s.profile));
  const onboarded = useProfileStore((s) => Boolean(s.profile.onboardedAt));
  const quiet = useKeyReminder((s) => s.quiet);
  const declined = useSyncExternalStore(onOtherTab, keyReminderDeclined, () => true);
  const pathname = usePathname();
  if (!keyReminderDue({ settled, auth, hasKey, onboarded, declined, quiet, pathname })) return null;
  return <KeyReminderDialog onAdd={quietKeyReminder} onDecline={declineKeyReminder} />;
}

export function KeyReminderDialog({ onAdd, onDecline }: { onAdd: () => void; onDecline: () => void }) {
  const dialog = useRef<HTMLDialogElement>(null);
  useEffect(() => {
    // The focus goes to the dialog, not to a button: it opens by itself, and a key already on its way down must not answer it.
    dialog.current?.showModal();
    dialog.current?.focus();
    // The page's own keys (Escape is "back to the briefing" on a paper) wait until it is answered.
    const hold = (event: KeyboardEvent) => event.stopPropagation();
    window.addEventListener("keydown", hold, true);
    return () => window.removeEventListener("keydown", hold, true);
  }, []);
  return (
    <dialog
      ref={dialog}
      tabIndex={-1}
      aria-modal="true"
      aria-labelledby="key-reminder-title"
      aria-describedby="key-reminder-body"
      // Escape is a no: the question has two answers.
      onCancel={onDecline}
      className="fixed inset-0 m-auto w-[min(92vw,460px)] border border-border bg-surface p-6 text-text shadow-card outline-none backdrop:bg-black/40"
    >
      <h2 id="key-reminder-title" className="font-display text-body-lg text-heading">{KEY_REMINDER.title}</h2>
      <p id="key-reminder-body" className="mt-3 text-body-sm leading-relaxed text-text-muted">{KEY_REMINDER.body}</p>
      <p className="mt-3 text-caption leading-relaxed text-text-muted">{KEY_REMINDER.without}</p>
      <div className="mt-5 flex flex-wrap justify-end gap-2">
        <Button onClick={onDecline}>{KEY_REMINDER.decline}</Button>
        <Link href={ADD_KEY_HREF} onClick={onAdd} className={buttonVariants({ tone: "primary" })}>{KEY_REMINDER.add}</Link>
      </div>
    </dialog>
  );
}
