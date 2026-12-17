// The model report — what a reader's own key adds on top of the paper's words.
//
// Every claim on the wire is a `Claim`: one sentence of Peer's prose and one
// sentence of the paper's, copied character-for-character, that supports it.
// The sanitizer below only whitelists and caps; it fabricates nothing. A claim
// the model could not back with an `evidence` sentence is dropped here, and
// `evidence.ts` then drops every claim whose sentence is not actually in the
// text the model was given. Nothing unverified reaches the client, and absence
// is a typed omission the page names — never a placeholder sentence.
//
// The old fallback report ("Main result", "Key result 2", "Overview /
// Section N", "Connects to your stated focus on …") is gone on purpose: it
// relabelled abstract sentences as findings and invented fit reasons. The one
// report a reader gets without a model is `emptyReport`, and the page treats
// `noLlm` as "no model layer".

import type { Paper } from "@/types";
import { cleanDisplayText } from "@/lib/text/clean";

/**
 * One sentence of Peer's prose plus the verbatim sentence of the paper that
 * supports it. `evidenceWhere` is set by `verifyReportEvidence`: `"abstract"`
 * or the heading of the section the sentence was found in (numbering kept,
 * e.g. `"4.4 Results"`), so the page can attribute the quote.
 */
export interface Claim {
  text: string;
  evidence: string;
  evidenceWhere?: string;
  /** P2-02 (§1g.3): an answer's section — the id of the section that holds
   *  its evidence, set by `verifyReportEvidence` (absent for the abstract). */
  sectionId?: string;
  /** P2-02: that section's page, PDFs only. */
  page?: number;
}

/**
 * P2-02 (§1g.3): whether THIS paper answers one of the reader's questions.
 * `unverified` (P2-08b, §1g.21 (2)) is the verifier's alone: the model offered
 * answers and every one failed verbatim verification, so Peer can neither show
 * an answer nor say the paper does not address the question. A model that
 * sends it is read as `not_addressed` by the sanitizer.
 */
export type QuestionVerdict = "answered" | "partly" | "not_addressed" | "unverified";

/** A section to read for a question: one that answers it, or `background`
 *  needed to understand an answer though it does not mention the question. */
export interface ReadNextItem {
  sectionId: string;
  why: string;
  kind: "answer" | "background";
}

/** Pass 2's answer to one of the reader's questions. `question` is always the
 *  reader's own text (the server's, by index — never the model's echo). */
export interface QuestionAnswers {
  question: string;
  verdict: QuestionVerdict;
  /** ≤3, each carrying a verbatim sentence of the paper. */
  answers: Claim[];
  /** ≤4, each naming a section of the paper's body. */
  readNext: ReadNextItem[];
  /**
   * 1-B4-04: only with the verdict `unverified`, why nothing could be verified: `scan` — the PDF's text is an
   * OCR layer with reading errors, so quotes cannot be matched exactly; `text` — the text is clean, so the paper
   * may simply not say it in words the model could quote. Absent on a report cached before this field.
   */
  unverifiedReason?: "scan" | "text";
}

/** A term the reader needs for the answers: the paper's own definition
 *  (`evidence`, verified), or Peer's words (`peer: true`, no evidence). */
export interface PaperTerm {
  term: string;
  definition: string;
  evidence?: string;
  evidenceWhere?: string;
  sectionId?: string;
  page?: number;
  peer?: true;
}

export interface PaperReportKeyResult {
  title: string;
  detail: string;
  /** Required: one verbatim sentence from the abstract or the full text. */
  evidence: string;
  evidenceWhere?: string;
  /**
   * Restored from the pre-2026-09 report: one sentence on what is new about
   * THIS result against prior work. The line is Peer's prose, but since
   * R-BYOK-2 (2026-11-05) it is shown only with `noveltyEvidence`: a verbatim
   * sentence of the text the model read that itself states the novelty or the
   * comparison with prior work. `verifyReportEvidence` removes — and counts —
   * a novelty line without one; the result itself stays on its own evidence.
   */
  novelty?: string;
  /** R-BYOK-2: the sentence of the paper that states `novelty`; set only with it. */
  noveltyEvidence?: string;
  /** R-BYOK-2: where `noveltyEvidence` was found, set by `verifyReportEvidence`. */
  noveltyEvidenceWhere?: string;
  /**
   * Deep-report only: figure label this result should reference (e.g.
   * "Figure 3"), chosen by post-report figure binding. Null/absent when no
   * good figure match was found — UI shows no figure in that case.
   */
  figureLabel?: string | null;
  /**
   * Deep-report only: directly bound image URL chosen by figure-binding from
   * the candidate pool. When set, the UI renders this image directly without
   * a second `/api/figure` round-trip. May be a `data:image/...;base64,...`
   * URL (PDF-extracted) or a normal HTTP URL.
   */
  figureImageUrl?: string | null;
  /** Deep-report only: caption that goes with `figureImageUrl`. */
  figureCaption?: string | null;
  /** Deep-report only: source label for the bound figure. */
  figureSource?: string | null;
}

