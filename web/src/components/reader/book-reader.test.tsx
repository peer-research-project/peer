import { readFileSync } from "node:fs";
import { renderToStaticMarkup } from "react-dom/server";
import { describe, expect, it, vi } from "vitest";

// A store draws its first state in a server render; the contents pane folded away is what opens Book view there.
const pane = vi.hoisted(() => ({ leftPinned: undefined as boolean | undefined }));
vi.mock("@/store/reader-panes", () => ({ useReaderPanesStore: (select: (state: typeof pane) => unknown) => select(pane) }));

import { BookReader, bookPageMetrics, bookSpreadOffset } from "./book-reader";
import { BOOKMARKS } from "./copy";

describe("book reading", () => {
  it("counts and clamps complete spreads, including the final partial spread", () => {
    expect(bookPageMetrics(1000, 1000, 0)).toEqual({ page: 1, pages: 1 });
    expect(bookPageMetrics(1000, 2064, 1064)).toEqual({ page: 2, pages: 2 });
    expect(bookPageMetrics(1000, 1564, 564)).toEqual({ page: 2, pages: 2 });
    expect(bookPageMetrics(500, 1020, 520, 20)).toEqual({ page: 2, pages: 2 });
    expect(bookPageMetrics(0, 0, 0)).toEqual({ page: 1, pages: 1 });
  });

  it("aligns each spread, including a final spread with only one page", () => {
    const width = 1000, gap = 64;
    const { pages } = bookPageMetrics(width, 1564, 0, gap);
    expect(pages).toBe(2);
    expect(bookSpreadOffset(width, gap, 1)).toBe(0);
    expect(bookSpreadOffset(width, gap, pages)).toBe(1064);
    // The spacer gives the last spread a full viewport, even with one page.
    expect(bookSpreadOffset(width, gap, pages) + width).toBe(2064);
  });

  it("offers book view whenever there is a paper, independently of screen width", () => {
    const desktop = renderToStaticMarkup(<BookReader available>Paper content</BookReader>);
    const narrow = renderToStaticMarkup(<BookReader available={false}>Paper content</BookReader>);
    expect(desktop).toContain('data-active="false"');
    expect(desktop).toContain("Book view");
    expect(desktop).toContain("Paper content");
    expect(narrow).not.toContain("Book view");
    expect(narrow).toContain("Paper content");
  });

  it("has its bookmark button right before the arrow that turns back a page, and only for a paper it can keep bookmarks of", () => {
    const names = (html: string) => [...html.matchAll(/<button[^>]*aria-label="([^"]*)"/g)].map((match) => match[1]);
    pane.leftPinned = false;
    const at = names(renderToStaticMarkup(<BookReader available paperId="p1">Paper content</BookReader>));
    expect(at[at.indexOf("Previous pages") - 1]).toBe(BOOKMARKS.add);
    expect(names(renderToStaticMarkup(<BookReader available>Paper content</BookReader>))).not.toContain(BOOKMARKS.add);
    pane.leftPinned = undefined;
  });

  it("keeps the lead figure out from under the pages, where it would stand on every spread", () => {
    const css = readFileSync(new URL("./book-reader.css", import.meta.url), "utf8");
    // Only while the book is open: one column and the Summary tab still end on the figure.
    expect(css).toMatch(/^\.reader-document:has\(\.reader-book\[data-active="true"\]\) \.reader-document-figure \{ display: none; \}/m);
    // The rule holds only while the layout draws the figure and the book inside one `.reader-document`.
    const layout = readFileSync(new URL("./reader-layout.tsx", import.meta.url), "utf8");
    expect(layout).toContain('className={p.spread ? "reader-document" : undefined}');
    expect(layout).toContain('<div className="reader-document-figure">{p.plate}</div>');
  });

  it("never turns a page from a wheel or trackpad", () => {
    const source = readFileSync(new URL("./book-reader.tsx", import.meta.url), "utf8");
    expect(source).not.toMatch(/["']wheel["']|onWheel|Scroll to turn/);
    // An `auto` box would still turn on a sideways trackpad swipe or Shift + wheel.
    const css = readFileSync(new URL("./book-reader.css", import.meta.url), "utf8");
    const pages = css.match(/^\.reader-book\[data-active="true"\] \.reader-book-pages \{[^}]*\}/m)?.[0];
    expect(pages).toContain("overflow-x: hidden;");
  });
});
