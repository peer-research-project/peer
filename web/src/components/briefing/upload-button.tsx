"use client";

import { useEffect, useRef, useState } from "react";
import { useRouter } from "next/navigation";
import type { Paper } from "@/types";
import { UPLOAD_BUTTON } from "@/lib/briefing/copy";
import { UploadConsentDialog } from "./upload-consent-dialog";
import { UploadMatchConfirmDialog } from "./upload-match-confirm-dialog";
import { UploadDuplicateDialog } from "./upload-duplicate-dialog";
import { requestUploadTidy } from "@/components/notes-sync";
import { useUploadNotice } from "./upload-notice";
import { UPLOAD_RIGHTS_VERSION } from "@/lib/papers/upload-policy";
import { useProfileStore } from "@/store/profile";
import { cn } from "@/lib/cn";
import "./upload-cta.css";
import { useUploadsAvailable, uploadsReady, type UploadsAvailability } from "@/lib/papers/use-uploads-available";
import { supabase } from "@/lib/supabase/client";

interface UploadResponse {
  id: string;
  paper: Paper;
  /** 9-31: only present when this upload bound to a `targetPaper`. */
  attached?: { title: string; band: "doi" | "strong" | "confirm" };
  /** The reader already had this paper: `paper` is that copy, and nothing new was stored. */
  alreadyUploaded?: true;
}

/** The PDF may be a paper the reader already has; they say which. */
interface MaybeDuplicateResponse {
  duplicateOf: { id: string; title: string };
  extractedTitle: string;
}

/** 9-31 (A9-09): the "confirm" band's own 409 shape — a partial title
 * overlap that needs an explicit yes before it binds. */
interface NeedsConfirmationResponse {
  needsConfirmation: true;
  band: "confirm";
  overlap: number;
  extractedTitle: string;
}

// 5-03: mirrors MAX_UPLOAD_BYTES in api/papers/upload/route.ts — a plain
// number, not an import, since a Route Handler module's exports are
// constrained to what Next allows (route.ts cannot export a plain
// constant for a client component to share). Same wording as the server's
// own message so a client-side and server-side rejection read identically.
const MAX_UPLOAD_BYTES = 25 * 1024 * 1024;

/** Exported for the test — a quick client-side check so an obviously
 * wrong file (an image, a video) never makes a round trip; the server's own
 * magic-byte check is still the actual source of truth. */
export function looksLikePdf(file: Pick<File, "type" | "name">): boolean {
  return file.type === "application/pdf" || file.name.toLowerCase().endsWith(".pdf");
}

/** 5-03: exported for the test, same reasoning as `looksLikePdf` — this repo
 * has no component-rendering test harness, so the decision a handler makes
 * is what gets unit-tested directly, not the JSX around it. */
export function isOverUploadCap(file: Pick<File, "size">): boolean {
  return file.size > MAX_UPLOAD_BYTES;
}

async function errorFromResponse(res: Response): Promise<string> {
  try {
    const body = (await res.json()) as { error?: string };
    if (body?.error) return body.error;
  } catch {
    // fall through to the generic message below
  }
  return `Upload failed (${res.status}).`;
}

/** `POST /api/papers/upload/ticket`'s answer: send the file in the form, or
 * put it straight into the server's private bucket first. */
type UploadTicket =
  | { mode: "form" }
  | { mode: "direct"; bucket: string; path: string; token: string };

/**
 * Puts the PDF into `form` and returns null, or returns why it could not.
 * Where the server keeps uploads in its Supabase bucket, the browser puts
 * the file there itself and the form only names it — a Vercel function will
 * not take a request body much over 4 MB, and a paper's PDF is often larger.
 * Otherwise the file goes in the form, as it always has.
 */
async function attachPdf(form: FormData, file: File): Promise<string | null> {
  const res = await fetch("/api/papers/upload/ticket", {
    method: "POST",
    headers: { "Content-Type": "application/json" },
    body: JSON.stringify({ size: file.size }),
  });
  if (!res.ok) return errorFromResponse(res);
  const ticket = (await res.json()) as UploadTicket;
  if (ticket.mode !== "direct") {
    form.set("file", file);
    return null;
  }
  if (!supabase) return "Upload failed — this site cannot reach its file storage.";
  // Typed explicitly: some systems give a PDF no MIME type at all, and the
  // bucket takes only PDFs.
  const pdf = new File([file], file.name, { type: "application/pdf" });
  const { error } = await supabase.storage.from(ticket.bucket).uploadToSignedUrl(ticket.path, ticket.token, pdf);
  if (error) return "Upload failed — check your connection and try again.";
  form.set("staged", ticket.path);
  form.set("fileName", file.name);
  return null;
}

/** The upload button's words on a paper's own page, where it brings that
 *  paper's full text rather than a new paper. */
const TARGET_UPLOAD = {
  label: "Upload full article PDF",
  busy: "Uploading PDF…",
};

