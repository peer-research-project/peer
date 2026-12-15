import { describe, expect, it, vi } from "vitest";
import { createElement } from "react";
import { renderToStaticMarkup } from "react-dom/server";
import type { Paper } from "@/types";
import type { DigestProvider } from "@/lib/llm/providers/types";
import type { FullTextResult } from "./full-text";
import type { ExtractedDocument } from "./html-text";
import { buildReading } from "./reading";
import { routeAbsence } from "./route-display";
import { explainDocHash, explainMapLines } from "./explain";
import { sectionCorpus } from "./evidence";
import { extractUploadConcepts } from "@/lib/preferences/upload-concepts";
import { readingRoute, ReadingMapView } from "@/components/reader/reading-map";
import { PaperBody } from "@/components/reader/paper-body";

// Ruling 32 (round 7, C-7d): the reference list is the reading's last part, and nothing else of Peer reads it. Invented text only;
// "xylophonic" and "cartilage" appear in the list and nowhere in the paper's own sections.

const LIST_ONLY = "xylophonic";
const ENTRIES = [
  `[1] A. Quillwort, Growth of the xylophonic cell wall, J. Invented Bot. 12 (1990) 345-360.`,
  `[2] C. Rush, The reed and its cartilage, Reedbed Press, Marsh City, 1984.`,
  `[3] D. Fen, Wall thickness under flooding, Ann. Mire Sci. 7 (2001) 1-9.`,
];
const FILLER = "The marsh cells were cycled between the limits the supplier gave and the capacity was measured at each rate. ".repeat(130);

function doc(withReferences: boolean): ExtractedDocument {
  return {
    source: "pdf",
    pageCount: 4,
    figureCaptions: [],
    sections: [
      { id: "s0", heading: "Abstract", canonical: "abstract", text: "We measure the wall of the marsh cell under flooding.", page: 1 },
      { id: "s1", heading: "1 Introduction", canonical: "introduction", text: `The wall of a marsh cell matters. ${FILLER}`, page: 1 },
      { id: "s2", heading: "2 Methods", canonical: "methods", text: `We flooded the cells and measured the wall. ${FILLER}`, page: 2 },
      { id: "s3", heading: "3 Results", canonical: "results", text: "The wall was thicker after flooding by a factor of 1.4, which we found in every trial.", page: 3 },
      { id: "s4", heading: "4 Conclusions", canonical: "conclusion", text: "Flooding thickens the wall of the marsh cell.", page: 3 },
    ],
    ...(withReferences ? { references: { heading: "References", page: 4, entries: ENTRIES } } : {}),
  };
}
const paper: Paper = {
  id: "u1", title: "Marsh cell walls", authors: [], relevanceReason: "", venue: "", source: "other",
  summaryIntro: "We measure the wall of the marsh cell under flooding.", summaryExperimentKeywords: [], summaryResultDiscussion: "", isSaved: false,
};
const readingOf = (withReferences: boolean) =>
  buildReading(paper, { status: "ok", attempts: [], doc: doc(withReferences), sourceLink: { url: "https://example.org/p.pdf", kind: "pdf", label: "doi", rank: 1 } } as FullTextResult, new Date("2026-12-14T00:00:00Z"));

function fakeProvider() {
  const calls: { systemPrompt: string; userPrompt: string }[] = [];
  const provider: DigestProvider = {
    id: "gemini",
    generateDigest: async () => ({ bullets: [] }),
    testConnection: async () => ({ ok: true }),
    generateJsonText: async (args) => {
      calls.push({ systemPrompt: args.systemPrompt, userPrompt: args.userPrompt });
      return "{}";
    },
  };
  return { provider, calls };
}

