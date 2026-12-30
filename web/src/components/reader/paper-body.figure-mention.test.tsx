import { createElement } from "react";
import { renderToStaticMarkup } from "react-dom/server";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import type { ExtractedDocument } from "@/lib/papers/html-text";
import { buildReading } from "@/lib/papers/reading";
import type { FullTextResult } from "@/lib/papers/full-text";
import { el, textNodesOf, type TextDomNode } from "@/test-support/fake-text-dom";
import type { Paper } from "@/types";

// The owner, 2026-12-29: "在文中提到的任何figure（不包括不在pdf里面的supply info的）可以被点击然后那个对应的figure的enlarge就会在右边的panel呈现", as a link on the enlarging there is.
// Which words name a figure is `figure-mentions.test.ts`'s; here, that the body draws them as links, that a press is a press on the small figure, and that the words are
// still the sentence's. No DOM: the handlers are read off the elements as React is handed them, as in `paper-body.figure-open.test.tsx`. Every text is invented.

type Props = Record<string, unknown>;
const spy = vi.hoisted(() => ({ made: [] as Array<{ type: unknown; props: Record<string, unknown> }> }));
vi.mock("react/jsx-dev-runtime", async (importOriginal) => {
  const actual = await importOriginal<typeof import("react/jsx-dev-runtime")>();
  return { ...actual, jsxDEV: (type: unknown, props: Props, ...rest: unknown[]) => (spy.made.push({ type, props }), (actual.jsxDEV as (...args: unknown[]) => unknown)(type, props, ...rest)) };
});
vi.mock("react/jsx-runtime", async (importOriginal) => {
  const actual = await importOriginal<typeof import("react/jsx-runtime")>();
  const wrap = (make: (...args: unknown[]) => unknown) => (type: unknown, props: Props, ...rest: unknown[]) => (spy.made.push({ type, props }), make(type, props, ...rest));
  return { ...actual, jsx: wrap(actual.jsx as (...args: unknown[]) => unknown), jsxs: wrap(actual.jsxs as (...args: unknown[]) => unknown) };
});

import type { NoteAnchorMap } from "@/lib/notes/blocks";
import { drawableSegments } from "@/lib/notes/selection-segments";
import { closeFigure, getOpenFigure } from "@/lib/reader/figure-viewer";
import { useWindows } from "@/lib/reader/windows";
import { MathText } from "./math";
import { PaperBody, highlightClickOf } from "./paper-body";

const paper: Paper = {
  id: "openalex:W1", title: "Slow creep", authors: [], relevanceReason: "", venue: "", source: "other",
  summaryIntro: "", summaryExperimentKeywords: [], summaryResultDiscussion: "", isSaved: false,
};
const PARAGRAPHS = [
  "Figure 1 shows the rate.",
  "Slow creep in Fig. 12a (and Figs. 1 and 2; Smith et al., 2020) is not Fig. 3 or Fig. S1.",
  "Where ⟦\\text{Fig. 1}⟧ holds, Fig. 2 does.",
];
const doc: ExtractedDocument = {
  source: "pdf",
  pageCount: 4,
  figureCaptions: [
    { ordinal: 1, label: "Figure 1", caption: "Creep, as Fig. 1 was read; compare Fig. 2.", page: 1, width: 1400, height: 900 },
    { ordinal: 2, label: "Figure 2", caption: "Creep against grain size.", page: 2 },
    { ordinal: 3, label: "Figure 3", caption: "A sketch of the specimen." },
    { ordinal: 4, label: "Figure 12", caption: "The rig.", page: 4 },
    { ordinal: 5, label: "Table 1", caption: "Runs.", table: { rows: [{ cells: [{ text: "see Fig. 2", header: false }] }] } } as never,
  ],
  sections: [
    { id: "s0", heading: "Abstract", canonical: "abstract", text: "Not in the body." },
    { id: "s1", heading: "1 The runs of Fig. 2", canonical: "introduction", text: PARAGRAPHS.join("\n\n"), page: 1 },
  ],
};
const fullText: FullTextResult = { status: "ok", attempts: [], doc, sourceLink: { url: "https://example.org/p.pdf", kind: "pdf", label: "doi", rank: 1 } };
const reading = buildReading(paper, fullText, new Date("2026-12-29T00:00:00.000Z"));

const render = (props: { noteAnchors?: NoteAnchorMap; keywords?: string[] } = {}) => {
  spy.made.length = 0;
  return renderToStaticMarkup(createElement(PaperBody, { reading, title: paper.title, ...props }));
};
const MENTION = /<span role="button" tabindex="0" data-figure-mention="" aria-expanded="(\w+)" title="Open ([^"]*)" class="reader-figure-mention">(.*?)<\/span>/gi;
const mentions = (html: string) => [...html.matchAll(MENTION)].map((m) => `${m[3]} → ${m[2]}`);
const blockOf = (html: string, tag: RegExp) => [...html.matchAll(tag)].map((m) => m[0]);
const paragraphs = (html: string) => blockOf(html, /<p>.*?<\/p>/g);
const words = (html: string) => html.replace(/<[^>]*>/g, "");
/** The handlers of the first link with these words. */
const linkOf = (said: string) => {
  render();
  return spy.made.find(({ type, props }) => type === "span" && "data-figure-mention" in props && props.children === said)!.props as { onClick: (event: unknown) => void; onKeyDown: (event: unknown) => void };
};