function UploadGlyph({ size }: { size: number }) {
  return (
    <svg
      width={size}
      height={size}
      viewBox="0 0 24 24"
      fill="none"
      stroke="currentColor"
      strokeWidth="2"
      strokeLinecap="round"
      strokeLinejoin="round"
      aria-hidden
      className="shrink-0"
    >
      <path d="M12 16V4" />
      <path d="M6 10l6-6 6 6" />
      <path d="M4 20h16" />
    </svg>
  );
}

export function UploadAvailabilityMessage({ state, onRetry, onClose }: { state: UploadsAvailability; onRetry: () => void; onClose?: () => void }) {
  if (state === "available") return null;
  return (
    <div role="status" className="fixed bottom-4 left-1/2 z-50 w-64 max-w-[calc(100vw-2rem)] -translate-x-1/2 rounded-md border border-border bg-surface p-3 text-body-sm text-text shadow-card">
      <p>{state === "unknown" ? "Checking whether PDF upload is available…" : state === "unavailable" ? "PDF upload is not enabled on this site." : "Could not check PDF upload availability. Check your connection and try again."}</p>
      <button type="button" className="mt-2 underline" onClick={onRetry}>Retry</button>
      {onClose && <button type="button" className="ml-4 mt-2 underline" onClick={onClose}>Close</button>}
    </div>
  );
}

