"use client";

// "Original pages" (PDF garbled text, E1): the paper's own pages, drawn as images, beside "Book view". A scan's
// text is an OCR guess and a math font's text is wrong; the printed page is faithful, so it is one click away.
// Available where the reading was built from a PDF whose pages Peer can draw (`reading.originalPages`); where it
// was not, nothing is drawn. The panel has the id `original-pages`, and opens on the address `#original-pages`,
// so a notice can link to it. Each page is its own lazy image of `/api/papers/<id>/page-image?page=N`, which
// answers an upload's pages to its owner only; a page that does not load says so in words.

import { useEffect, useState } from "react";
import "./original-pages.css";
import type { PaperReading } from "@/lib/papers/reading";

export const ORIGINAL_PAGES_ID = "original-pages";

export function pageImageUrl(paperId: string, page: number): string {
  return `/api/papers/${encodeURIComponent(paperId)}/page-image?page=${page}`;
}

function PageImage({ paperId, page, total }: { paperId: string; page: number; total: number }) {
  const [failed, setFailed] = useState(false);
  return (
    <figure className="reader-original-page" data-page={page}>
      {failed ? (
        <p className="reader-original-page-missing">Page {page}: picture not available</p>
      ) : (
        // eslint-disable-next-line @next/next/no-img-element -- an owner-only route's PNG, loaded as the reader scrolls to it
        <img src={pageImageUrl(paperId, page)} alt={`Page ${page} of ${total} of the original PDF`} loading="lazy" decoding="async" onError={() => setFailed(true)} />
      )}
      <figcaption>Page {page}</figcaption>
    </figure>
  );
}

/** The open panel: every page, in order, each a lazy image with its number. Presentational. */
export function OriginalPagesPanel({ paperId, pageCount, onClose }: { paperId: string; pageCount: number; onClose: () => void }) {
  return (
    <div id={ORIGINAL_PAGES_ID} className="reader-original-pages" role="dialog" aria-modal="false" aria-label="Original pages">
      <div className="reader-original-pages-bar">
        <span>Original pages · {pageCount}</span>
        <button type="button" onClick={onClose}>Close</button>
      </div>
      <div className="reader-original-pages-list">
        {Array.from({ length: pageCount }, (_, i) => <PageImage key={i + 1} paperId={paperId} page={i + 1} total={pageCount} />)}
      </div>
    </div>
  );
}

/** The control, and the panel it opens. Nothing for a reading with no PDF pages to draw. */
export function OriginalPages({ reading }: { reading: Pick<PaperReading, "originalPages"> | null | undefined }) {
  const [open, setOpen] = useState(false);
  const pages = reading?.originalPages;
  useEffect(() => {
    const sync = () => { if (window.location.hash === `#${ORIGINAL_PAGES_ID}`) setOpen(true); };
    sync();
    window.addEventListener("hashchange", sync);
    return () => window.removeEventListener("hashchange", sync);
  }, []);
  useEffect(() => {
    if (!open) return;
    const onKey = (event: KeyboardEvent) => { if (event.key === "Escape") setOpen(false); };
    window.addEventListener("keydown", onKey);
    return () => window.removeEventListener("keydown", onKey);
  }, [open]);
  if (!pages || pages.pageCount < 1) return null;
  const close = () => {
    setOpen(false);
    if (window.location.hash === `#${ORIGINAL_PAGES_ID}`) history.replaceState(null, "", window.location.pathname + window.location.search);
  };
  return (
    <>
      <button type="button" className="reader-book-mode reader-original-pages-toggle" aria-expanded={open} aria-controls={ORIGINAL_PAGES_ID} onClick={() => (open ? close() : setOpen(true))}>
        Original pages
      </button>
      {open && <OriginalPagesPanel paperId={pages.paperId} pageCount={pages.pageCount} onClose={close} />}
    </>
  );
}
