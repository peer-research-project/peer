import { describe, expect, it } from "vitest";
import type { ExtractedDocument } from "@/lib/papers/html-text";
import { extractUploadConcepts, holdsVerb, KNOWN_PARTICIPLE_TERMS, matchUploadedPaper, PHRASE_BOUNDARY_WORDS, UPLOAD_CONCEPT_EXTRACTION_VERSION } from "./upload-concepts";
import { applyUploadPreferenceSignal, applyPreferenceSignal, cleanPreferenceLedger, removeUploadPreferenceSignal, summarizePreferenceLedger, scorePreferenceMatch, prepareLedger } from "./ledger";
import { compileSearchBrief } from "@/lib/feed/profile-compiler";
import { derivePoolCacheKey } from "@/lib/opportunities/pool-cache";

const doc = { title: "Solid electrolytes for lithium metal batteries", source: "pdf" as const, figureCaptions: [], sections: [
  { id: "s0", heading: "Abstract", canonical: "abstract", text: "Solid electrolytes improve lithium metal batteries. Solid electrolytes support lithium transport." },
  { id: "s1", heading: "Methods", canonical: "methods", text: "Impedance spectroscopy measures lithium transport. Impedance spectroscopy measures conductivity." },
  { id: "s2", heading: "References", canonical: "references", text: "Marine biology. Marine biology. Marine biology. Marine biology." },
] };
const key = "a".repeat(64);
const at = "2026-09-19T00:00:00Z";

describe("uploaded article learning", () => {
  it("extracts real phrases and provenance, ignoring references", () => {
    const concepts = extractUploadConcepts(doc);
    expect(concepts.some((c) => c.label === "solid electrolytes")).toBe(true);
    expect(concepts.some((c) => c.label === "impedance spectroscopy")).toBe(true);
    expect(concepts.some((c) => /marine|biology/.test(c.label))).toBe(false);
    expect(concepts.every((c) => c.source === "uploaded_article" && c.section && (c.confidence ?? 0) <= 1)).toBe(true);
    expect(extractUploadConcepts({ ...doc, title: "", sections: [] })).toEqual([]);
  });
  it("counts one document once, decays it, and can remove only its evidence", () => {
    const concepts = extractUploadConcepts(doc);
    const initial = applyUploadPreferenceSignal({}, concepts, key, at);
    expect(applyUploadPreferenceSignal(initial, concepts, key, "2026-09-20T00:00:00Z")).toEqual(initial);
    expect(cleanPreferenceLedger(initial)).toEqual(initial);
    const first = summarizePreferenceLedger(initial, Date.parse(at)).liked[0].weight;
    const later = summarizePreferenceLedger(initial, Date.parse(at) + 60 * 86400_000).liked[0].weight;
    expect(later).toBeCloseTo(first / 2);
    const liked = applyPreferenceSignal(initial, [concepts[0]], "positive", { at });
    const removed = removeUploadPreferenceSignal(liked, key);
    expect(Object.keys(removed)).toEqual([concepts[0].key]);
    expect(removed[concepts[0].key].positive).toBe(1);
  });
  it("boosts a matching title even when the source has no taxonomy tags, within existing limits", () => {
    const ledger = applyUploadPreferenceSignal({}, extractUploadConcepts(doc), key, at);
    const score = scorePreferenceMatch({ id: "new", source: "openalex", title: "Solid electrolytes with fast lithium transport", authors: [], url: "", publishedAt: "", metadata: {} }, prepareLedger(ledger), [], { now: Date.parse(at) });
    expect(score.boost).toBeGreaterThan(0);
    expect(score.boost).toBeLessThanOrEqual(0.18);
    expect(score.matchedPositive).toContain("solid electrolytes");
  });
  it("adds bounded discovery terms without replacing declared topics or sharing another user's pool", () => {
    const ledger = applyUploadPreferenceSignal({}, extractUploadConcepts(doc), key);
    const brief = compileSearchBrief({ topics: ["batteries"], preferenceLedger: ledger });
    expect(brief.coreTopics).toEqual(["batteries"]);
    expect(brief.generatedQueries.some((q) => q.startsWith("batteries "))).toBe(true);
    expect(brief.generatedQueries.length).toBeLessThanOrEqual(10);
    const common = { surface: "papers" as const, requiredTopics: ["batteries"] };
    expect(derivePoolCacheKey(common)).not.toBe(derivePoolCacheKey({ ...common, uploadInterests: ["solid electrolytes"] }));
  });
  // 9-31 (A9-09): rewritten from a boolean `matchesUploadedPaper` to the
  // three-band `matchUploadedPaper`; a verified DOI or a strong title
  // overlap is now "doi"/"strong" (the old `true`), and a mismatched DOI or
  // a weak/absent title overlap is "reject" (the old `false`) — same cases,
  // read off the new `.band` field instead of a plain boolean.
  it("refuses a different DOI, unrelated title or unreadable title", () => {
    expect(matchUploadedPaper({ title: doc.title, doi: "10.1234/a" }, doc.title, "10.1234/a").band).toBe("doi");
    expect(matchUploadedPaper({ title: doc.title, doi: "10.1234/a" }, doc.title, "10.1234/b").band).toBe("reject");
    expect(matchUploadedPaper({ title: doc.title }, "A marine biology investigation").band).toBe("reject");
    expect(matchUploadedPaper({ title: doc.title }, "").band).toBe("reject");
  });

  it("9-31: bands on title overlap alone (no DOI on either side)", () => {
    // Strong: every word overlaps.
    expect(matchUploadedPaper({ title: doc.title }, doc.title).band).toBe("strong");
    // Confirm: partial overlap — shares only "solid"/"batteries" (2 of the
    // original's 5 content words, fraction 2/5 = 0.4, inside [0.35, 0.6)).
    const confirmResult = matchUploadedPaper({ title: doc.title }, "Solid state ionic conductors for advanced batteries");
    expect(confirmResult.band).toBe("confirm");
    expect(confirmResult.overlap).toBeGreaterThanOrEqual(0.35);
    expect(confirmResult.overlap).toBeLessThan(0.6);
    // Reject: essentially no shared words.
    expect(matchUploadedPaper({ title: doc.title }, "A marine biology investigation").overlap).toBeLessThan(0.35);
  });

  it("9-31: a mismatched DOI rejects even when the title overlap would otherwise be strong", () => {
    // The exact case a title-only check would get wrong: identical titles,
    // but the DOIs disagree — the DOI must win.
    expect(matchUploadedPaper({ title: doc.title, doi: "10.1234/a" }, doc.title, "10.1234/different").band).toBe("reject");
  });
});

