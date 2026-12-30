"use client";

// Mathematics on the reading page.
//
// The extractors keep every formula's TeX, marked (`lib/text/math`); these
// two draw it. KaTeX is available on the first render so formulas do not
// briefly appear as source code while a separate module is loading.
//
//   MathText   a paragraph with formulas in it — the abstract, a quote, a
//              line of the paper — prose in the reading face, formulas inline
//   Equation   a display equation, on a line of its own: the mathematics
//              centred, the paper's number for it at the right, and its TeX a
//              click away for a note or a draft

import { useEffect, useRef, useState, type ReactNode } from "react";
import katex from "katex";
import "katex/dist/katex.min.css";
import "./math-reading.css";
import type { ReadingEquation } from "@/lib/papers/reading";
import { splitMathAt } from "@/lib/text/math";
import { citationRanges, firstKeyword } from "./keyword-emphasis";
import { FigureMention, type FigureMentionLink } from "./figure-mention";
import { IconCheck, IconCopy } from "@/components/icons";
import { equationName, fetchEquationPicture, isTextOnlyEquation, TEX_TEXT, textLayerLabel } from "./equation-picture";
import { useAnchorPresent } from "./reading-quality";
import { ORIGINAL_PAGES_ANCHOR, ORIGINAL_PAGES_LINK } from "@/lib/papers/reading-quality";

