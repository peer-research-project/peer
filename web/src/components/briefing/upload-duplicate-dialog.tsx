"use client";

// The PDF being uploaded looks like a paper the reader already has, but Peer
// cannot be sure (`lib/papers/same-document.ts`): they say. Same shape as
// `UploadMatchConfirmDialog`. Opening the copy they have is the first choice —
// their notes are on it.

import { useEffect, useRef } from "react";
import "./upload-cta.css";

export function UploadDuplicateDialog({ title, extractedTitle, onOpen, onKeepBoth, onCancel }: {
  title: string; extractedTitle: string; onOpen: () => void; onKeepBoth: () => void; onCancel: () => void;
}) {
  const dialog = useRef<HTMLDialogElement>(null);
  useEffect(() => { dialog.current?.showModal(); }, []);
  return (
    <dialog ref={dialog} onCancel={onCancel} aria-labelledby="upload-duplicate-title"
      className="fixed inset-0 m-auto w-[min(92vw,480px)] rounded-xl border border-border bg-surface p-6 text-text shadow-card backdrop:bg-black/40">
      <h2 id="upload-duplicate-title" className="font-display text-body-lg text-heading">Do you already have this paper?</h2>
      <p className="mt-3 break-words font-sans text-body-sm text-text-muted">
        You uploaded &ldquo;{title}&rdquo; before. This PDF&rsquo;s title reads &ldquo;{extractedTitle}&rdquo;. If they are the same paper, open the one you have: your notes and highlights are on it.
      </p>
      <div className="mt-5 flex flex-wrap justify-end gap-2">
        <button type="button" className="peer-upload-cta-quiet" onClick={onCancel}>Cancel</button>
        <button type="button" className="peer-upload-cta-quiet" onClick={onKeepBoth}>It is a different paper</button>
        <button type="button" className="peer-upload-cta" onClick={onOpen}>Open the one I have</button>
      </div>
    </dialog>
  );
}
