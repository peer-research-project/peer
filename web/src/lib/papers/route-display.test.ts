import { readFileSync } from "node:fs";
import { resolve } from "node:path";
import { describe, expect, it } from "vitest";
import { buildReading } from "./reading";
import type { ExtractedDocument } from "./html-text";
import type { FullTextResult } from "./full-text";
import { routeByQuestions, specificTerms, type RouteResult } from "./reading-map";
import { coreTermsOf, gateRoute } from "./route-display";
import type { Paper } from "@/types";

// 2-B6-03: the display-only core-term rule. A row may show strongest or relevant only if it holds a core term of the question
// (an inner capital or digit, an acronym, a word of the abbreviation table); with no core term in the question, two distinct terms.

const paper: Paper = {
  id: "upload:00000000000000cc", title: "T", authors: [], relevanceReason: "", venue: "", source: "other",
  summaryIntro: "", summaryExperimentKeywords: [], summaryResultDiscussion: "", isSaved: false,
};
const doc: ExtractedDocument = {
  source: "pdf",
  pageCount: 4,
  figureCaptions: [],
  sections: [
    { id: "s0", heading: "Abstract", canonical: "abstract", text: "Not in the body." },
    { id: "s1", heading: "1 Introduction", canonical: "introduction", page: 1, text: "A strong problem is how to explain the top layer. Strong strong strong ideas explain the problem again and again." },
    { id: "s2", heading: "2 Methods", canonical: "methods", page: 2, text: "Twelve cells were cycled at a fixed current for a month." },
    { id: "s3", heading: "3 Results", canonical: "results", page: 3, text: "The NiO film is attached to the substrate. NiO grows on the plate and NiO adheres well." },
    { id: "s4", heading: "4 Conclusion", canonical: "conclusion", page: 4, text: "We explain the problem again: a strong top layer matters." },
  ],
};
const fullText: FullTextResult = {
  status: "ok", attempts: [], doc, sourceLink: { url: "https://example.org/p.pdf", kind: "pdf", label: "doi", rank: 1 },
};
const reading = buildReading(paper, fullText, new Date("2026-10-05T00:00:00.000Z"));
const idOf = (heading: string) => reading.body.find((section) => section.heading.includes(heading))!.id;
const tierOf = (route: RouteResult | undefined, heading: string) => route!.byQuestion[0].sections[idOf(heading)].tier;

describe("coreTermsOf (2-B6-03)", () => {
  it("takes inner capitals, digits, acronyms and abbreviation-table words; not ordinary words or a capitalised first word", () => {
    const core = coreTermsOf("Explain the strong adhesion between NiO/CoO and LCO at H1-3 on top, in LiCoO2 and xrd");
    expect([...core].sort()).toEqual(["coo", "h1-3", "lco", "licoo2", "nio", "xrd"]);
    for (const ordinary of ["explain", "strong", "adhesion", "top", "between"]) expect(core.has(ordinary)).toBe(false);
  });

  it("counts the abbreviation table when typed in lower case (the owner's 'lco')", () => {
    expect(coreTermsOf("how is this related to my lco molten salt plating problem").has("lco")).toBe(true);
  });

  it("an all-capitals question has no capital that means anything", () => {
    expect([...coreTermsOf("EXPLAIN THE STRONG ADHESION")]).toEqual([]);
  });
});

describe("gateRoute (2-B6-03)", () => {
  const question = "Explain the strong adhesion of NiO on top";
  const route = routeByQuestions(reading.map!, reading.body, [question]);

  it("fixture: before the gate the ordinary words light rows that hold no NiO", () => {
    const lit = (heading: string) => ["strong", "medium"].includes(tierOf(route, heading));
    expect(lit("3 Results")).toBe(true);
    expect(lit("1 Introduction") || lit("4 Conclusion")).toBe(true);
  });

  it("a row with only ordinary words is 'less relevant'; the row with the core term keeps its tier", () => {
    const gated = gateRoute(route, reading.map);
    expect(tierOf(gated, "1 Introduction")).toBe("faint");
    expect(tierOf(gated, "4 Conclusion")).toBe("faint");
    expect(tierOf(gated, "3 Results")).toBe(tierOf(route, "3 Results"));
    // the counts stay honest: hits are untouched
    expect(gated!.byQuestion[0].sections[idOf("1 Introduction")].hits).toEqual(route.byQuestion[0].sections[idOf("1 Introduction")].hits);
  });

  it("with no core term in the question, a row needs two distinct terms", () => {
    const plain = routeByQuestions(reading.map!, reading.body, ["explain the problem and the strong top layer"]);
    expect(coreTermsOf("explain the problem and the strong top layer").size).toBe(0);
    const gated = gateRoute(plain, reading.map);
    // every lit row holds at least two of the terms
    for (const [id, section] of Object.entries(gated!.byQuestion[0].sections)) {
      if (section.tier === "strong" || section.tier === "medium") expect(new Set(section.hits.map((hit) => hit.term)).size).toBeGreaterThanOrEqual(2);
      else expect(id).toBeTruthy();
    }
    expect(specificTerms("explain the problem and the strong top layer").length).toBeGreaterThanOrEqual(2);
  });

  it("is display only: the route it is given is not changed, and a route with nothing to lower comes back as it was", () => {
    const before = JSON.stringify(route);
    gateRoute(route, reading.map);
    expect(JSON.stringify(route)).toBe(before);
    const ok = routeByQuestions(reading.map!, reading.body, ["NiO plate substrate"]);
    expect(gateRoute(ok, reading.map)).toBe(ok);
  });

  it("the routing the model is sent from is unchanged: routeByQuestions is what deep-report, explain, partition and terms read, and none reads this file", () => {
    // Golden: the tiers `routeByQuestions` gives this fixture, as at the commit before the gate (reading-map.ts is untouched by it).
    const tiers = Object.fromEntries(Object.entries(route.byQuestion[0].sections).map(([id, section]) => [id, section.tier]));
    expect(tiers).toEqual({ s1: "strong", s2: "none", s3: "medium", s4: "strong" });
    gateRoute(route, reading.map);
    expect(Object.fromEntries(Object.entries(route.byQuestion[0].sections).map(([id, section]) => [id, section.tier]))).toEqual(tiers);
    for (const file of ["deep-report.ts", "explain.ts", "reading-partition.ts", "terms.ts"]) {
      expect(readFileSync(resolve(process.cwd(), "src/lib/papers", file), "utf8")).not.toMatch(/route-display/);
    }
  });
});

describe("the page's wiring of the gate (2-B6-03)", () => {
  const page = readFileSync(resolve(process.cwd(), "src/app/papers/[id]/page.tsx"), "utf8");

  it("draws the gated route, and leaves the defined terms' scope on the route that is not gated", () => {
    expect(page).toMatch(/const drawnRoute = useMemo\(\s*\(\) => mergeQuestionRoute\(gateRoute\(tier0Route, reading\?\.map\)/);
    expect(page).toContain("termScopeKey(routeTermScope(mergedRoute))");
    expect(page).not.toContain("routeTermScope(drawnRoute)");
    expect(page).toContain("withPartitionMarks(drawnRoute,");
  });
});
