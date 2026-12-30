"use client";

// Said once, on the paper's page: the PDF just uploaded was one the reader
// already had, so this is that copy. Without it the page looks like a new
// upload that somehow came with notes.

import { useEffect } from "react";
import { create } from "zustand";

export const useUploadNotice = create<{ paperId: string | null }>(() => ({ paperId: null }));

const SHOWN_MS = 8_000;

export function UploadNotice() {
  const paperId = useUploadNotice((s) => s.paperId);
  useEffect(() => {
    if (!paperId) return;
    const t = setTimeout(() => useUploadNotice.setState({ paperId: null }), SHOWN_MS);
    return () => clearTimeout(t);
  }, [paperId]);
  if (!paperId) return null;
  return (
    <p role="status" className="fixed bottom-4 left-1/2 z-50 w-max max-w-[calc(100vw-2rem)] -translate-x-1/2 rounded-md border border-border bg-surface px-4 py-3 text-body-sm text-text shadow-card">
      You already had this paper. This is that copy, with your notes.
    </p>
  );
}