/** Report-generation depth used for the current response. */
export type PaperReportDepth = "deep" | "abstract" | "fallback";

/** What the model actually read: the abstract alone, or the full text. */
export type PaperReportBasis = "model-abstract" | "model-fulltext";

export interface PaperReportProvenance {
  basis: PaperReportBasis;
  /** Deep only: which extractor served the full text (`ExtractedDocument.source`). */
  sourceKind?: string;
  /** Deep only, PDFs only: pages the extractor saw. */
  pageCount?: number;
  /** Claims removed by `verifyReportEvidence` for lacking a verbatim sentence. */
  droppedClaims: number;
}

/** One major section of a review or survey, named as the paper names it. */
export interface PaperReportReviewSection {
  heading: string;
  summary: string;
}

export interface PaperReport {
  /** ≤3 sentences: Peer's skim, each carrying a sentence of the paper. */
  skim: Claim[];
  whatItProposes: {
    /** 2–3 sentences on the proposal or scope; the "Proposal" block. */
    summary: string;
    /** ≤4 concrete methods, each with evidence. */
    methods: Claim[];
    /**
     * S6 (2026-09): ≤2 short "new here" lines — the novelty, stated only
     * where it differs from `summary`. Folded into this one section along
     * with the old "What is new" block, which duplicated `summary`'s
     * content; Peer's reading. Since R-BYOK-2 (2026-11-05) a line is shown
     * only with a verbatim sentence of the text that states the novelty or
     * the comparison with prior work (`newHereClaims`); after
     * `verifyReportEvidence` this list is exactly those claims' `text`.
     */
    newHere?: string[];
    /**
     * R-BYOK-2: each `newHere` line (`text`, the same string) with the
     * paper's sentence that states it (`evidence`, verified, `evidenceWhere`
     * set). A line without such a claim is removed and counted.
     */
    newHereClaims?: Claim[];
    /**
     * Deep-report only: figure label promoted to the proposal area. Used when
     * a figure is reused by multiple result cards, or when the proposal itself
     * has a strong figure match.
     */
    figureLabel?: string | null;
    /** Deep-report only: directly bound image URL for the proposal section. */
    figureImageUrl?: string | null;
    figureCaption?: string | null;
    figureSource?: string | null;
  };
  resultsAndSignificance: {
    /** 2–3 sentences on the headline result; the pull quote over the results. */
    summary: string;
    /** ≤4 results, each with evidence. */
    keyResults: PaperReportKeyResult[];
  };
  /**
   * Restored, review and survey papers only: the body's major sections, in
   * the paper's own headings. Rendered as "Paper contents" in place of the
   * results block when present.
   */
  reviewContents?: { sections: PaperReportReviewSection[] };
  /**
   * S6 (2026-09): removed from every new report — deleted from both prompts,
   * the page and the Markdown export. Stays optional here only so a report
   * cached under an older wire shape still type-checks; nothing reads it.
   */
  whyItFitsYou?: { reasons: string[]; keywords: string[] };
  /** Deep only, ≤3: what the authors themselves state as limits. */
  limitations?: Claim[];
  /**
   * Only when the profile has a project. `basedOn` is the reader's project
   * text the relation was drawn against; ≤3 items, each with evidence.
   */
  relationToYourWork?: { basedOn: string; items: Claim[] };
  /** Deep only: one concrete experiment or check the reader could run next. */
  nextStep?: Claim | null;
  /**
   * P2-02 (§1g.3): only when the reader asked questions — one entry per
   * question, by the request's index. Absent otherwise (the
   * `relationToYourWork` pattern: never asked, never kept).
   */
  forYourQuestions?: QuestionAnswers[];
  /** P2-02: ≤8 terms the answers need; only with questions. */
  terms?: PaperTerm[];
  provenance: PaperReportProvenance;
  /** True when no model produced this report; the page shows no model layer. */
  noLlm?: boolean;
  /**
   * 2-B5-01: why the model could not finish, on an empty (`noLlm`) report from a model that was asked.
   * Absent on a report cached before this field, and wherever the cause is unknown: the page then says
   * only that the model could not finish.
   */
  failureReason?: ReportFailureReason;
  /** Which depth was used to produce this report. */
  depth?: PaperReportDepth;
  /** Set when deep was requested but failed (paywall / no PDF / no HTML). */
  paywallNotice?: string;
  /** Set on deep success: which source served the full text. */
  sourceKind?: string;
}

export interface PaperReportRequest {
  paper: Paper;
  contextHint?: string;
}

// ── Caps ─────────────────────────────────────────────────────────────
// Sizes the page lays out for; anything past them is cut, not summarised.