let selection: { isCollapsed: boolean; containsNode?: () => boolean } | null = null;
let pictures: Record<string, { naturalWidth: number; naturalHeight: number }> = {};
beforeEach(() => {
  closeFigure();
  useWindows.setState({ windows: [], clock: 0 });
  selection = { isCollapsed: true };
  pictures = {};
  vi.stubGlobal("window", { getSelection: () => selection });
  vi.stubGlobal("document", { getElementById: (id: string) => ({ querySelector: () => pictures[id] ?? null }) });
});
afterEach(() => {
  closeFigure();
  vi.unstubAllGlobals();
});

describe("a figure's name in the paper", () => {
  it("is a link where the paper has the figure's picture, and text where it has not", () => {
    const [first, second, third] = paragraphs(render());
    expect(mentions(first)).toEqual(["Figure 1 → Figure 1"]);
    expect(mentions(second)).toEqual(["Fig. 12a → Figure 12", "Figs. 1 → Figure 1", "2 → Figure 2"]);
    expect(mentions(third)).toEqual(["Fig. 2 → Figure 2"]);
    expect(first).toBe('<p><span><span role="button" tabindex="0" data-figure-mention="" aria-expanded="false" title="Open Figure 1" class="reader-figure-mention">Figure 1</span> shows the rate.</span></p>');
  });

  it("changes no word of the paper, nor its references and keywords", () => {
    const html = render({ keywords: ["Slow creep"] });
    expect(paragraphs(html).slice(0, 2).map(words)).toEqual(PARAGRAPHS.slice(0, 2));
    expect(paragraphs(html)[1]).toContain('<strong class="reader-keyword">Slow creep</strong>');
    expect(paragraphs(html)[1]).toMatch(/<span class="reader-citation">\(and <span role="button".*>2<\/span>; Smith et al\., 2020\)<\/span>/);
    // A keyword with a figure's name in it.
    expect(paragraphs(render({ keywords: ["Figure 1 shows"] }))[0]).toMatch(/<strong class="reader-keyword"><span role="button"[^>]*>Figure 1<\/span> shows<\/strong>/);
  });

  it("is one in a heading, a caption and a table too; a caption does not lead to its own figure", () => {
    const html = render();
    expect(mentions(blockOf(html, /<h3.*?<\/h3>/g)[0])).toEqual(["Fig. 2 → Figure 2"]);
    expect(mentions(blockOf(html, /<td.*?<\/td>/g)[0])).toEqual(["Fig. 2 → Figure 2"]);
    const captions = blockOf(html, /<figcaption.*?<\/figcaption>/g);
    expect(captions.map(mentions)).toEqual([["Fig. 2 → Figure 2"], [], [], [], []].slice(0, captions.length));
    expect(words(captions[0])).toBe("Figure 1 · Creep, as Fig. 1 was read; compare Fig. 2.");
  });

  it("is one only in the paper's own words", () => {
    expect(renderToStaticMarkup(createElement(MathText, { text: "Figure 1 shows the rate." }))).toBe("Figure 1 shows the rate.");
  });

  it("is read in the whole sentence: a highlight that cuts it in two leaves it the same figure", () => {
    const at = PARAGRAPHS[1].indexOf("Fig. 12a");
    const quote = PARAGRAPHS[1].slice(0, at + "Fig. 1".length);
    const id = /<div id="(paper-section-\d+-p1)"/.exec(render())![1];
    const spot = { id: "h1", n: 1, colour: "yellow", quote, start: 0, end: quote.length } as never;
    const html = render({ noteAnchors: { [id]: [spot] } });
    expect(html).toContain("data-highlight");
    expect(mentions(paragraphs(html)[1]).slice(0, 2)).toEqual(["Fig. 1 → Figure 12", "2a → Figure 12"]);
    expect(words(paragraphs(html)[1])).toBe(PARAGRAPHS[1]);
    const caption = /<figure id="([^"]*)"/.exec(render())![1];
    const own = render({ noteAnchors: { [caption]: [{ id: "h2", n: 1, colour: "yellow", quote: "Creep", start: 11, end: 16 } as never] } });
    expect(mentions(blockOf(own, /<figcaption.*?<\/figcaption>/g)[0])).toEqual(["Fig. 2 → Figure 2"]);
  });
});

