"use client";

// The two tabs of the contents pane: "Contents" (the map) and "bookmark" (the owner, 2026-12-29: "在左侧的目录里加一个tab，名字就是bookmark"), as a PDF reader's sidebar has them.
// Both panels stay mounted, so the map keeps what the reader folded in it while the other is on show.

import { useId, useState, type KeyboardEvent, type ReactNode } from "react";
import { cn } from "@/lib/cn";
import { BOOKMARKS, MAP } from "./copy";

const NAMES = ["contents", "bookmarks"] as const;
type ContentsTab = (typeof NAMES)[number];
const LABELS: Record<ContentsTab, string> = { contents: MAP.heading, bookmarks: BOOKMARKS.tab };

export function ContentsTabs({ contents, bookmarks }: { contents: ReactNode; bookmarks: ReactNode }) {
  const [tab, setTab] = useState<ContentsTab>("contents");
  const id = useId();
  const onKeyDown = (event: KeyboardEvent<HTMLDivElement>) => {
    const next = { ArrowRight: NAMES[1 - NAMES.indexOf(tab)], ArrowLeft: NAMES[1 - NAMES.indexOf(tab)], Home: NAMES[0], End: NAMES[1] }[event.key];
    if (!next) return;
    event.preventDefault();
    event.stopPropagation();
    setTab(next);
    document.getElementById(`${id}-tab-${next}`)?.focus();
  };
  return (
    <div className="reader-contents">
      <div role="tablist" aria-label={BOOKMARKS.strip} className="reader-contents-tabs" onKeyDown={onKeyDown}>
        {NAMES.map((name) => (
          <button key={name} type="button" role="tab" id={`${id}-tab-${name}`} aria-selected={tab === name} aria-controls={`${id}-panel-${name}`} tabIndex={tab === name ? 0 : -1}
            className={cn("reader-tab whitespace-nowrap", tab === name && "reader-tab-selected")} onClick={() => setTab(name)}>{LABELS[name]}</button>
        ))}
      </div>
      <div role="tabpanel" id={`${id}-panel-contents`} aria-labelledby={`${id}-tab-contents`} hidden={tab !== "contents"}>{contents}</div>
      <div role="tabpanel" id={`${id}-panel-bookmarks`} aria-labelledby={`${id}-tab-bookmarks`} hidden={tab !== "bookmarks"}>{bookmarks}</div>
    </div>
  );
}