export const REPORT_CAPS = {
  skim: 3,
  skimChars: 300,
  methods: 4,
  keyResults: 4,
  limitations: 3,
  relationItems: 3,
  evidenceChars: 400,
  basedOnChars: 200,
  summaryChars: 600,
  claimChars: 600,
  novelty: 2, // bounds whatItProposes.newHere (S6 renamed the field; the cap name did not)
  noveltyChars: 320,
  // S6: whyItFitsYou is deleted from every new report. These four caps stay
  // only to bound sanitizePaperReport's legacy-cache branch below — do not
  // remove them while that branch reads a v5-shaped whyItFitsYou blob.
  fitReasons: 3,
  fitReasonChars: 320,
  fitKeywords: 8,
  fitKeywordChars: 40,
  reviewSections: 8,
  reviewHeadingChars: 120,
  reviewSummaryChars: 400,
  // P2-02 (§1g.3, D7): the answers to the reader's questions.
  questions: 5,
  answers: 3,
  answerChars: 360,
  readNext: 4,
  whyChars: 160,
  terms: 8,
  termChars: 60,
  definitionChars: 160,
} as const;

/**
 * Returns the display label for a review/survey paper, or null for regular
 * papers. Title only: the abstract and keywords of a normal paper say
 * "review" and "state-of-the-art" all the time ("we review prior work",
 * "state-of-the-art baselines"), and the old haystack test used to flip such
 * papers into the review branch of the report prompt.
 */
export function reviewPaperLabel(paper: Paper): "Review" | "Survey" | null {
  if (!/\b(review|survey|meta-analysis)\b/i.test(paper.title)) return null;
  return /\bsurvey\b/i.test(paper.title) ? "Survey" : "Review";
}

/**
 * 2-B5-01 (C4): why a model that was asked did not finish. `timeout`: it ran out of time (the provider's,
 * or the request's); `provider_error`: the provider answered with an error or nothing; `bad_reply`: it
 * answered in a form Peer could not read; `stream_error`: the report stream broke before a report arrived.
 */
export type ReportFailureReason = "timeout" | "provider_error" | "bad_reply" | "stream_error";
export const REPORT_FAILURE_REASONS: readonly ReportFailureReason[] = ["timeout", "provider_error", "bad_reply", "stream_error"];

/**
 * The report a reader gets when no model ran: nothing, typed. `basis` is a
 * required field of the wire shape and names the tier the empty report stands
 * in for (nothing beyond the abstract was read); `noLlm` is the truth the page
 * reads, and a `noLlm` report is neither cached nor rendered.
 */
export function emptyReport(depth: PaperReportDepth, failureReason?: ReportFailureReason): PaperReport {
  return {
    ...(failureReason ? { failureReason } : {}),
    skim: [],
    whatItProposes: { summary: "", methods: [] },
    resultsAndSignificance: { summary: "", keyResults: [] },
    provenance: { basis: "model-abstract", droppedClaims: 0 },
    noLlm: true,
    depth,
  };
}

// ── Sanitizer ────────────────────────────────────────────────────────

function isRecord(value: unknown): value is Record<string, unknown> {
  return typeof value === "object" && value !== null && !Array.isArray(value);
}

/** Cleaned display text, cut at `max` characters; "" when absent or not a string. */
function text(value: unknown, max: number): string {
  if (typeof value !== "string") return "";
  const cleaned = cleanDisplayText(value);
  return cleaned.length > max ? cleaned.slice(0, max).trim() : cleaned;
}

/**
 * A claim survives only with both a sentence of prose and a non-empty
 * evidence string. Missing evidence is not defaulted to "" and kept — the
 * claim is dropped, before verification ever sees it.
 */
function claim(value: unknown, maxChars: number = REPORT_CAPS.claimChars): Claim | null {
  if (!isRecord(value)) return null;
  const body = text(value.text, maxChars);
  const evidence = text(value.evidence, REPORT_CAPS.evidenceChars);
  if (!body || !evidence) return null;
  return { text: body, evidence };
}

function claims(value: unknown, max: number, maxChars: number = REPORT_CAPS.claimChars): Claim[] {
  if (!Array.isArray(value)) return [];
  const out: Claim[] = [];
  for (const item of value) {
    const c = claim(item, maxChars);
    if (!c) continue;
    out.push(c);
    if (out.length >= max) break;
  }
  return out;
}

/** Cleaned, non-empty strings, capped in count and length. */
function strings(value: unknown, max: number, maxChars: number): string[] {
  if (!Array.isArray(value)) return [];
  const out: string[] = [];
  for (const item of value) {
    const t = text(item, maxChars);
    if (!t) continue;
    out.push(t);
    if (out.length >= max) break;
  }
  return out;
}

