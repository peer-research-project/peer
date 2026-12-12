import { readFileSync } from "node:fs";
import { resolve } from "node:path";
import { describe, expect, it } from "vitest";
import { buildReading } from "./reading";
import type { ExtractedDocument } from "./html-text";
import type { FullTextResult } from "./full-text";
import { routeByQuestions, routeScoresOf, specificTerms, type RouteResult } from "./reading-map";
import { coreTermsOf, gateRoute, routeAbsence } from "./route-display";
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
    // 2-B6-02: the only row that may show a tier is the best of them, so it is the strongest (it was only relevant before).
    expect(tierOf(route, "3 Results")).toBe("medium");
    expect(tierOf(gated, "3 Results")).toBe("strong");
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

  it("2-B6-05: the Contents is handed the absence of the Tier 0 route's words", () => {
    expect(page).toContain("const absence = useMemo(() => routeAbsence(tier0Route), [tier0Route]);");
    expect(page).toMatch(/<ReadingMapView [^>]*absence=\{absence\}/);
  });
});

describe("the strongest tier is the best row and its near-ties (2-B6-02)", () => {
  const body = (text: string) => text;
  const tiedDoc: ExtractedDocument = {
    source: "pdf",
    pageCount: 5,
    figureCaptions: [],
    sections: [
      { id: "s0", heading: "Abstract", canonical: "abstract", text: "Not in the body." },
      { id: "s1", heading: "1 Alpha", canonical: "introduction", page: 1, text: body("The NiO film covers the CoO plate in every cell and the NiO film is thick.") },
      { id: "s2", heading: "2 Beta", canonical: "methods", page: 2, text: body("The NiO film covers the CoO plate in every cell and the NiO film is thin.") },
      { id: "s3", heading: "3 Gamma", canonical: "results", page: 3, text: body("The NiO film covers the CoO plate in every cell and the NiO film is flat.") },
      { id: "s4", heading: "4 Delta", canonical: "discussion", page: 4, text: body("The NiO film is mentioned once, and the weather is cold and wet today for the whole long walk home from work.") },
      { id: "s5", heading: "5 Epsilon", canonical: "conclusion", page: 5, text: "A final remark about nothing in particular." },
    ],
  };
  const tied = buildReading(paper, { ...fullText, doc: tiedDoc }, new Date("2026-10-05T00:00:00.000Z"));
  const q = "How do NiO and CoO cover the plate";
  const route = routeByQuestions(tied.map!, tied.body, [q]);
  const tier = (r: RouteResult | undefined, heading: string) => r!.byQuestion[0].sections[tied.body.find((b) => b.heading.includes(heading))!.id].tier;

  it("keeps every row within 0.9 of the best strongest (three at most) and the rest relevant", () => {
    const gated = gateRoute(route, tied.map);
    expect(["1 Alpha", "2 Beta", "3 Gamma"].map((h) => tier(gated, h))).toEqual(["strong", "strong", "strong"]);
    expect(tier(gated, "4 Delta")).not.toBe("strong");
  });

  it("limits a wide field to the best row: a row below 0.9 of it is relevant, not strongest", () => {
    const wide = routeByQuestions(tied.map!, tied.body, ["NiO CoO plate cell"]);
    const gated = gateRoute(wide, tied.map)!;
    const strong = Object.values(gated.byQuestion[0].sections).filter((section) => section.tier === "strong");
    expect(strong.length).toBeGreaterThanOrEqual(1);
    expect(strong.length).toBeLessThanOrEqual(3);
    const scores = routeScoresOf(wide.byQuestion[0])!;
    const best = Math.max(...Object.values(scores));
    for (const [id, section] of Object.entries(gated.byQuestion[0].sections)) {
      if (section.tier === "strong") expect(scores[id]).toBeGreaterThanOrEqual(best * 0.9 - 1e-9);
    }
  });

  it("the route keeps its own scores and tiers (the model's input is built from them)", () => {
    const tiers = Object.values(route.byQuestion[0].sections).map((section) => section.tier);
    gateRoute(route, tied.map);
    expect(Object.values(route.byQuestion[0].sections).map((section) => section.tier)).toEqual(tiers);
    expect(routeScoresOf(route.byQuestion[0])).toBeDefined();
  });
});