// 9-21 (A9-04/A9-11): four self-made ExtractedDocument fixtures spanning the
// handoff §4.2 shapes the draft's own live check missed — a materials paper,
// a CS paper, a long wrapped title, and a reference-list decoy. Protective:
// each pins down a real, execution-confirmed candidate list (captured by
// running extractUploadConcepts directly, not guessed), so a future rewrite
// of the filter/facet rules can't silently let "three"/"nodes" back in.
describe("upload concept extraction quality (9-21)", () => {
  const materialsDoc: ExtractedDocument = {
    title: "Perovskite Oxide Cathodes for Solid State Batteries",
    source: "pdf",
    figureCaptions: [],
    sections: [
      { id: "s0", heading: "Abstract", canonical: "abstract", text: "Perovskite oxide cathodes improve solid state batteries. Perovskite oxide cathodes show high conductivity." },
      { id: "s1", heading: "Methods", canonical: "methods", text: "X-ray diffraction confirms the perovskite oxide structure. X-ray diffraction measures three distinct phases. There are three phases in total; each of the three phases was indexed separately." },
    ],
  };

  it("a materials paper: material/method facets, and a bare number word never survives", () => {
    const concepts = extractUploadConcepts(materialsDoc);
    // Repeated enough to have otherwise cleared the (title-or-count>=2) bar
    // as "three phases" — a number word anywhere in the phrase is rejected.
    expect(concepts.some((c) => /\bthree\b/.test(c.label))).toBe(false);
    const perovskite = concepts.find((c) => c.label === "perovskite oxide cathodes");
    expect(perovskite?.facet).toBe("material");
    expect(perovskite?.section).toBe("title");
    const diffraction = concepts.find((c) => c.label === "x-ray diffraction");
    expect(diffraction?.facet).toBe("method");
    expect(concepts.every((c) => c.extractionVersion === UPLOAD_CONCEPT_EXTRACTION_VERSION)).toBe(true);
  });

  const csDoc: ExtractedDocument = {
    title: "Graph Neural Network Benchmark for Node Classification",
    source: "pdf",
    figureCaptions: [],
    sections: [
      { id: "s0", heading: "Abstract", canonical: "abstract", text: "Graph neural network models improve node classification. Graph neural network models beat prior benchmark algorithms." },
      { id: "s1", heading: "Results", canonical: "results", text: "Our benchmark algorithm improves accuracy on four nodes. Each of the four nodes was tested twice; all four nodes converged. Nodes were checked for stability, and the nodes held up under load." },
    ],
  };

  it("a CS paper: method facet from algorithm/benchmark/network cues, no bare 'nodes' or number word", () => {
    const concepts = extractUploadConcepts(csDoc);
    // "nodes" alone is a single generic noun, not a known domain term
    // (term-expand.ts's abbreviation groups) — the exact A9-04 finding.
    // Repeated enough to have otherwise cleared the (title-or-count>=2) bar
    // as "nodes"/"four nodes" — neither may survive in any candidate.
    expect(concepts.some((c) => /\bnodes\b/.test(c.label))).toBe(false);
    expect(concepts.some((c) => /\bfour\b/.test(c.label))).toBe(false);
    const network = concepts.find((c) => c.label === "graph neural network");
    expect(network?.facet).toBe("method");
    expect(network?.section).toBe("title");
    // "node classification" (a real 2-word phrase from the title) survives
    // distinctly from the rejected bare "nodes" single token.
    expect(concepts.some((c) => c.label === "node classification")).toBe(true);
  });

  const wrappedTitleDoc: ExtractedDocument = {
    title: "Thermal Stability And Long Term Cycling Performance Of Layered Nickel Rich Cathode Materials",
    source: "pdf",
    figureCaptions: [],
    sections: [
      { id: "s0", heading: "Abstract", canonical: "abstract", text: "Layered nickel rich cathode materials show improved thermal stability. Layered nickel rich cathode materials retain capacity." },
    ],
  };

  it("keeps title-section provenance across a long, wrapped title", () => {
    const concepts = extractUploadConcepts(wrappedTitleDoc);
    const nickelRich = concepts.find((c) => c.label === "nickel rich cathode");
    expect(nickelRich?.section).toBe("title");
    expect(nickelRich?.facet).toBe("material");
    expect(concepts.some((c) => c.label === "thermal stability")).toBe(true);
  });

  const referenceDecoyDoc: ExtractedDocument = {
    title: "Lithium Metal Anode Protection Strategies",
    source: "pdf",
    figureCaptions: [],
    sections: [
      { id: "s0", heading: "Abstract", canonical: "abstract", text: "Lithium metal anode protection reduces dendrite growth. Lithium metal anode protection improves cycling." },
      { id: "s1", heading: "References", canonical: "references", text: "Quantum computing algorithms. Quantum computing algorithms. Quantum computing algorithms for optimization." },
    ],
  };

  it("never surfaces a term that only appears in the reference list", () => {
    const concepts = extractUploadConcepts(referenceDecoyDoc);
    expect(concepts.some((c) => c.label.includes("quantum"))).toBe(false);
    expect(concepts.some((c) => c.label.includes("lithium metal anode"))).toBe(true);
  });
});

