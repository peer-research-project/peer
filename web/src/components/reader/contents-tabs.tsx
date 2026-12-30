"use client";

// The three tabs of the contents pane: "Contents" (the map), "bookmark" (the owner, 2026-12-29: "在左侧的目录里加一个tab，名字就是bookmark"), as a PDF reader's sidebar has them, and
// "notes" (the same day: "I want you to add the third subsection, which is notes"). All panels stay mounted, so the map keeps what the reader folded in it while another is on show.

import { useId, useState, type KeyboardEvent, type ReactNode } from "react";
import { cn } from "@/lib/cn";
import { BOOKMARKS, MAP, NOTE_LIST } from "./copy";

const NAMES = ["contents", "bookmarks", "notes"] as const;
type ContentsTab = (typeof NAMES)[number];
const LABELS: Record<ContentsTab, string> = { contents: MAP.heading, bookmarks: BOOKMARKS.tab, notes: NOTE_LIST.tab };

export function ContentsTabs(panels: Record<ContentsTab, ReactNode>) {
  const [tab, setTab] = useState<ContentsTab>("contents");
  const id = useId();
  const onKeyDown = (event: KeyboardEvent<HTMLDivElement>) => {
    const beside = (by: number) => NAMES[(NAMES.indexOf(tab) + by + NAMES.length) % NAMES.length];
    const next = { ArrowRight: beside(1), ArrowLeft: beside(-1), Home: NAMES[0], End: NAMES[NAMES.length - 1] }[event.key];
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
      {NAMES.map((name) => <div key={name} role="tabpanel" id={`${id}-panel-${name}`} aria-labelledby={`${id}-tab-${name}`} hidden={tab !== name}>{panels[name]}</div>)}
    </div>
  );
}