function keyResult(value: unknown): PaperReportKeyResult | null {
  if (!isRecord(value)) return null;
  const title = text(value.title, 120);
  const detail = text(value.detail, REPORT_CAPS.claimChars);
  const evidence = text(value.evidence, REPORT_CAPS.evidenceChars);
  // No "Key result N" label is invented for a result the model left unnamed,
  // and no result without its receipt survives.
  if (!title || !detail || !evidence) return null;
  // R-BYOK-2: `novelty` and the sentence that states it (`noveltyEvidence`);
  // a model that nests them as `novelty: { text, evidence }` is read the same.
  // Carried through here, held to the text in `verifyReportEvidence`.
  const nested = isRecord(value.novelty) ? value.novelty : null;
  const novelty = text(nested ? nested.text : value.novelty, REPORT_CAPS.noveltyChars);
  const noveltyEvidence = text(nested ? nested.evidence : value.noveltyEvidence, REPORT_CAPS.evidenceChars);
  return {
    title,
    detail,
    evidence,
    ...(novelty ? { novelty, ...(noveltyEvidence ? { noveltyEvidence } : {}) } : {}),
    ...figureFields(value),
  };
}

/**
 * R-BYOK-2: the proposal's "new here" lines (≤2) and, for each line that came
 * with one, the sentence of the paper that states it. An item is a string
 * (no evidence; kept as a line so the verifier counts its drop) or a
 * `{ text, evidence }` object; `claims` may also be an already-shaped
 * report's `newHereClaims`, matched to a line by its text.
 */
function newHereLines(value: unknown, shaped: unknown): { lines: string[]; claims: Claim[] } {
  const lines: string[] = [];
  const claims: Claim[] = [];
  if (!Array.isArray(value)) return { lines, claims };
  const known = new Map<string, string>();
  if (Array.isArray(shaped)) {
    for (const item of shaped) {
      if (!isRecord(item)) continue;
      const line = text(item.text, REPORT_CAPS.noveltyChars);
      const evidence = text(item.evidence, REPORT_CAPS.evidenceChars);
      if (line && evidence && !known.has(line)) known.set(line, evidence);
    }
  }
  for (const item of value) {
    const line = text(isRecord(item) ? item.text : item, REPORT_CAPS.noveltyChars);
    if (!line) continue;
    lines.push(line);
    const evidence = isRecord(item) ? text(item.evidence, REPORT_CAPS.evidenceChars) : known.get(line) ?? "";
    if (evidence) claims.push({ text: line, evidence });
    if (lines.length >= REPORT_CAPS.novelty) break;
  }
  return { lines, claims };
}

function reviewSections(value: unknown): PaperReportReviewSection[] {
  const raw = isRecord(value) ? value.sections : undefined;
  if (!Array.isArray(raw)) return [];
  const out: PaperReportReviewSection[] = [];
  for (const item of raw) {
    if (!isRecord(item)) continue;
    const heading = text(item.heading, REPORT_CAPS.reviewHeadingChars);
    const summary = text(item.summary, REPORT_CAPS.reviewSummaryChars);
    if (!heading || !summary) continue;
    out.push({ heading, summary });
    if (out.length >= REPORT_CAPS.reviewSections) break;
  }
  return out;
}

/** An image the page may show as the paper's own: served over TLS, or rendered from its PDF. */
const FIGURE_URL = /^(https:\/\/\S+|data:image\/)/;

/**
 * Figure fields carry three states the UI distinguishes: a string (bound),
 * `null` (binding ran and found nothing) and absent (binding never ran).
 */
function figureFields(value: Record<string, unknown>): {
  figureLabel?: string | null;
  figureImageUrl?: string | null;
  figureCaption?: string | null;
  figureSource?: string | null;
} {
  const out: ReturnType<typeof figureFields> = {};
  if (typeof value.figureLabel === "string") {
    out.figureLabel = cleanDisplayText(value.figureLabel) || null;
  } else if (value.figureLabel === null) {
    out.figureLabel = null;
  }
  // figureImageUrl is allowed to be a data: URL (potentially long), so don't
  // run it through cleanDisplayText (which collapses whitespace and could
  // mangle base64). Only the two shapes the binder produces are kept — an
  // https URL from the pool or a PDF-rendered data image; anything else is a
  // string the model typed, and it is dropped rather than rendered as the
  // paper's figure.
  if (typeof value.figureImageUrl === "string" && FIGURE_URL.test(value.figureImageUrl)) {
    out.figureImageUrl = value.figureImageUrl;
  } else if (value.figureImageUrl === null) {
    out.figureImageUrl = null;
  }
  if (typeof value.figureCaption === "string") {
    out.figureCaption = cleanDisplayText(value.figureCaption) || null;
  } else if (value.figureCaption === null) {
    out.figureCaption = null;
  }
  if (typeof value.figureSource === "string") {
    out.figureSource = cleanDisplayText(value.figureSource) || null;
  } else if (value.figureSource === null) {
    out.figureSource = null;
  }
  return out;
}

/**
 * The report with no figure on it. A figure is bound by `figure-binding.ts`
 * from the paper's own caption pool, and only the deep path runs that; at
 * the abstract tier the sanitizer still carries the fields through (models
 * echo any key they have seen in a schema), so a URL the model typed would
 * reach the plate as the paper's figure. The abstract tier strips them all —
 * absent, the state that says binding never ran.
 */