describe("a press on it", () => {
  const here = { currentTarget: {} };

  it("opens the very figure a press on the small one opens", () => {
    render();
    const small = spy.made.find(({ props }) => props["aria-label"] === "Open Figure 1 in the margin")!.props as { onClick: (event: unknown) => void };
    small.onClick({ currentTarget: { querySelector: () => null, getBoundingClientRect: () => ({ left: 1, top: 2, width: 3, height: 4 }) } });
    const bySmall = getOpenFigure();
    closeFigure();
    linkOf("Figure 1").onClick(here);
    expect(getOpenFigure()).toEqual({ ...bySmall, origin: null });
    expect(getOpenFigure()?.natural).toEqual({ width: 1400, height: 900 });
    linkOf("Fig. 12a").onClick(here);
    expect(getOpenFigure()).toMatchObject({ key: "Figure 12:4", label: "Figure 12", natural: null });
  });

  it("knows the size of the picture as it stands in the paper", () => {
    const id = [...render().matchAll(/<figure id="([^"]*)".*?<\/figure>/g)].find((m) => m[0].includes("Open Figure 12 in"))![1];
    pictures[id] = { naturalWidth: 640, naturalHeight: 480 };
    linkOf("Fig. 12a").onClick(here);
    expect(getOpenFigure()?.natural).toEqual({ width: 640, height: 480 });
  });

  it("shows on every link to that figure that it is open", () => {
    linkOf("Figure 1").onClick(here);
    const open = [...render().matchAll(MENTION)].filter((m) => m[1] === "true").map((m) => m[2]);
    expect(open).toEqual(["Figure 1", "Figure 1"]);
  });

  it("is none at the end of a drag over the words; a selection elsewhere is no hindrance", () => {
    selection = { isCollapsed: false, containsNode: () => true };
    linkOf("Figure 1").onClick(here);
    expect(getOpenFigure()).toBeNull();
    selection = { isCollapsed: false, containsNode: () => false };
    linkOf("Figure 1").onClick(here);
    expect(getOpenFigure()?.label).toBe("Figure 1");
  });

  it("can be made with Enter and Space, as a press on the words where they stand", () => {
    class Click { constructor(public type: string, public init: object) {} }
    vi.stubGlobal("MouseEvent", Click);
    const sent: Click[] = [];
    const preventDefault = vi.fn();
    const key = (name: string) => ({ key: name, preventDefault, currentTarget: { getClientRects: () => [{ left: 100, top: 40, width: 60, height: 20 }], dispatchEvent: (event: Click) => sent.push(event) } });
    const link = linkOf("Figure 1");
    for (const name of ["Tab", "a", "ArrowRight"]) link.onKeyDown(key(name));
    expect([sent.length, preventDefault.mock.calls.length]).toEqual([0, 0]);
    for (const name of ["Enter", " "]) link.onKeyDown(key(name));
    expect(sent).toEqual([1, 2].map(() => new Click("click", { bubbles: true, clientX: 130, clientY: 50 })));
    expect(preventDefault).toHaveBeenCalledTimes(2);
  });
});

describe("the words of the link are the sentence's", () => {
  const link = () => el("span", { role: "button", "data-figure-mention": "" }, "Figure 1");

  it("a press on it inside a highlight is the figure's, not the highlight's", () => {
    const inside = link();
    const mark = el("mark", { "data-highlight": "h1" }, "As ", inside, " shows");
    el("p", {}, mark);
    Object.assign(mark, { getClientRects: () => [{ left: 0, top: 0, right: 9, bottom: 9 }] });
    expect(highlightClickOf(inside, { isCollapsed: true })).toBeNull();
    expect(highlightClickOf(mark, { isCollapsed: true })?.id).toBe("h1");
  });

  it("a passage with a figure's name in it can be highlighted, one with a button cannot", () => {
    const pick = (middle: TextDomNode) => {
      const p = el("p", {}, "As ", middle, " shows.");
      const root = el("div", { id: "paper-body" }, el("div", { id: "paper-section-1-p0" }, p));
      const all = (n: TextDomNode): TextDomNode[] => [n, ...n.childNodes.flatMap(all)];
      const ownerDocument = {
        createTreeWalker: (from: TextDomNode, what: number) => {
          const left = all(from).slice(1).filter((n) => (what === 4) === (n.nodeType === 3));
          return { nextNode: () => left.shift() ?? null };
        },
      };
      for (const node of all(root)) Object.assign(node, { ownerDocument, isConnected: true, length: node.data?.length ?? 0 });
      const texts = textNodesOf(p);
      return drawableSegments({
        startContainer: texts[0], startOffset: 0, endContainer: texts[2], endOffset: 6, commonAncestorContainer: p, intersectsNode: () => true, comparePoint: () => 0,
      } as unknown as Range);
    };
    expect(pick(link()).segments.map((one) => one.quote)).toEqual(["As Figure 1 shows"]);
    expect(pick(el("span", { role: "button" }, "Figure 1")).segments).toEqual([]);
  });
});
