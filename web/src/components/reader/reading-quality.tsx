"use client";

// M7 / E3: the scan notice and the one quiet line about how well the PDF could be read, under the paper's access
// details. Both are honest and small; a clean paper shows neither.

import { useEffect, useState } from "react";
import {
  isScannedCopy,
  ORIGINAL_PAGES_ANCHOR,
  ORIGINAL_PAGES_LINK,
  readingQualityLine,
  scanNotice,
  type QualityInput,
} from "@/lib/papers/reading-quality";

/** Whether the page holds the "Original pages" view to link to (another control draws it; until it does, no link). */
export function useAnchorPresent(id: string): boolean {
  const [present, setPresent] = useState(false);
  useEffect(() => {
    const check = () => setPresent(document.getElementById(id) !== null);
    check();
    const observer = new MutationObserver(check);
    observer.observe(document.body, { childList: true, subtree: true });
    return () => observer.disconnect();
  }, [id]);
  return present;
}

export function ReadingQuality({ reading }: { reading: QualityInput | null | undefined }) {
  const scanned = isScannedCopy(reading);
  const line = readingQualityLine(reading);
  const linkable = useAnchorPresent(ORIGINAL_PAGES_ANCHOR);
  if (!scanned && !line) return null;
  const notice = scanNotice(reading, linkable);
  // Ruling 17: when the notice itself says "see Original pages", that phrase is the link; otherwise the link follows.
  const inline = linkable && notice.includes(`; see ${ORIGINAL_PAGES_LINK}`);
  const [head] = inline ? notice.split(ORIGINAL_PAGES_LINK) : [notice];
  return (
    <div data-reading-quality="" className="mt-3 space-y-1">
      {scanned && (
        <p data-scan-notice="" className="max-w-[60ch] text-body-sm leading-relaxed text-text-muted">
          {inline ? head : notice}
          {inline && (
            <>
              <a href={`#${ORIGINAL_PAGES_ANCHOR}`} className="underline underline-offset-2">
                {ORIGINAL_PAGES_LINK}
              </a>
              .
            </>
          )}
          {linkable && !inline && (
            <>
              {" "}
              <a href={`#${ORIGINAL_PAGES_ANCHOR}`} className="underline underline-offset-2">
                {ORIGINAL_PAGES_LINK}
              </a>
            </>
          )}
        </p>
      )}
      {line && (
        <p data-reading-quality-line="" className="font-mono text-caption text-text-faint">
          {line}
        </p>
      )}
    </div>
  );
}