export function withoutFigures(report: PaperReport): PaperReport {
  const proposes = { ...report.whatItProposes };
  delete proposes.figureLabel;
  delete proposes.figureImageUrl;
  delete proposes.figureCaption;
  delete proposes.figureSource;
  return {
    ...report,
    whatItProposes: proposes,
    resultsAndSignificance: {
      ...report.resultsAndSignificance,
      keyResults: report.resultsAndSignificance.keyResults.map((result) => {
        const bare = { ...result };
        delete bare.figureLabel;
        delete bare.figureImageUrl;
        delete bare.figureCaption;
        delete bare.figureSource;
        return bare;
      }),
    },
  };
}

// ── The answers to the reader's questions (P2-02, §1g.3) ───────────────

/** What the model may say; `unverified` is not among them (§1g.21 (2)). */
const VERDICTS: readonly QuestionVerdict[] = ["answered", "partly", "not_addressed"];
const READ_NEXT_KINDS: readonly ReadNextItem["kind"][] = ["answer", "background"];

/** A section id as the prompt gave it (`s3`, or an extractor's own). */
function sectionIdOf(value: unknown): string | undefined {
  return typeof value === "string" && /^[\w.:-]{1,60}$/.test(value.trim()) ? value.trim() : undefined;
}

function answerClaims(value: unknown): Claim[] {
  if (!Array.isArray(value)) return [];
  const out: Claim[] = [];
  for (const item of value) {
    const c = claim(item, REPORT_CAPS.answerChars);
    if (!c) continue;
    const sectionId = isRecord(item) ? sectionIdOf(item.sectionId) : undefined;
    out.push({ ...c, ...(sectionId ? { sectionId } : {}) });
    if (out.length >= REPORT_CAPS.answers) break;
  }
  return out;
}

/**
 * ≤4 rows, one per section (P2-08b, §1g.19 a — a section named twice drew twice
 * and broke React's keys): the first mention wins, except that an `answer` beats
 * a `background` for the same section and takes its place in the order. The cap
 * counts distinct sections.
 */
function readNextItems(value: unknown): ReadNextItem[] {
  if (!Array.isArray(value)) return [];
  // A Map keeps insertion order; `set` on an existing key keeps its position.
  const bySection = new Map<string, ReadNextItem>();
  for (const item of value) {
    if (!isRecord(item)) continue;
    const sectionId = sectionIdOf(item.sectionId);
    const why = text(item.why, REPORT_CAPS.whyChars);
    const kind = item.kind as ReadNextItem["kind"];
    if (!sectionId || !why || !READ_NEXT_KINDS.includes(kind)) continue;
    const seen = bySection.get(sectionId);
    if (!seen || (seen.kind === "background" && kind === "answer")) bySection.set(sectionId, { sectionId, why, kind });
  }
  return [...bySection.values()].slice(0, REPORT_CAPS.readNext);
}

/** A question as two texts are compared exactly: trimmed, whitespace
 *  collapsed, case folded (§1g.12). */
function questionText(value: unknown): string {
  return typeof value === "string" ? value.trim().replace(/\s+/g, " ").toLocaleLowerCase() : "";
}

/**
 * The close-match rule for a question the model copied back with small
 * changes. Two questions are close when their meaningful words overlap by a
 * Dice score (2 × shared ÷ (words in one + words in the other)) of at least
 * `min`, AND the asked question that scores best beats every other asked
 * question (with different text) by at least `margin`.
 *
 * Why these numbers. Wrong information is worse than missing information
 * here: an answer shown under the wrong question misleads, a missing one only
 * shows "The model did not answer this question." So the bar is high.
 * - `min` 0.7: about seven in ten meaningful words shared. A copy with one
 *   word swapped in a four-word question scores 0.75 and is kept; two words
 *   swapped scores 0.5 and is dropped.
 * - `margin` 0.1: the entry must be clearly nearer one asked question than
 *   any other — at least about one meaningful word nearer for a typical
 *   question of five to eight words. Two asked questions that differ by one
 *   word ("…at the fast rate?" / "…at the slow rate?") are told apart only by
 *   an entry that copied that word; an entry halfway between them is dropped.
 */
const CLOSE_QUESTION = { min: 0.7, margin: 0.1 } as const;

/** English function words: they say how a question is built, not what it asks.
 *  Wh-words and negations stay — "how many" and "how long", "is" and "is not"
 *  are different questions. */
const QUESTION_FILLER = new Set(
  (
    "a an the of in on at to for from by with about into onto as and or but if than then so " +
    "is are was were be been being am do does did done has have had can could will would shall should may might must " +
    "it its this that these those there their they them he she his her we our us you your i me my any some such"
  ).split(" "),
);

/** Scripts written without spaces between words (Chinese, Japanese, Korean):
 *  compared by pairs of neighbouring characters instead of by words. */
