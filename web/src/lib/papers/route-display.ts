// What the Contents and the body SHOW of a Tier 0 route (2-B6-03, 2-B6-02, 2-B6-05) — display only.
//
// `routeByQuestions` (reading-map.ts) stays exactly as it was: the deep report (`deep-report.ts`), "Explain this" (`explain.ts`), the
// paragraph partition (`reading-partition.ts`) and the defined-terms scope (`terms.ts`) read its tiers to choose which sections the
// model reads and which terms get defined. A row a reader sees lit is a different question — "may this keyword match look like the
// answer?" — so the rules for that live here and change nothing a model is sent. Nothing in this file imports from, or is imported
// by, any of those four.
//
// Rule (2-B6-03): the words a reader typed are of two kinds. CORE terms name the thing asked about — a word with an inner capital or a
// digit ("NiO", "LiCoO2", "H1-3"), an acronym ("LCO"), a word in the abbreviation table (`ABBREVIATION_GROUPS`). Everything else
// ("explain", "strong", "top", "problem") is ordinary. A row may show strongest or relevant only if it holds at least one core
// term; when the question has no core term, only if it holds two distinct terms. A row that fails stays lit as "less relevant"
// (faint) — its counts are still honest facts — it just cannot wear a tier that reads like an answer.

import { ABBREVIATION_GROUPS, canonicalize } from "@/lib/scoring/term-expand";
import { GIST_QUESTION, MAX_STRONG_ROWS, routeScoresOf, specificTerms, type ReadingMap, type RouteResult, type RouteSection, type RouteTier } from "./reading-map";

/** The single-word forms of the abbreviation table, canonical (the same fold the router matches with). */
const TABLE_WORDS: ReadonlySet<string> = new Set(
  ABBREVIATION_GROUPS.flatMap((group) => group.map((form) => canonicalize(form))).filter((form) => form !== "" && !form.includes(" ")),
);

/** A typed word reads as core by its own shape: an inner capital ("NiO", "pH"), a digit ("LiCoO2", "110"), or the abbreviation table. */
function isCoreWord(word: string, shapeCounts: boolean): boolean {
  if (TABLE_WORDS.has(canonicalize(word))) return true;
  if (/\p{N}/u.test(word)) return true;
  return shapeCounts && /.\p{Lu}/u.test(word);
}

/**
 * The question's core terms, lower-cased as `specificTerms` hands them out (`tokenize`'s own split, so a hit's `term` compares
 * equal). A question written all in capitals has no capital that means anything, so only its digits and the table count there.
 */
export function coreTermsOf(question: string): Set<string> {
  const core = new Set<string>();
  const shapeCounts = /\p{Ll}/u.test(question);
  for (const word of question.replace(/[^\p{L}\p{N}\s-]/gu, " ").split(/\s+/)) {
    if (!word) continue;
    // "H1-3" is one token for the router; its pieces count too when long enough to be tokens at all (`tokenize` drops under three letters).
    const parts = word.includes("-") ? [word, ...word.split("-").filter((piece) => piece.length >= 3)] : [word];
    for (const part of parts) {
      if (part && isCoreWord(part, shapeCounts)) core.add(part.toLowerCase());
    }
  }
  return core;
}

/** Whether a section's counts may wear strongest or relevant for a question (the rule above). */
function holdsEnough(hits: ReadonlyArray<{ term: string }>, core: ReadonlySet<string>, terms: readonly string[]): boolean {
  const coreInQuestion = terms.filter((term) => core.has(term.toLowerCase()));
  if (coreInQuestion.length > 0) return hits.some((hit) => coreInQuestion.includes(hit.term.toLowerCase()));
  return new Set(hits.map((hit) => hit.term)).size >= 2;
}

/** 2-B6-05: what one question's words did in the whole paper. */
export interface QuestionAbsence {
  /** 1-based question number, as the Contents names it ("Q1"). */
  number: number;
  /** More than one question is routed: the line names its number. */
  multiple: boolean;
  question: string;
  /** The question's terms no section of the paper holds, as the reader typed them. */
  absent: string[];
  /** The terms the paper does hold, with how often in all, most first (as typed). */
  found: { term: string; count: number }[];
  /** The question has a core term and none of them is in the paper: nothing is lit for it (`gateRoute`). */
  coreAllAbsent: boolean;
}

/** `term` (a lower-cased token) as the reader typed it in `question`. */
function typedAs(term: string, question: string): string {
  return question.replace(/[^\p{L}\p{N}\s-]/gu, " ").split(/\s+/).find((word) => word.toLowerCase() === term) ?? term;
}

/**
 * 2-B6-05: for each routed question, which of its terms the paper does not hold anywhere, and which it does. Read from the Tier 0 route
 * (`hits` of the leaf rows — a group row repeats its children's, so it is not counted). Only questions with at least one absent term are
 * listed. The route's counts are word counts, never an answer: the line says where the words are not, nothing about whether the paper
 * could answer.
 */
