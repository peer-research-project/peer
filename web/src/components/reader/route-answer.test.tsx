import { createElement } from "react";
import { renderToStaticMarkup } from "react-dom/server";
import { describe, expect, it } from "vitest";
import { buildReading } from "@/lib/papers/reading";
import type { ExtractedDocument } from "@/lib/papers/html-text";
import type { FullTextResult } from "@/lib/papers/full-text";
import { routeByQuestions } from "@/lib/papers/reading-map";
import type { QuestionAnswers } from "@/lib/papers/report";
import type { Paper } from "@/types";
import { ROUTE } from "./copy";
import { routeAbsence } from "@/lib/papers/route-display";
import { mergeQuestionRoute, paragraphAnchor, questionRouteOverlay, quoteParagraph, sectionMark } from "./paper-body";
import { ReadingMapView, clampQuote } from "./reading-map";

// 2-B6-01: a verified answer marks its Contents row ("Answers your question"), shows the quote, jumps to the quote's paragraph.

const paper: Paper = {
  id: "upload:00000000000000bb", title: "T", authors: [], relevanceReason: "", venue: "", source: "other",
  summaryIntro: "", summaryExperimentKeywords: [], summaryResultDiscussion: "", isSaved: false,
};
const QUOTE = "The oxide layer is strongly attached to the substrate through a Co/Ni solid solution.";
const doc: ExtractedDocument = {
  source: "pdf",
  pageCount: 3,
  figureCaptions: [],
  sections: [
    { id: "s0", heading: "Abstract", canonical: "abstract", text: "Not in the body." },
    { id: "s1", heading: "1 Introduction", canonical: "introduction", page: 1, text: "Quillwort oxide coatings attach to the substrate of quillwort cathodes. Quillwort oxide layers are common." },
    {
      id: "s2", heading: "2 Results", canonical: "results", page: 2,
      text: `Quillwort oxide quillwort oxide quillwort oxide attach substrate quillwort oxide appears in every sample.\n\n${QUOTE} Quillwort samples were cut.`,
    },
    { id: "s3", heading: "3 Conclusion", canonical: "conclusion", page: 3, text: "Quillwort oxide quillwort oxide attach to the substrate, a good quillwort coating." },
  ],
};
const fullText: FullTextResult = {
  status: "ok", attempts: [], doc, sourceLink: { url: "https://example.org/p.pdf", kind: "pdf", label: "doi", rank: 1 },
};
const reading = buildReading(paper, fullText, new Date("2026-10-05T00:00:00.000Z"));
const ids = reading.body.map((section) => section.id);
const INTRO = 0;
const CONCLUSION = 2;
const QUESTION = "how does quillwort oxide attach to the substrate";
const tier0 = routeByQuestions(reading.map!, reading.body, [QUESTION]);
const resultsAt = reading.body.findIndex((section) => section.heading.includes("Results"));

const answered = (extra: Partial<QuestionAnswers> = {}): QuestionAnswers[] => [
  { question: QUESTION, verdict: "answered", answers: [{ text: "It attaches.", evidence: QUOTE, sectionId: ids[resultsAt] }], readNext: [], ...extra },
];
const mapHtml = (route: ReturnType<typeof mergeQuestionRoute>) => renderToStaticMarkup(createElement(ReadingMapView, { map: reading.map!, route }));