const UNSPACED = "\\p{Script=Han}\\p{Script=Hiragana}\\p{Script=Katakana}\\p{Script=Hangul}";
const UNSPACED_SCRIPT = new RegExp(`[${UNSPACED}]`, "u");
/** A run of letters split where it changes between spaced and unspaced scripts ("ai模型" → "ai", "模型"). */
const SCRIPT_PARTS = new RegExp(`[${UNSPACED}]+|[^${UNSPACED}]+`, "gu");

/** One word's rough stem, so "charge", "charged", "charging" and "charges"
 *  compare as one word. Crude on purpose: it only has to be the same for both
 *  sides of a comparison. */
function questionStem(word: string): string {
  if (word.length < 4) return word;
  const stem = word.replace(/(?:ing|ed|es|e|s)$/, "");
  return stem.length >= 3 ? stem : word;
}

/** The meaningful words of a question, for the close-match rule. A leading
 *  "1." or "Q2:" the model may have numbered its copy with is not a word. */
function questionTokens(value: string): Set<string> {
  const plain = value
    .normalize("NFKC")
    .toLocaleLowerCase()
    .replace(/^\s*(?:q(?:uestion)?\s*)?\d{1,2}\s*[.):：、-]\s*/u, "")
    .replace(/[^\p{L}\p{N}]+/gu, " ");
  const words: string[] = [];
  for (const run of plain.split(" ")) {
    if (!run) continue;
    for (const part of run.match(SCRIPT_PARTS) ?? []) {
      if (UNSPACED_SCRIPT.test(part)) {
        const chars = [...part];
        if (chars.length === 1) words.push(part);
        for (let i = 0; i + 1 < chars.length; i += 1) words.push(chars[i] + chars[i + 1]);
      } else {
        words.push(part);
      }
    }
  }
  const meaningful = words.filter((word) => !QUESTION_FILLER.has(word));
  // A question made only of function words ("Is it?") keeps them all.
  return new Set((meaningful.length > 0 ? meaningful : words).map(questionStem));
}

/** Dice score of two word sets: 1 is the same words, 0 is none shared. */
function questionCloseness(a: ReadonlySet<string>, b: ReadonlySet<string>): number {
  if (a.size === 0 || b.size === 0) return 0;
  let shared = 0;
  for (const word of a) if (b.has(word)) shared += 1;
  return (2 * shared) / (a.size + b.size);
}

/**
 * Which request question each model entry answers (§1g.12, made safe
 * 2026-12-14).
 *
 * An entry is kept for a question only on safe evidence, in this order:
 * 1. Its copied-back question is that question's text exactly (trimmed,
 *    whitespace collapsed, case folded).
 * 2. Otherwise its copy is close to that question by `CLOSE_QUESTION`:
 *    enough meaningful words shared, and clearly nearer that question than
 *    any other asked one. Closer copies are placed first.
 * 3. Position, and only when it is the one signal there is: the model sent
 *    exactly as many entries as there are questions and copied back no
 *    question text in any of them. Then entry i is read as question i, as the
 *    prompt asked ("in the same order").
 *
 * There is no other fallback. Before this, an entry whose text matched no
 * question took its array position whenever that position was free, so a
 * model that reworded one question and reordered the rest put one question's
 * answer under another — wrong information, which the page ranks worse than
 * none. Now such an entry is dropped and counted, and its question shows the
 * honest "The model did not answer this question." line.
 *
 * Also dropped and counted: a second entry for a question already answered,
 * and an entry whose copy matches no question (one the model added, or one
 * reworded beyond the rule). Two asked questions with the same text share
 * one match key, and each takes the next entry for it. Every kept entry
 * carries the request's own text, never the model's. An entry with a verdict
 * the schema does not name is dropped uncounted (it fails the schema, not the
 * matching) — except `unverified`, which only the verifier may set and which
 * a model's entry is read as `not_addressed` for (§1g.21 (2)) — and a request
 * question no entry answers has no entry: nothing is said for it rather than
 * a verdict invented.
 */