export function routeAbsence(route: RouteResult | undefined): QuestionAbsence[] {
  if (!route) return [];
  const out: QuestionAbsence[] = [];
  const multiple = route.byQuestion.filter((entry) => !entry.vague && entry.question !== GIST_QUESTION).length > 1;
  route.byQuestion.forEach((entry, index) => {
    if (entry.vague || entry.question === GIST_QUESTION) return;
    const terms = specificTerms(entry.question);
    const totals = new Map<string, number>();
    for (const section of Object.values(entry.sections)) {
      if (section.group) continue;
      for (const hit of section.hits) totals.set(hit.term, (totals.get(hit.term) ?? 0) + hit.count);
    }
    const absent = terms.filter((term) => !totals.has(term));
    if (absent.length === 0) return;
    const core = coreTermsOf(entry.question);
    const coreTerms = terms.filter((term) => core.has(term.toLowerCase()));
    out.push({
      number: index + 1,
      multiple,
      question: entry.question,
      absent: absent.map((term) => typedAs(term, entry.question)),
      found: terms
        .filter((term) => totals.has(term))
        .map((term) => ({ term: typedAs(term, entry.question), count: totals.get(term)! }))
        .sort((a, b) => b.count - a.count),
      coreAllAbsent: coreTerms.length > 0 && coreTerms.every((term) => absent.includes(term)),
    });
  });
  return out;
}

const LIT: ReadonlySet<RouteTier> = new Set(["strong", "medium"]);
const ORDER: Readonly<Record<RouteTier, number>> = { none: 0, faint: 1, medium: 2, strong: 3 };

type RouteRow = ReadingMap["sections"][number] & { parentId?: string };

/** 2-B6-02: a row is strongest when it scores at least this share of the best row that may show a tier at all. */
export const STRONG_TIE_SHARE = 0.9;

/**
 * 2-B6-02: of the rows left lit (strongest or relevant) after the core-term rule, the best one is strongest, and so is any row that
 * scores at least `STRONG_TIE_SHARE` of it (three at most, `MAX_STRONG_ROWS`, the best first); every other lit row is relevant. The route
 * itself keeps its own, wider grade (a share of 0.6 of the best of ALL rows) — the model's input is built from that, not from this.
 * Scores are the route's own (`routeScoresOf`); a route made without them (the gist, a hand-built one) is left as it is.
 */
function capStrong(entry: RouteResult["byQuestion"][number], sections: Record<string, RouteSection>, mark: () => void): void {
  const scores = routeScoresOf(entry);
  if (!scores) return;
  const lit = Object.keys(sections).filter((id) => !sections[id].group && LIT.has(sections[id].tier) && (scores[id] ?? 0) > 0);
  if (lit.length === 0) return;
  const best = Math.max(...lit.map((id) => scores[id]));
  const ranked = [...lit].sort((a, b) => scores[b] - scores[a]);
  const strong = new Set(ranked.filter((id) => scores[id] >= best * STRONG_TIE_SHARE - 1e-9).slice(0, MAX_STRONG_ROWS));
  for (const id of lit) {
    const tier: RouteTier = strong.has(id) ? "strong" : "medium";
    if (sections[id].tier !== tier) {
      sections[id] = { ...sections[id], tier };
      mark();
    }
  }
}

/**
 * The route as the Contents and the body draw it: `route` with (2-B6-03) every row that fails the core-term rule lowered to `faint`,
 * then (2-B6-02) the strongest tier limited to the best row and its near-ties. A group row (a heading with only subsections) wears its
 * strongest child's displayed tier, as in the route; give `map` for that — without it a group row is judged by its own (children's)
 * counts. Returns a new route; `route` is not touched and its objects are shared only where nothing changed.
 */
export function gateRoute(route: RouteResult | undefined, map?: ReadingMap): RouteResult | undefined {
  if (!route) return route;
  let changed = false;
  const mark = () => {
    changed = true;
  };
  const byQuestion = route.byQuestion.map((entry) => {
    if (entry.vague || entry.question === GIST_QUESTION) return entry;
    const terms = specificTerms(entry.question);
    const core = coreTermsOf(entry.question);
    const sections: Record<string, RouteSection> = { ...entry.sections };
    for (const [id, section] of Object.entries(entry.sections)) {
      if (LIT.has(section.tier) && !section.group && !holdsEnough(section.hits, core, terms)) {
        sections[id] = { ...section, tier: "faint" };
        mark();
      }
    }
    capStrong(entry, sections, mark);
    // A group row wears its strongest child's displayed tier.
    const rows = (map?.sections ?? []) as readonly RouteRow[];
    for (let k = rows.length - 1; k >= 0; k--) {
      const own = sections[rows[k].id];
      if (!own?.group) continue;
      const children = rows.filter((row) => row.parentId === rows[k].id);
      const wears = children.reduce<RouteTier>((most, child) => (ORDER[sections[child.id]?.tier ?? "none"] > ORDER[most] ? sections[child.id].tier : most), "none");
      if (wears !== own.tier) {
        sections[rows[k].id] = { ...own, tier: wears };
        mark();
      }
    }
    if (!map) {
      for (const [id, section] of Object.entries(entry.sections)) {
        if (section.group && LIT.has(section.tier) && !holdsEnough(section.hits, core, terms)) {
          sections[id] = { ...sections[id], tier: "faint" };
          mark();
        }
      }
    }
    return { ...entry, sections };
  });
  return changed ? { ...route, byQuestion } : route;
}