describe("the extraction version keys the cached reading of an upload (P7-11)", () => {
  // A laptop that pulled P7-10 and opened the owner's paper holds the text read
  // at version 3: citation numbers glued to words, the date box in the
  // Introduction, notation lifted out as equations. 4 retires it, so the paper
  // is read again under the hygiene rules.
  it("is past the reading that kept citation numbers, the date box and notation torn from sentences", () => {
    expect(UPLOAD_CONCEPT_EXTRACTION_VERSION).toBeGreaterThanOrEqual(4);
  });
});

describe("the extraction version after the end matter and the bucket rules (P7-18)", () => {
  // A laptop that pulled P7-11 and opened the owner's paper holds the text read at version 4: the
  // author-affiliation fragments as thirteen sections, and 2.1–2.5 and 4.1–4.5 filed `body`, so the
  // page said "no methods section". 5 retires it, and the paper is read again under the new rules.
  it("is past the reading that kept the end matter in the body and lost the subsections' buckets", () => {
    expect(UPLOAD_CONCEPT_EXTRACTION_VERSION).toBeGreaterThanOrEqual(5);
  });

  it("is the number the server's cache of an upload's text is keyed by", async () => {
    const { readFile } = await import("node:fs/promises");
    const source = await readFile(new URL("../papers/full-text.ts", import.meta.url), "utf8");
    expect(source).toContain("uploadDocKey(meta.ownerKey ?? \"\", hash16, meta.revision, UPLOAD_CONCEPT_EXTRACTION_VERSION)");
  });
});