describe("ruling 32: the reference list stays out of everything but the last part of the reading", () => {
  it("the reading carries the list apart from its body and its map, and nothing else of the reading differs", () => {
    const withList = readingOf(true);
    const without = readingOf(false);
    expect(withList.references).toEqual({ heading: "References", page: 4, entries: ENTRIES });
    expect(without.references).toBeUndefined();
    expect({ ...withList, references: undefined }).toEqual(without);
    // The word counts and the reading time are the sections' own.
    expect(withList.map?.totalMinutes).toBe(without.map?.totalMinutes);
    expect(withList.map?.sections.map((row) => row.words)).toEqual(without.map?.sections.map((row) => row.words));
    expect(JSON.stringify(withList.body)).not.toContain(LIST_ONLY);
    expect(JSON.stringify(withList.map)).not.toContain(LIST_ONLY);
  });

  it("the model's prompts are the same text with the list as without it", async () => {
    const run = async (withReferences: boolean) => {
      // A fresh module each time: the deep report remembers a document's first pass under its hash, and the second run would find it.
      vi.resetModules();
      const { generateDeepReport } = await import("./deep-report");
      const { provider, calls } = fakeProvider();
      await generateDeepReport({ paper, doc: doc(withReferences), provider, questions: ["What did the wall do?"] });
      return calls;
    };
    const withList = await run(true);
    const without = await run(false);
    expect(withList.length).toBeGreaterThan(0);
    expect(withList).toEqual(without);
    expect(JSON.stringify(withList)).not.toContain(LIST_ONLY);

    const lines = (withReferences: boolean) => explainMapLines(doc(withReferences));
    expect(lines(true)).toEqual(lines(false));
    // The explain prompt is the title, the abstract, these map lines and the paragraph around the passage; the list is none of them.
    // The memory's keys are the document's, and the list is not part of it.
    expect(explainDocHash(doc(true))).toBe(explainDocHash(doc(false)));
    expect(sectionCorpus(doc(true))).toEqual(sectionCorpus(doc(false)));
  });

  it("the deep report remembers a paper's first pass under one key, with the list or without it", async () => {
    // Same module, so the memory is shared: the second run finds the first pass the first run made, which it only does when the
    // document's key does not hold the list (the list is not part of what the model reads).
    vi.resetModules();
    const { generateDeepReport } = await import("./deep-report");
    const first = fakeProvider();
    await generateDeepReport({ paper, doc: doc(true), provider: first.provider });
    const second = fakeProvider();
    await generateDeepReport({ paper, doc: doc(false), provider: second.provider });
    expect(first.calls.length).toBeGreaterThan(1);
    expect(second.calls.length).toBeLessThan(first.calls.length);
  });

  it("the concepts of an upload are the same with the list as without it", () => {
    expect(extractUploadConcepts(doc(true))).toEqual(extractUploadConcepts(doc(false)));
  });

  it("a question word only the list holds marks no row, and the paper is still said not to use it", () => {
    const reading = readingOf(true);
    const route = readingRoute(reading, { items: [`Is the ${LIST_ONLY} wall thicker?`], gist: false });
    expect(route).toBeDefined();
    const sections = Object.values(route!.byQuestion[0].sections);
    expect(sections.every((section) => section.hits.every((hit) => hit.term !== LIST_ONLY))).toBe(true);
    const absence = routeAbsence(route);
    expect(absence[0]?.absent.map((term) => term.toString())).toContain(LIST_ONLY);
    // And the same route as the reading without the list.
    const bare = readingRoute(readingOf(false), { items: [`Is the ${LIST_ONLY} wall thicker?`], gist: false });
    expect(JSON.stringify(route)).toBe(JSON.stringify(bare));
  });

  it("the page sets the list last, and a Contents row for it last, with no mark, no words and no tier", () => {
    const reading = readingOf(true);
    const route = readingRoute(reading, { items: [`Is the ${LIST_ONLY} wall thicker?`], gist: false });
    const body = renderToStaticMarkup(createElement(PaperBody, { reading, route }));
    expect(body.lastIndexOf('id="paper-references"')).toBeGreaterThan(body.lastIndexOf('id="paper-section-'));
    expect(body).toContain("Growth of the xylophonic cell wall");
    expect((body.match(/data-reference=""/g) ?? []).length).toBe(3);
    const map = renderToStaticMarkup(createElement(ReadingMapView, { map: reading.map!, route, references: reading.references }));
    const row = map.slice(map.indexOf("data-map-references"));
    expect(row).toContain("References");
    expect(row).toContain("3 entries");
    expect(row).not.toContain("data-route");
    expect(row).not.toMatch(/\d words?\b|\d min\b|mentions/);
    // It is the last row, and the map's own rows (and its summary) are the ones they were.
    expect(map.indexOf("data-map-references")).toBeGreaterThan(map.lastIndexOf('data-map-row="" data-expanded'));
    expect(map).toContain(`${reading.map!.sections.length} section`);
  });

  it("a paper with no list sets none, and no Contents row", () => {
    const reading = readingOf(false);
    expect(renderToStaticMarkup(createElement(PaperBody, { reading }))).not.toContain("paper-references");
    expect(renderToStaticMarkup(createElement(ReadingMapView, { map: reading.map!, references: reading.references }))).not.toContain("data-map-references");
  });
});