describe("a row clearly below the best is relevant, not strongest (2-B6-02)", () => {
  const ratioDoc: ExtractedDocument = {
    source: "pdf",
    pageCount: 4,
    figureCaptions: [],
    sections: [
      { id: "s0", heading: "Abstract", canonical: "abstract", text: "Not in the body." },
      { id: "s1", heading: "1 Alpha", canonical: "introduction", page: 1, text: "The NiO film covers the CoO plate. NiO and CoO and the plate: the NiO film, the CoO plate, the NiO plate." },
      { id: "s2", heading: "2 Beta", canonical: "methods", page: 2, text: "The NiO film covers the CoO plate. NiO and the plate, and the weather was cold and wet for the whole long walk home." },
      { id: "s3", heading: "3 Gamma", canonical: "results", page: 3, text: "Something else is said here at some length about the cells and the walk home from work." },
      { id: "s4", heading: "4 Delta", canonical: "conclusion", page: 4, text: "Nothing in particular is concluded about anything at all in this section." },
    ],
  };
  const reading2 = buildReading(paper, { ...fullText, doc: ratioDoc }, new Date("2026-10-05T00:00:00.000Z"));
  const route2 = routeByQuestions(reading2.map!, reading2.body, ["How do NiO and CoO cover the plate"]);
  const at = (heading: string) => reading2.body.find((b) => b.heading.includes(heading))!.id;

  it("the second row scores between 0.6 and 0.9 of the first: strongest in the route, relevant as shown", () => {
    const scores = routeScoresOf(route2.byQuestion[0])!;
    const ratio = scores[at("2 Beta")] / scores[at("1 Alpha")];
    expect(ratio).toBeGreaterThan(0.6);
    expect(ratio).toBeLessThan(0.9);
    const gated = gateRoute(route2, reading2.map)!;
    expect(gated.byQuestion[0].sections[at("1 Alpha")].tier).toBe("strong");
    expect(route2.byQuestion[0].sections[at("2 Beta")].tier).toBe("strong");
    expect(gated.byQuestion[0].sections[at("2 Beta")].tier).toBe("medium");
  });
});

describe("the nothing-matches line (2-B6-05)", () => {
  it("names the question's words the paper never uses and counts those it does", () => {
    const q = "how is this related to my lco molten salt plating problem";
    const route = routeByQuestions(reading.map!, reading.body, [q]);
    const [line] = routeAbsence(route);
    expect(line.absent).toEqual(expect.arrayContaining(["lco", "molten"]));
    expect(line.found.map((hit) => hit.term)).toEqual(expect.arrayContaining(["problem"]));
    expect(line.found.find((hit) => hit.term === "problem")!.count).toBeGreaterThan(0);
    expect(line.multiple).toBe(false);
    expect(line.coreAllAbsent).toBe(true);
  });

  it("with every core term absent nothing shows as strongest or relevant (only 'less relevant' word matches stay)", () => {
    const route = routeByQuestions(reading.map!, reading.body, ["how is this related to my lco molten salt plating problem"]);
    const gated = gateRoute(route, reading.map)!;
    const tiers = Object.values(gated.byQuestion[0].sections).map((section) => section.tier);
    expect(tiers.some((tier) => tier === "strong" || tier === "medium")).toBe(false);
  });

  it("says nothing when every term of the question is in the paper, or when the question is vague or the gist", () => {
    expect(routeAbsence(routeByQuestions(reading.map!, reading.body, ["NiO film plate substrate"]))).toEqual([]);
    expect(routeAbsence(routeByQuestions(reading.map!, reading.body, ["what"]))).toEqual([]);
    expect(routeAbsence(undefined)).toEqual([]);
  });

  it("numbers the line only when more than one question is routed", () => {
    const route = routeByQuestions(reading.map!, reading.body, ["lco molten salt problem", "NiO film plate zirconia"]);
    const lines = routeAbsence(route);
    expect(lines.map((line) => line.number)).toEqual([1, 2]);
    expect(lines.every((line) => line.multiple)).toBe(true);
    expect(lines[1].absent).toEqual(["zirconia"]);
    expect(lines[1].coreAllAbsent).toBe(false);
  });
});