describe("the extraction version after the numbered-equation and glyph rules (P8-03)", () => {
  // A laptop that pulled P7-18 and opened the owner's paper holds the text read at version 5: nineteen
  // sentence fragments lifted out as "equations", and an end-matter heading behind a box or bullet glyph
  // ("■ ACKNOWLEDGMENTS") read as a section, with the apparatus after it. 6 retires it, and the paper is
  // read again under the numbered-equation and glyph rules.
  it("is past the reading that lifted unnumbered symbol lines as equations and missed a glyph-led end-matter heading", () => {
    expect(UPLOAD_CONCEPT_EXTRACTION_VERSION).toBeGreaterThanOrEqual(6);
  });
});

describe("the extraction version after the empty numbered parent is kept (P10-04)", () => {
  // Text read under 9 has no section for "2. RESULTS AND DISCUSSION" (a numbered heading holding only its
  // subsections was dropped), so the map showed no group row. 10 retires it, and the paper is read again.
  it("is past the reading that dropped an empty numbered parent", () => {
    expect(UPLOAD_CONCEPT_EXTRACTION_VERSION).toBeGreaterThanOrEqual(10);
  });
});

describe("the extraction version after the running-head and page-break rules and the figure sizes (P10-33, P10-34)", () => {
  // Text read under 10 drops a paragraph whose words repeat a running head, joins two paragraphs across a page break
  // where the first had ended its sentence, and carries no figure sizes; 11 retires it, and the paper is read again.
  // A saved note keeps its passage through the new split by its quote (P10-35).
  it("is past the reading that dropped repeating paragraphs and carried no figure sizes", () => {
    expect(UPLOAD_CONCEPT_EXTRACTION_VERSION).toBeGreaterThanOrEqual(11);
  });
});

describe("the extraction version after a PMC section's nested subsections are kept (P10-40)", () => {
  // Text read under 11 folds a PMC section's first nested subsection into its parent; 12 retires it, and the paper is
  // read again. A saved note keeps its passage through the new split by its quote (P10-35).
  it("is past the reading that folded a nested PMC subsection into its parent", () => {
    expect(UPLOAD_CONCEPT_EXTRACTION_VERSION).toBeGreaterThanOrEqual(12);
  });
});

describe("the extraction version after a cut sentence is joined across a page break or a figure (P10-42)", () => {
  // Text read under 12 breaks a sentence with no full stop where a page break or a floating figure falls and the next
  // line opens with a capital (round 4's X-A9); 13 retires it. A saved note keeps its passage by its quote (P10-35).
  it("is past the reading that cut a sentence at a capital after a page break or a figure", () => {
    expect(UPLOAD_CONCEPT_EXTRACTION_VERSION).toBeGreaterThanOrEqual(13);
  });
});