describe("2-B6-01: the answer mark", () => {
  it("finds the quote's paragraph by the verifier's own normalised match, not Tier 0's top paragraph", () => {
    expect(quoteParagraph(reading.body, ids[resultsAt], QUOTE)).toBe(1);
    expect(quoteParagraph(reading.body, ids[resultsAt], QUOTE.toUpperCase().replace("CO/NI", "co/ni"))).toBe(1);
    expect(quoteParagraph(reading.body, ids[resultsAt], "A sentence the paper never says anywhere at all.")).toBeUndefined();
    // Tier 0 would point at paragraph 0 here (the repeated terms): the answer's paragraph is 1.
    expect(tier0.byQuestion[0].sections[ids[resultsAt]].topParagraphs).toEqual([0]);
  });

  it("sets `answer` only for sections of verified answers, never for readNext", () => {
    const overlay = questionRouteOverlay(
      answered({ readNext: [{ sectionId: ids[CONCLUSION], why: "w", kind: "answer" }, { sectionId: ids[INTRO], why: "w", kind: "background" }] }),
      reading.body,
    )!;
    const sections = overlay.byQuestion[0].sections;
    expect(sections[ids[resultsAt]].answer).toEqual({ paragraph: 1 });
    expect(sections[ids[CONCLUSION]].answer).toBeUndefined();
    expect(sections[ids[INTRO]].answer).toBeUndefined();
  });

  it("never marks an unverified or not-addressed question", () => {
    for (const verdict of ["unverified", "not_addressed"] as const) {
      const overlay = questionRouteOverlay(answered({ verdict }), reading.body)!;
      expect(Object.values(overlay.byQuestion[0].sections).some((s) => s.answer)).toBe(false);
    }
    expect(mapHtml(mergeQuestionRoute(tier0, questionRouteOverlay(answered({ verdict: "unverified" }), reading.body)))).not.toContain(ROUTE.answers);
  });

  it("the merged mark carries the quote and its paragraph; the body's tint follows the quote's paragraph", () => {
    const merged = mergeQuestionRoute(tier0, questionRouteOverlay(answered(), reading.body))!;
    const mark = sectionMark(merged, ids[resultsAt])!;
    expect(mark.answer).toEqual({ quote: QUOTE, paragraph: 1 });
    expect(mark.paragraphs.get(1)).toBe("strong");
    expect(mark.paragraphs.get(0)).toBe("faint");
  });

  it("the row says 'Answers your question', shows the quote with no fold, and links to the quote's paragraph", () => {
    const merged = mergeQuestionRoute(tier0, questionRouteOverlay(answered(), reading.body));
    const html = mapHtml(merged);
    expect(html).toContain(ROUTE.answers);
    expect(html).toContain("data-map-answer");
    expect(html).toContain(QUOTE);
    expect(html).toContain(`href="#${paragraphAnchor(resultsAt, 1)}"`);
    // exactly one row wears the mark
    expect(html.match(new RegExp(ROUTE.answers, "g"))).toHaveLength(1);
  });

  it("a keyword-only row does not wear the answer words, and drops from strongest to relevant while an answer row exists", () => {
    const keywordOnly = mapHtml(mergeQuestionRoute(tier0, undefined));
    expect(keywordOnly).not.toContain(ROUTE.answers);
    const base = tier0.byQuestion[0].sections;
    const strongBefore = Object.keys(base).filter((id) => base[id].tier === "strong" && id !== ids[resultsAt]);
    expect(strongBefore.length).toBeGreaterThan(0);
    const merged = mergeQuestionRoute(tier0, questionRouteOverlay(answered(), reading.body))!;
    for (const id of strongBefore) expect(sectionMark(merged, id)!.tier).toBe("medium");
    expect(sectionMark(merged, ids[resultsAt])!.tier).toBe("strong");
  });

  it("clamps a long quote's opening", () => {
    expect(clampQuote("word ".repeat(100)).length).toBeLessThanOrEqual(201);
    expect(clampQuote("word ".repeat(100)).endsWith("\u2026")).toBe(true);
    expect(clampQuote("short quote")).toBe("short quote");
  });
});

describe("2-B6-02: keyword hints say what they are", () => {
  it("a lit Tier 0 row reads 'keyword match' with the full sentence as its tooltip; an answer row does not", () => {
    const keyword = mapHtml(mergeQuestionRoute(tier0, undefined));
    expect(keyword).toContain(`${ROUTE.tiers.strong} · <span title="${ROUTE.keywordFull}">${ROUTE.keyword}</span>`);
    expect(ROUTE.keywordFull).toBe("keyword match, not a checked answer");
    const answer = mapHtml(mergeQuestionRoute(tier0, questionRouteOverlay(answered(), reading.body)));
    const from = answer.lastIndexOf("<li", answer.indexOf("2 Results"));
    const resultsRow = answer.slice(from, answer.indexOf("</li>", from));
    expect(resultsRow).toContain(ROUTE.answers);
    expect(resultsRow).not.toContain(ROUTE.keywordFull);
  });
});

describe("2-B6-05: the nothing-matches line above the Contents", () => {
  it("is one line per question with the words the paper never uses, and none when every word is there", () => {
    const offTopic = routeByQuestions(reading.map!, reading.body, ["how is zirconia related to quillwort oxide"]);
    const html = renderToStaticMarkup(createElement(ReadingMapView, { map: reading.map!, route: offTopic, absence: routeAbsence(offTopic) }));
    expect(html).toContain("data-map-absent");
    expect(html).toContain(ROUTE.notFound(["zirconia"]));
    expect(html).toContain("Not found anywhere in this paper: zirconia");
    expect(html).toContain("Found: ");
    const there = renderToStaticMarkup(createElement(ReadingMapView, { map: reading.map!, route: tier0, absence: routeAbsence(tier0) }));
    expect(there).not.toContain("data-map-absent");
    expect(renderToStaticMarkup(createElement(ReadingMapView, { map: reading.map!, route: offTopic }))).not.toContain("data-map-absent");
  });
});