/** Some sources wrap the TeX in delimiters even when the whole field is math. */
export function normalizeEquationTex(tex: string): string {
  let value = tex.trim();
  if (value.startsWith("$$") && value.endsWith("$$")) value = value.slice(2, -2).trim();
  else if ((value.startsWith("\\(") && value.endsWith("\\)")) || (value.startsWith("\\[") && value.endsWith("\\]"))) value = value.slice(2, -2).trim();
  else if (value.startsWith("$") && value.endsWith("$")) value = value.slice(1, -1).trim();

  // LaTeXML preserves standard LaTeX constructs that KaTeX does not accept
  // verbatim. Convert equivalent presentation syntax without changing math.
  value = value.replace(/\\mbox(?=\s*\{)/g, "\\text");
  value = value.replace(/\\text\{\s*(\\(?:times|cdot|pm|mp|div|leq|geq|neq|,|;|!|quad|qquad))\s*\}/g, "$1");
  value = value.replace(/\\color\[(rgb|RGB)\]\{\s*([\d.]+)\s*,\s*([\d.]+)\s*,\s*([\d.]+)\s*\}/g, (original, model: string, red: string, green: string, blue: string) => {
    const numbers = [red, green, blue].map(Number);
    const max = model === "rgb" ? 1 : 255;
    if (numbers.some((n) => !Number.isFinite(n) || n < 0 || n > max)) return original;
    const color = numbers.map((n) => Math.round(n * 255 / max).toString(16).padStart(2, "0")).join("");
    return `\\color{#${color}}`;
  });
  return value;
}

/** Keep single symbols in the sentence, but set substantive equations apart. */
export function isSubstantiveEquation(tex: string): boolean {
  const value = normalizeEquationTex(tex).trim();
  return value.length >= 8 && (/=/.test(value) || /\\(?:frac|dfrac|tfrac|sum|prod|int|iint|iiint)\b/.test(value));
}

function render(tex: string, display: boolean): ReactNode {
  const html = katex.renderToString(normalizeEquationTex(tex), {
    displayMode: display,
    throwOnError: false,
    // A formula the parser refuses is shown as its TeX, in the mono, in the
    // text colour — not in KaTeX's red.
    errorColor: "var(--color-text-muted)",
    strict: "ignore",
    output: "htmlAndMathml",
  });
  // KaTeX's HTML is built from the TeX by KaTeX, with every character
  // escaped; nothing from the page reaches it unparsed.
  return <span className={display ? "block" : undefined} dangerouslySetInnerHTML={{ __html: html }} />;
}

function InlineEquation({ tex }: { tex: string }) {
  const formula = useRef<HTMLSpanElement>(null);
  const [status, setStatus] = useState("");
  const [copying, setCopying] = useState(false);
  useEffect(() => {
    if (!status) return;
    const timer = window.setTimeout(() => setStatus(""), 2500);
    return () => window.clearTimeout(timer);
  }, [status]);
  const copyText = async () => {
    try { await navigator.clipboard.writeText(tex); setStatus("TeX copied"); }
    catch { setStatus("Could not copy"); }
  };
  const copyImage = async () => {
    if (!formula.current || copying) return;
    setCopying(true);
    try {
      if (!navigator.clipboard?.write || typeof ClipboardItem === "undefined") throw new Error("Clipboard unavailable");
      const element = formula.current;
      const image = import("./equation-image").then(({ equationPng }) => equationPng(element));
      await navigator.clipboard.write([new ClipboardItem({ "image/png": image })]);
      setStatus("Image copied");
    } catch { setStatus("Could not copy image"); }
    finally { setCopying(false); }
  };
  return <span className="reader-inline-math reader-inline-equation">
    <span ref={formula} className="reader-inline-formula">{render(tex, false)}</span>
    <span className="reader-inline-equation-actions">
      <button type="button" onClick={copyText}><IconCopy size={14} /> Copy TeX</button>
      <button type="button" onClick={copyImage} disabled={copying}>{copying ? "Copying…" : "Copy image"}</button>
      <span role="status" aria-live="polite">{status}</span>
    </span>
  </span>;
}

/** `value` from `from` to `to`, the figures it names (`figures`, by their place in `value`) as links; of a name that is cut there, its part. */
function named(value: string, from: number, to: number, figures: readonly FigureMentionLink[]): ReactNode {
  const parts: ReactNode[] = [];
  let cursor = from;
  for (const link of figures) {
    const start = Math.max(from, link.start);
    const end = Math.min(to, link.end);
    if (start >= end) continue;
    if (start > cursor) parts.push(value.slice(cursor, start));
    parts.push(<FigureMention key={start} target={link.figure}>{value.slice(start, end)}</FigureMention>);
    cursor = end;
  }
  if (parts.length === 0) return value.slice(from, to);
  if (cursor < to) parts.push(value.slice(cursor, to));
  return <>{parts}</>;
}

/** A paragraph as the reader should see it: its prose, and its formulas
 *  drawn where they stand. Prose with no formula costs one comparison.
 *  `figures`: the figures it names, by their place in `text` (`figure-mentions.ts`). */
export function MathText({ text, keywords, citations = false, figures = [] }: { text: string; keywords?: readonly string[]; citations?: boolean; figures?: readonly FigureMentionLink[] }) {
  const runs = splitMathAt(text);
  const emphasis = keywords?.length ? firstKeyword(runs, keywords) : null;
  const references = citations ? runs.map((run) => run.kind === "text" ? citationRanges(run.value) : []) : [];
  if (!emphasis && figures.length === 0 && !references.some((items) => items.length) && runs.length === 1 && runs[0].kind === "text") return <>{text}</>;
  return (
    <>
      {runs.map((run, i) => {
        if (run.kind === "text") {
          const highlights: Array<{ start: number; end: number; kind: "citation" | "keyword" }> = (references[i] ?? []).map((range) => ({ ...range, kind: "citation" as const }));
          const mine = figures.map((link) => ({ ...link, start: link.start - run.at, end: link.end - run.at }));
          if (emphasis?.run === i && !highlights.some((range) => emphasis.start < range.end && emphasis.end > range.start)) {
            highlights.push({ start: emphasis.start, end: emphasis.end, kind: "keyword" });
          }
          highlights.sort((a, b) => a.start - b.start);
          let cursor = 0;
          return <span key={i}>{highlights.map((item) => {
            const before = named(run.value, cursor, item.start, mine);
            const value = named(run.value, item.start, item.end, mine);
            cursor = item.end;
            return <span key={item.start}>{before}{item.kind === "keyword" ? <strong className="reader-keyword">{value}</strong> : <span className="reader-citation">{value}</span>}</span>;
          })}{named(run.value, cursor, run.value.length, mine)}</span>;
        }
        return isSubstantiveEquation(run.value) ? (
          <InlineEquation key={i} tex={run.value} />
        ) : (
          <span key={i} className="reader-inline-math">{render(run.value, false)}</span>
        );
      })}
    </>
  );
}

/** The view of a PDF equation drawn from its page: the picture is the equation. If the picture is not there the
 *  view says so in words and never puts the PDF's text in its place; the text, when it shows no sign of being
 *  garbled, is a collapsed "Text layer" for copying and searching. Presentational, so it is tested as markup. */
export function PictureEquationView({
  equation,
  failed,
  status,
  copying,
  onFail,
  onCopyText,
  onCopyImage,
  originalPages = false,
}: {
  equation: ReadingEquation;
  failed: boolean;
  /** Ruling 19 (round 4): the paper offers "Original pages"; the missing-picture line points to them. */
  originalPages?: boolean;
  status: string;
  copying: boolean;
  onFail: () => void;
  onCopyText: () => void;
  onCopyImage: () => void;
}) {
  const name = equationName(equation);
  const layer = textLayerLabel(equation);
  return (
    <div className="reader-equation reader-equation-picture" data-equation-picture={failed ? "failed" : "shown"}>
      <div className="reader-equation-toolbar">
        <span className="reader-equation-number">{equation.number || "Formula"}</span>
        <div className="reader-equation-actions">
          {layer && <button type="button" onClick={onCopyText} title="Copy the text layer"><IconCopy size={15} /> Copy text</button>}
          {!failed && (
            <button type="button" onClick={onCopyImage} disabled={copying}>
              <svg aria-hidden="true" width="15" height="15" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="1.8" strokeLinecap="round" strokeLinejoin="round"><rect x="3" y="3" width="18" height="18" rx="3"/><circle cx="8" cy="8" r="1.5"/><path d="m4 17 5-5 4 4 2-2 5 5"/></svg>
              {copying ? "Copying…" : "Copy image"}
            </button>
          )}
        </div>
      </div>
      <div className="reader-equation-scroll" role="region" aria-label={`${name}, scroll horizontally if needed`} tabIndex={0}>
        {failed ? (
          <p className="reader-equation-missing">
            {name}: picture not available
            {originalPages && (
              <>
                {" "}
                <a href={`#${ORIGINAL_PAGES_ANCHOR}`} className="underline underline-offset-2">{ORIGINAL_PAGES_LINK}</a>
              </>
            )}
          </p>
        ) : (
          // eslint-disable-next-line @next/next/no-img-element -- an owner-only route's PNG, sized by itself
          <img className="reader-equation-image" src={equation.imageUrl} alt={name} loading="lazy" decoding="async" onError={onFail} />
        )}
      </div>
      {layer && (
        <details className="reader-equation-textlayer">
          <summary>{layer}</summary>
          <code className="reader-equation-plain">{equation.text}</code>
        </details>
      )}
      <span className="reader-equation-status" role="status" aria-live="polite">{status && <>{!status.startsWith("Could not") && <IconCheck size={13} />}{status}</>}</span>
    </div>
  );
}

function PictureEquation({ equation }: { equation: ReadingEquation }) {
  // Ruling 19 (round 4): a PDF equation with no box has no picture to wait for; it starts as "picture not available".
  const [failed, setFailed] = useState(!equation.imageUrl);
  const originalPages = useAnchorPresent(ORIGINAL_PAGES_ANCHOR);
  const [status, setStatus] = useState("");
  const [copying, setCopying] = useState(false);
  useEffect(() => {
    if (!status) return;
    const timer = window.setTimeout(() => setStatus(""), 2500);
    return () => window.clearTimeout(timer);
  }, [status]);
  const copyText = async () => {
    if (!equation.text) return;
    try { await navigator.clipboard.writeText(equation.text); setStatus("Text layer copied"); }
    catch { setStatus("Could not copy. Check clipboard access."); }
  };
  const copyImage = async () => {
    if (!equation.imageUrl || copying) return;
    setCopying(true);
    try {
      if (!navigator.clipboard?.write || typeof ClipboardItem === "undefined") throw new Error("Clipboard unavailable");
      // The copied picture is the crop from the page, not the PDF's text drawn onto a canvas.
      await navigator.clipboard.write([new ClipboardItem({ "image/png": fetchEquationPicture(equation.imageUrl) })]);
      setStatus("Image copied");
    } catch {
      setStatus("Could not copy image.");
    } finally {
      setCopying(false);
    }
  };
  return <PictureEquationView equation={equation} failed={failed} status={status} copying={copying} onFail={() => setFailed(true)} onCopyText={copyText} onCopyImage={copyImage} originalPages={originalPages} />;
}

export function Equation({ equation }: { equation: ReadingEquation }) {
  // A PDF equation with a place on its page is its picture; TeX from an HTML paper is drawn as before.
  if (equation.imageUrl && !equation.latex) return <PictureEquation equation={equation} />;
  // Ruling 19 (round 4): a PDF equation with no box never draws its (possibly garbled) text as the equation.
  if (isTextOnlyEquation(equation)) return <PictureEquation equation={equation} />;
  return <TextEquation equation={equation} />;
}

function TextEquation({ equation }: { equation: ReadingEquation }) {
  const [status, setStatus] = useState("");
  const [copying, setCopying] = useState(false);
  const formula = useRef<HTMLDivElement>(null);
  const tex = equation.latex || (equation.text && TEX_TEXT.test(equation.text) ? equation.text : undefined);
  const source = tex || equation.text;

  useEffect(() => {
    if (!status) return;
    const timer = window.setTimeout(() => setStatus(""), 2500);
    return () => window.clearTimeout(timer);
  }, [status]);

  const copyText = async () => {
    if (!source) return;
    try {
      await navigator.clipboard.writeText(source);
      setStatus(tex ? "TeX copied" : "Formula copied");
    } catch {
      setStatus("Could not copy. Check clipboard access.");
    }
  };

  const copyImage = async () => {
    if (!formula.current || copying) return;
    setCopying(true);
    try {
      if (!navigator.clipboard?.write || typeof ClipboardItem === "undefined") throw new Error("Clipboard unavailable");
      const element = formula.current;
      // Start clipboard access during the click; image rendering can finish asynchronously.
      const image = import("./equation-image").then(({ equationPng }) => equationPng(element));
      await navigator.clipboard.write([new ClipboardItem({ "image/png": image })]);
      setStatus("Image copied");
    } catch {
      setStatus("Could not copy image. Try copying the formula.");
    } finally {
      setCopying(false);
    }
  };

  return (
    <div className="reader-equation">
      <div className="reader-equation-toolbar">
        <span className="reader-equation-number">{equation.number || "Formula"}</span>
        <div className="reader-equation-actions">
          {source && <button type="button" onClick={copyText} title={tex ? "Copy TeX" : "Copy formula"}>
            <IconCopy size={15} /> {tex ? "Copy TeX" : "Copy"}
          </button>}
          <button type="button" onClick={copyImage} disabled={copying}>
            <svg aria-hidden="true" width="15" height="15" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="1.8" strokeLinecap="round" strokeLinejoin="round"><rect x="3" y="3" width="18" height="18" rx="3"/><circle cx="8" cy="8" r="1.5"/><path d="m4 17 5-5 4 4 2-2 5 5"/></svg>
            {copying ? "Copying…" : "Copy image"}
          </button>
        </div>
      </div>
      <div className="reader-equation-scroll" role="region" aria-label="Formula, scroll horizontally if needed" tabIndex={0}>
        <div className="reader-equation-formula" ref={formula}>
        {tex ? (
          render(tex, true)
        ) : (
          <code className="reader-equation-plain">{equation.text}</code>
        )}
        </div>
      </div>
      <span className="reader-equation-status" role="status" aria-live="polite">{status && <>{!status.startsWith("Could not") && <IconCheck size={13} />}{status}</>}</span>
    </div>
  );
}