function questionAnswers(
  value: unknown,
  questions: readonly string[],
): { entries: QuestionAnswers[]; unmatched: number } {
  if (!Array.isArray(value)) return { entries: [], unmatched: 0 };
  const asked = questions.slice(0, REPORT_CAPS.questions);
  const keys = asked.map(questionText);
  const tokens = asked.map(questionTokens);
  /** The asked indices that share a key, in order: the slots one match may fill. */
  const slotsFor = (index: number) => asked.flatMap((_, i) => (keys[i] === keys[index] ? [i] : []));

  const exact: { item: Record<string, unknown>; slots: number[] }[] = [];
  const close: { item: Record<string, unknown>; slots: number[]; score: number; order: number }[] = [];
  const unechoed: { position: number; item: Record<string, unknown> }[] = [];
  let unmatched = 0;
  value.forEach((item, position) => {
    // A model-sent `unverified` is kept as an entry and read as `not_addressed`
    // below: it is a verdict the schema never offers, not a reason to lose the entry.
    if (!isRecord(item) || !(VERDICTS.includes(item.verdict as QuestionVerdict) || item.verdict === "unverified")) return;
    const echo = questionText(item.question);
    if (!echo) {
      unechoed.push({ position, item });
      return;
    }
    const same = keys.indexOf(echo);
    if (same >= 0) {
      exact.push({ item, slots: slotsFor(same) });
      return;
    }
    const echoTokens = questionTokens(echo);
    const scores = tokens.map((questionWords) => questionCloseness(echoTokens, questionWords));
    let best = -1;
    scores.forEach((score, i) => {
      if (keys[i] && (best < 0 || score > scores[best])) best = i;
    });
    const runnerUp = Math.max(0, ...scores.filter((_, i) => keys[i] && keys[i] !== keys[best]));
    // The 1e-9 keeps a score exactly on a bar (0.8 − 0.7) from losing to floating-point rounding.
    if (best >= 0 && scores[best] >= CLOSE_QUESTION.min - 1e-9 && scores[best] - runnerUp >= CLOSE_QUESTION.margin - 1e-9) {
      close.push({ item, slots: slotsFor(best), score: scores[best], order: position });
    } else {
      unmatched += 1;
    }
  });

  const slots: (Record<string, unknown> | undefined)[] = new Array(asked.length).fill(undefined);
  const place = (item: Record<string, unknown>, candidates: number[]) => {
    const free = candidates.find((i) => !slots[i]);
    if (free === undefined) unmatched += 1;
    else slots[free] = item;
  };
  // Exact copies first, in the model's order; then close copies, closest first.
  for (const { item, slots: candidates } of exact) place(item, candidates);
  close.sort((a, b) => b.score - a.score || a.order - b.order);
  for (const { item, slots: candidates } of close) place(item, candidates);
  // Position is the only signal when the model copied back no question text
  // anywhere and sent one entry per question: entry i is question i, as the
  // prompt asked. With any text copied back, or a different count, an entry
  // without text cannot be placed safely, so it is dropped.
  const noEchoAnywhere = value.every((item) => !isRecord(item) || !questionText(item.question));
  if (noEchoAnywhere && value.length === asked.length) {
    for (const { position, item } of unechoed) slots[position] = item;
  } else {
    unmatched += unechoed.length;
  }

  const entries: QuestionAnswers[] = [];
  slots.forEach((item, i) => {
    if (!item) return;
    entries.push({
      question: asked[i],
      verdict: item.verdict === "unverified" ? "not_addressed" : (item.verdict as QuestionVerdict),
      answers: answerClaims(item.answers),
      readNext: readNextItems(item.readNext),
    });
  });
  return { entries, unmatched };
}

/** ≤8 terms. One with an `evidence` sentence is the paper's definition (the
 *  verifier holds it to that); one without is Peer's words, and says so. */
function paperTerms(value: unknown): PaperTerm[] {
  if (!Array.isArray(value)) return [];
  const out: PaperTerm[] = [];
  for (const item of value) {
    if (!isRecord(item)) continue;
    const term = text(item.term, REPORT_CAPS.termChars);
    const definition = text(item.definition, REPORT_CAPS.definitionChars);
    if (!term || !definition) continue;
    const evidence = text(item.evidence, REPORT_CAPS.evidenceChars);
    const sectionId = sectionIdOf(item.sectionId);
    out.push(evidence ? { term, definition, evidence, ...(sectionId ? { sectionId } : {}) } : { term, definition, peer: true });
    if (out.length >= REPORT_CAPS.terms) break;
  }
  return out;
}

const DEPTHS: readonly PaperReportDepth[] = ["deep", "abstract", "fallback"];
const BASES: readonly PaperReportBasis[] = ["model-abstract", "model-fulltext"];

/**
 * Whitelist a raw model object (or an already-shaped report) into a
 * `PaperReport`. Unknown keys are dropped, every string passes through
 * `cleanDisplayText`, the caps in `REPORT_CAPS` apply, and any claim or key
 * result without a non-empty `evidence` string is removed. No field is ever
 * filled with a default sentence; empty arrays are the honest shape.
 *
 * Provenance is the caller's to set (`generateShallowReport` /
 * `generateDeepReport` know what the model read); the sanitizer only carries
 * a valid one through, and otherwise marks the abstract basis with zero drops
 * so the shape is complete for `verifyReportEvidence` to count into.
 *
 * P2-02 (§1g.3): `forYourQuestions` and `terms` are kept only when the
 * request carried `questions` — the model was asked for them then and only
 * then — with each entry's `question` the request's own text by index. With
 * no questions both are dropped, so such a report is exactly what it was.
 */