// R-P1 (W9, 2026-11-04): seed reasons named phrases that end on a verb or a
// function word ("electrolyte concentration affects", "canopy density
// affects", "affects cycling stability"). Invented text, shaped like the
// fictional hosted fixtures.
describe("R-P1 phrases never start or end on a verb-like or function word", () => {
  const BOUNDARY = new Set("affects affect affected using used shows show is are was were of for with and the a an to in on after under than how".split(" "));
  const edge = (label: string) => { const t = label.split(" "); return BOUNDARY.has(t[0]) || BOUNDARY.has(t[t.length - 1]); };
  const batteryDoc: ExtractedDocument = {
    title: "", source: "pdf", figureCaptions: [],
    sections: [{ id: "s0", heading: "Body", canonical: "body", text: ("This invented paper studies electrolyte stability in fictional cells. The question is how electrolyte concentration affects cycling stability. " +
      "Discharge affects suspended load in an invented channel. We measured cell capacity using electrochemical cycling. ").repeat(4) }],
  };
  const canopyDoc: ExtractedDocument = {
    title: "", source: "pdf", figureCaptions: [],
    sections: [{ id: "s0", heading: "Body", canonical: "body", text: "The question is how canopy density affects water retention after rain in fictional trees. Canopy moisture was logged. ".repeat(4) }],
  };

  it("trims boundary verbs and function words, keeping the phrase they wrapped", () => {
    const battery = extractUploadConcepts(batteryDoc).map((c) => c.label);
    const canopy = extractUploadConcepts(canopyDoc).map((c) => c.label);
    for (const label of [...battery, ...canopy]) expect(edge(label), label).toBe(false);
    expect(battery).toEqual(expect.arrayContaining(["electrolyte concentration", "cycling stability", "suspended load"]));
    expect(battery).not.toEqual(expect.arrayContaining(["electrolyte concentration affects"]));
    expect(canopy).toEqual(expect.arrayContaining(["canopy density", "water retention"]));
  });
  it("drops a phrase whose trimmed rest is below the minimum, and lists each trimmed phrase once", () => {
    const doc: ExtractedDocument = { title: "", source: "pdf", figureCaptions: [], sections: [{ id: "s0", heading: "Body", canonical: "body", text: "Density affects. Retention after. Glacier meltwater affects glacier meltwater. ".repeat(3) }] };
    const labels = extractUploadConcepts(doc).map((c) => c.label);
    expect(labels).not.toContain("density");
    expect(labels).not.toContain("retention");
    expect(labels.filter((label) => label === "glacier meltwater")).toHaveLength(1);
    for (const label of labels) expect(edge(label), label).toBe(false);
  });
});

// W11 R-C3 (Round-1 scorecard C3): object/method recognition is not
// materials-science-only. Invented sentences from five other fields; each
// names its method, so at least one phrase per text must come out as a
// "method" facet (rule-based cues only — no model, no taxonomy lookup).
describe("R-C3 method recognition beyond materials science", () => {
  const body = (text: string): ExtractedDocument => ({
    title: "", source: "pdf", figureCaptions: [],
    sections: [{ id: "s0", heading: "Body", canonical: "body", text: `${text} `.repeat(2) }],
  });
  const cases: [string, string[]][] = [
    ["We measured turbidity with acoustic doppler profilers and sediment traps.", ["acoustic doppler profilers"]],
    ["We measured bleaching using underwater photogrammetry and temperature loggers.", ["underwater photogrammetry", "temperature loggers"]],
    ["We measured queue length using loop detectors and microsimulation.", ["loop detectors"]],
    ["We measured nitrate flux using isotope tracing and gas chromatography.", ["isotope tracing", "gas chromatography"]],
    ["We measured leaf area and canopy moisture using optical imaging and field sensors.", ["optical imaging", "field sensors"]],
  ];

  for (const [sentence, methods] of cases) {
    it(`recognizes the method in "${sentence}"`, () => {
      const concepts = extractUploadConcepts(body(sentence));
      const methodLabels = concepts.filter((c) => c.facet === "method").map((c) => c.label);
      expect(methodLabels.length, sentence).toBeGreaterThan(0);
      expect(methodLabels).toEqual(expect.arrayContaining(methods));
    });
  }

  it("keeps what was measured out of the method facet", () => {
    const facet = (sentence: string, label: string) => extractUploadConcepts(body(sentence)).find((c) => c.label === label)?.facet;
    expect(facet(cases[2][0], "queue length")).toBe("topic");
    expect(facet(cases[4][0], "leaf area")).toBe("topic");
    expect(facet(cases[4][0], "canopy moisture")).toBe("topic");
    // An object cue: the thing the method was applied to, not the method.
    expect(facet(cases[0][0], "sediment traps")).toBe("material");
    expect(facet(cases[3][0], "nitrate flux")).toBe("material");
  });

  it("did not bump the extraction version itself (manager ruling: cue lists only); R-C3b took it past 14", () => {
    expect(UPLOAD_CONCEPT_EXTRACTION_VERSION).toBeGreaterThan(14);
  });
});