export function UploadButton({ className = "", targetPaper, onUploaded }: {
  className?: string; targetPaper?: Paper; onUploaded?: (paper: Paper) => void;
}) {
  const router = useRouter();
  const [attempt, setAttempt] = useState(0);
  const availability = useUploadsAvailable(true, attempt);
  const [showAvailability, setShowAvailability] = useState(false);
  const inputRef = useRef<HTMLInputElement>(null);
  useEffect(() => {
    if (!showAvailability) return;
    const closeOnEscape = (event: KeyboardEvent) => { if (event.key === "Escape") setShowAvailability(false); };
    window.addEventListener("keydown", closeOnEscape);
    return () => window.removeEventListener("keydown", closeOnEscape);
  }, [showAvailability]);
  const [isUploading, setIsUploading] = useState(false);
  const [isDragOver, setIsDragOver] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [pendingFile, setPendingFile] = useState<File | null>(null);
  // 9-31 (A9-09): the "confirm" band's own pending state — a partial title
  // overlap that needs an explicit yes before the same file is re-submitted
  // with `confirm=1`.
  const [pendingMatch, setPendingMatch] = useState<{ file: File; extractedTitle: string } | null>(null);
  const [pendingDuplicate, setPendingDuplicate] = useState<{ file: File; id: string; title: string; extractedTitle: string } | null>(null);
  const recordUpload = useProfileStore((s) => s.recordUploadPreference);

  const chooseFile = (file: File) => {
    setError(null);
    if (!uploadsReady(availability)) { setShowAvailability(true); return; }
    if (!looksLikePdf(file)) { setError("That doesn't look like a PDF."); return; }
    if (isOverUploadCap(file)) { setError("That PDF is larger than 25 MB."); return; }
    setPendingFile(file);
  };

  const upload = async (file: File, confirmMatch = false, keepBoth = false) => {
    setError(null);
    if (!uploadsReady(availability)) { setShowAvailability(true); return; }
    if (!looksLikePdf(file)) {
      setError(UPLOAD_BUTTON.error("That doesn't look like a PDF."));
      return;
    }
    // 5-03: refuse an over-cap file before the request — saves a round
    // trip for an obviously-too-big file. Not a substitute for the
    // server's own check (5-02): a non-browser client or a request built
    // by hand still needs the server to enforce this.
    if (isOverUploadCap(file)) {
      setError(UPLOAD_BUTTON.error("That PDF is larger than 25 MB."));
      return;
    }
    setIsUploading(true);
    try {
      const form = new FormData();
      const attachError = await attachPdf(form, file);
      if (attachError) {
        setError(UPLOAD_BUTTON.error(attachError));
        return;
      }
      form.set("rightsVersion", UPLOAD_RIGHTS_VERSION);
      if (targetPaper) form.set("targetPaper", JSON.stringify({ id: targetPaper.id, title: targetPaper.title, doi: targetPaper.doi }));
      if (confirmMatch) form.set("confirm", "1");
      if (keepBoth) form.set("duplicate", "keep");
      // Not `apiFetch`: it sets `Content-Type: application/json` on any
      // request with a body that doesn't already carry one, which would
      // corrupt a multipart request — the browser must set its own
      // `Content-Type` (with the boundary) for a `FormData` body.
      const res = await fetch("/api/papers/upload", { method: "POST", body: form });
      // 9-31: the "confirm" band — neither a success nor a hard failure.
      // Show the dialog and stop; the button returns to normal so the
      // reader can also just cancel and try a different file.
      if (res.status === 409) {
        const body: Partial<NeedsConfirmationResponse & MaybeDuplicateResponse> = await res.json().catch(() => ({}));
        if (body.duplicateOf && typeof body.extractedTitle === "string") {
          setPendingDuplicate({ file, ...body.duplicateOf, extractedTitle: body.extractedTitle });
          return;
        }
        if (body.needsConfirmation && typeof body.extractedTitle === "string") {
          setPendingMatch({ file, extractedTitle: body.extractedTitle });
          return;
        }
      }
      if (!res.ok) {
        setError(UPLOAD_BUTTON.error(await errorFromResponse(res)));
        return;
      }
      const data = (await res.json()) as UploadResponse;
      recordUpload(data.paper);
      if (!targetPaper) requestUploadTidy();
      if (data.alreadyUploaded) useUploadNotice.setState({ paperId: data.id });
      if (onUploaded) onUploaded(data.paper);
      else router.push(`/papers/${encodeURIComponent(data.id)}`);
      // Deliberately not resetting `isUploading` on the success path: the
      // button should stay disabled through the navigation, not flash back
      // to its normal state for the instant before the route changes.
    } catch {
      setError(UPLOAD_BUTTON.error("Upload failed — check your connection and try again."));
      setIsUploading(false);
    } finally {
      setIsUploading(false);
    }
  };

  return (
    <div className={cn("relative", targetPaper && "w-full", className)}>
      <button
        type="button"
        // On a paper's page the words are on the button, and they are its name.
        aria-label={targetPaper ? undefined : "upload pdf paper to deep read"}
        disabled={isUploading}
        onClick={() => {
          if (!uploadsReady(availability)) { setShowAvailability(true); return; }
          inputRef.current?.click();
        }}
        onDragOver={(event) => {
          event.preventDefault();
          if (!isUploading) setIsDragOver(true);
        }}
        onDragLeave={() => setIsDragOver(false)}
        onDrop={(event) => {
          event.preventDefault();
          setIsDragOver(false);
          if (isUploading) return;
          if (!uploadsReady(availability)) { setShowAvailability(true); return; }
          const file = event.dataTransfer.files?.[0];
          if (file) chooseFile(file);
        }}
        {...(targetPaper && isDragOver ? { "data-drag-over": "" } : {})}
        // A paper's page: a full-width row in the left pane. 2026-11-30 (owner): it wears the masthead's
        // "upload pdf paper to deep read" button — a soft violet ground with dark words — not the grey
        // dashed row it was (`upload-cta.css`; a dragged PDF draws a dashed ring there).
        className={targetPaper ? "peer-upload-cta peer-upload-cta-row" : cn("peer-write inline-flex min-h-11 md:min-h-8 items-center px-3 text-left disabled:opacity-50", isDragOver && "opacity-75")}
      >
        {/* 6-01: the whole square grows on hover now, not just the glyph —
            so the black square and the glyph swell together at one ratio.
            The glyph inherits the parent's transform for free and keeps no
            separate scale of its own. A drop hover gets the same cue.
            (Kept opacity and transform on one shared 150ms transition,
            same as before the swell moved here — Tailwind's separate
            transition-opacity/transition-transform utilities both set the
            single transition-property value, so stacking them as two
            classes would have one silently override the other; this repo's
            own convention is always one combined transition-[a,b] bracket
            for exactly that reason.) */}
        {targetPaper ? (
          <>
            <UploadGlyph size={16} />
            {isUploading ? TARGET_UPLOAD.busy : TARGET_UPLOAD.label}
          </>
        ) : <>{isUploading ? "Uploading PDF…" : "upload pdf paper to deep read"}</>}
      </button>
      <input
        ref={inputRef}
        type="file"
        accept="application/pdf"
        className="sr-only"
        tabIndex={-1}
        onChange={(event) => {
          const file = event.target.files?.[0];
          // Cleared so choosing the same file again still fires onChange.
          event.target.value = "";
          if (file) chooseFile(file);
        }}
      />
      {showAvailability && <UploadAvailabilityMessage state={availability} onRetry={() => setAttempt((n) => n + 1)} onClose={() => setShowAvailability(false)} />}
      {pendingFile && <UploadConsentDialog file={pendingFile} onCancel={() => setPendingFile(null)}
        onAccept={() => { const file = pendingFile; setPendingFile(null); void upload(file); }} />}
      {pendingMatch && targetPaper && (
        <UploadMatchConfirmDialog
          targetTitle={targetPaper.title}
          extractedTitle={pendingMatch.extractedTitle}
          onCancel={() => setPendingMatch(null)}
          onConfirm={() => { const file = pendingMatch.file; setPendingMatch(null); void upload(file, true); }}
        />
      )}
      {pendingDuplicate && (
        <UploadDuplicateDialog
          title={pendingDuplicate.title}
          extractedTitle={pendingDuplicate.extractedTitle}
          onCancel={() => setPendingDuplicate(null)}
          onOpen={() => { const { id } = pendingDuplicate; setPendingDuplicate(null); router.push(`/papers/${encodeURIComponent(id)}`); }}
          onKeepBoth={() => { const { file } = pendingDuplicate; setPendingDuplicate(null); void upload(file, false, true); }}
        />
      )}
      {error && (
        <p
          role="alert"
          className="absolute left-0 top-full z-10 mt-1.5 w-max max-w-[240px] font-mono text-caption text-red"
        >
          {error}
        </p>
      )}
    </div>
  );
}