export function sanitizePaperReport(
  raw: unknown,
  options: { questions?: readonly string[] } = {},
): PaperReport {
  const r = isRecord(raw) ? raw : {};
  const proposes = isRecord(r.whatItProposes) ? r.whatItProposes : {};
  const results = isRecord(r.resultsAndSignificance) ? r.resultsAndSignificance : {};
  const relation = isRecord(r.relationToYourWork) ? r.relationToYourWork : null;
  const provenance = isRecord(r.provenance) ? r.provenance : {};

  const keyResults: PaperReportKeyResult[] = [];
  if (Array.isArray(results.keyResults)) {
    for (const item of results.keyResults) {
      const kr = keyResult(item);
      if (!kr) continue;
      keyResults.push(kr);
      if (keyResults.length >= REPORT_CAPS.keyResults) break;
    }
  }

  const relationItems = relation ? claims(relation.items, REPORT_CAPS.relationItems) : [];
  const basedOn = relation ? text(relation.basedOn, REPORT_CAPS.basedOnChars) : "";

  const nextStep = claim(r.nextStep);

  // S6: the model's field is `newHere`; a v5-shaped cached/replayed object
  // may still carry the old `novelty` key, so accept either while nothing
  // new is ever asked to produce it. R-BYOK-2: each line may carry the
  // sentence that states it; `newHereClaims` holds those, the verifier
  // removes every line without one.
  const newHere = newHereLines(proposes.newHere ?? proposes.novelty, proposes.newHereClaims);

  const report: PaperReport = {
    skim: claims(r.skim, REPORT_CAPS.skim, REPORT_CAPS.skimChars),
    whatItProposes: {
      summary: text(proposes.summary, REPORT_CAPS.summaryChars),
      methods: claims(proposes.methods, REPORT_CAPS.methods),
      ...(newHere.lines.length > 0 ? { newHere: newHere.lines } : {}),
      ...(newHere.claims.length > 0 ? { newHereClaims: newHere.claims } : {}),
      ...figureFields(proposes),
    },
    resultsAndSignificance: {
      summary: text(results.summary, REPORT_CAPS.summaryChars),
      keyResults,
    },
    provenance: {
      basis: BASES.includes(provenance.basis as PaperReportBasis)
        ? (provenance.basis as PaperReportBasis)
        : "model-abstract",
      ...(typeof provenance.sourceKind === "string" && provenance.sourceKind
        ? { sourceKind: cleanDisplayText(provenance.sourceKind) }
        : {}),
      ...(typeof provenance.pageCount === "number" && Number.isFinite(provenance.pageCount)
        ? { pageCount: Math.max(0, Math.round(provenance.pageCount)) }
        : {}),
      // §1g.12: the count starts here, at 0. A number the model wrote into
      // its own output is never carried; the server counts what it drops
      // (below, and in `verifyReportEvidence`).
      droppedClaims: 0,
    },
  };

  // Review contents and fit are present only with something in them: an
  // empty heading is the shape this page refuses.
  const sections = reviewSections(r.reviewContents);
  if (sections.length > 0) report.reviewContents = { sections };
  if (isRecord(r.whyItFitsYou)) {
    const reasons = strings(r.whyItFitsYou.reasons, REPORT_CAPS.fitReasons, REPORT_CAPS.fitReasonChars);
    const keywords = strings(r.whyItFitsYou.keywords, REPORT_CAPS.fitKeywords, REPORT_CAPS.fitKeywordChars);
    if (reasons.length > 0 || keywords.length > 0) report.whyItFitsYou = { reasons, keywords };
  }

  if (Array.isArray(r.limitations)) {
    report.limitations = claims(r.limitations, REPORT_CAPS.limitations);
  }
  // A relation block with nothing to say is absent, not an empty heading.
  if (relation && relationItems.length > 0) {
    report.relationToYourWork = { basedOn, items: relationItems };
  }
  if (nextStep) report.nextStep = nextStep;
  else if (r.nextStep === null) report.nextStep = null;

  const questions = options.questions ?? [];
  if (questions.length > 0) {
    const answered = questionAnswers(r.forYourQuestions, questions);
    if (answered.entries.length > 0) report.forYourQuestions = answered.entries;
    // §1g.12: an entry that answers no question is a dropped claim.
    report.provenance.droppedClaims += answered.unmatched;
    const terms = paperTerms(r.terms);
    if (terms.length > 0) report.terms = terms;
  }

  if (r.noLlm === true) report.noLlm = true;
  if (report.noLlm && REPORT_FAILURE_REASONS.includes(r.failureReason as ReportFailureReason)) {
    report.failureReason = r.failureReason as ReportFailureReason;
  }
  if (DEPTHS.includes(r.depth as PaperReportDepth)) report.depth = r.depth as PaperReportDepth;
  const paywallNotice = text(r.paywallNotice, REPORT_CAPS.summaryChars);
  if (paywallNotice) report.paywallNotice = paywallNotice;
  const sourceKind = text(r.sourceKind, 40);
  if (sourceKind) report.sourceKind = sourceKind;

  return report;
}