// W20 R-C3b (Round-2 scorecard C3): R-P1 trims only a phrase's edges, so the
// Profile seed card still printed topics with a verb inside ("density affects
// water", "denser foliage retained", "concentration maintained capacity").
// No facet label may hold a verb anywhere; the noun-phrase pieces around it
// stay, and a known term whose later word only looks like a participle is
// kept. Invented text shaped like the fictional hosted fixtures.
describe("R-C3b no facet label holds a verb (W20)", () => {
  // Independent of the module: the R-P1/R-C18 list, and a past participle after the first word.
  const LISTED = new Set("affects affect affected after reduces maintains retains".split(" "));
  const verbInside = (label: string) => label.split(" ").some((word, i) => LISTED.has(word) || (i > 0 && /^[a-z]{3,}[^e]ed$/.test(word)));
  const body = (text: string): ExtractedDocument => ({ title: "", source: "pdf", figureCaptions: [], sections: [{ id: "s0", heading: "Body", canonical: "body", text: `${text} `.repeat(4) }] });
  const canopy = body("The question is how leaf canopy density affects water retention after rain. In this example denser foliage retained water for longer.");
  const battery = body("The question is how electrolyte concentration affects cycling stability. In this example one concentration maintained capacity for more cycles. Grazing pressure reduces plant cover.");

  it("drops every phrase with a verb inside and keeps the noun phrases around it", () => {
    const labels = [...extractUploadConcepts(canopy), ...extractUploadConcepts(battery)].map((c) => c.label);
    for (const label of labels) expect(verbInside(label), label).toBe(false);
    for (const fragment of ["density affects water", "denser foliage retained", "foliage retained water", "retention after rain",
      "concentration affects cycling", "concentration maintained capacity", "pressure reduces plant"]) expect(labels).not.toContain(fragment);
    expect(labels).toEqual(expect.arrayContaining(["leaf canopy density", "water retention", "electrolyte concentration", "cycling stability", "grazing pressure", "plant cover"]));
  });

  it("never invents a word: every label is a run of words from the text", () => {
    for (const doc of [canopy, battery]) {
      const text = ` ${doc.sections[0].text.toLowerCase().replace(/[^a-z\s]/g, " ").replace(/\s+/g, " ")} `;
      for (const { label } of extractUploadConcepts(doc)) expect(text.includes(` ${label} `), label).toBe(true);
    }
  });

  it("keeps known terms and adjective participles", () => {
    const labels = [
      ...extractUploadConcepts(body("Machine learning and deep learning. Remote sensing of the boundary layer. Layered oxide cathodes.")),
      ...extractUploadConcepts(body("Time resolved spectroscopy of nitrogen doped graphene. Highly ordered pyrolytic graphite. Near infrared spectra.")),
    ].map((c) => c.label);
    expect(labels).toEqual(expect.arrayContaining(["machine learning", "deep learning", "remote sensing", "boundary layer", "layered oxide cathodes",
      "time resolved spectroscopy", "nitrogen doped graphene", "highly ordered pyrolytic", "near infrared spectra"]));
  });

  it("judges a phrase the same way the extractor does", () => {
    for (const label of ["density affects water", "denser foliage retained", "concentration maintained capacity", "retention after rain", "pressure reduces plant"]) expect(holdsVerb(label), label).toBe(true);
    for (const label of ["machine learning", "remote sensing data", "boundary layer", "time resolved spectroscopy", "surface enhanced raman", "nitrogen-doped graphene",
      "near infrared spectra", "doped cathode", "maintained capacity", "particle speed", "electrochemical cycling"]) expect(holdsVerb(label), label).toBe(false);
    for (const term of KNOWN_PARTICIPLE_TERMS) expect(holdsVerb(term), term).toBe(false);
    for (const word of PHRASE_BOUNDARY_WORDS) expect(holdsVerb(`canopy ${word} water`), word).toBe(true);
  });
});

// W20 R-C3b ruling 2: the cached reading of an upload is keyed by this
// number, and a reading kept under 14 was made by the extractor whose
// concepts still held verbs. 15 retires it: the next open is a cache miss
// that reads the stored PDF again (nothing is deleted).
describe("the extraction version after verb-holding phrases left the facets (R-C3b)", () => {
  // PDF garbled text round 3: the PDF reading changed, so the version is 17 (an upload cached under 16 is read again).
  // PDF garbled text round 7: the PDF reading changed again, so the version is 18 (an upload cached under 17 is read again).
  it("is 18", () => {
    expect(UPLOAD_CONCEPT_EXTRACTION_VERSION).toBe(18);
  });

  it("stamps 18 on every concept it extracts", () => {
    expect(extractUploadConcepts(doc).every((c) => c.extractionVersion === 18)).toBe(true);
  });
});
