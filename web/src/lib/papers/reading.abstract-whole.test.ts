import { describe, expect, it } from "vitest";
import type { Paper } from "@/types";
import type { FullTextResult } from "./full-text";
import type { ExtractedDocument } from "./html-text";
import { buildReading, wholeAbstractOf } from "./reading";
import { ABSTRACT_LINE_MAX, abstractLine } from "./skim";

// Ruling 32 (round 7, C-7d): the reading page shows the whole abstract. An upload stores only the abstract line (`abstractLine`,
// 1,200 characters at a sentence's end, the line a feed card may show); the reading is built with the document, whose abstract
// section holds all of it. Invented text.

const SENTENCES = Array.from({ length: 14 }, (_, i) => `Sentence number ${i + 1} says how the invented marsh cell wall thickened when the stack was flooded for hours.`);
const WHOLE = SENTENCES.join(" ");
const doc: ExtractedDocument = {
  source: "pdf",
  pageCount: 2,
  figureCaptions: [],
  sections: [
    { id: "s0", heading: "Abstract", canonical: "abstract", text: WHOLE, page: 1 },
    { id: "s1", heading: "1 Introduction", canonical: "introduction", text: "The wall of a marsh cell matters a great deal to the marsh.", page: 1 },
  ],
};
const fullText = { status: "ok", attempts: [], doc, sourceLink: { url: "https://example.org/p.pdf", kind: "pdf", label: "doi", rank: 1 } } as FullTextResult;
const paperWith = (summaryIntro: string): Paper => ({
  id: "u1", title: "T", authors: [], relevanceReason: "", venue: "", source: "other",
  summaryIntro, summaryExperimentKeywords: [], summaryResultDiscussion: "", isSaved: false,
});

describe("ruling 32: the whole abstract on the reading page", () => {
  it("the stored line is capped, as the feed card reads it, and the reading sets the whole abstract", () => {
    expect(WHOLE.length).toBeGreaterThan(ABSTRACT_LINE_MAX);
    const stored = abstractLine(WHOLE);
    expect(stored.length).toBeLessThanOrEqual(ABSTRACT_LINE_MAX);
    expect(stored.length).toBeLessThan(WHOLE.length);
    const reading = buildReading(paperWith(stored), fullText, new Date("2026-12-14T00:00:00Z"));
    expect(reading.abstract.sentences).toEqual(SENTENCES);
    expect(reading.abstract.introCount).toBe(SENTENCES.length);
    // The page sets exactly these sentences (`PaperWords` prints `reading.abstract.sentences`, behind its Abstract disclosure).
    expect(reading.abstract.marks.every((mark) => mark < SENTENCES.length)).toBe(true);
  });

  it("without the document (the first paint) the reading still shows what the record holds", () => {
    const stored = abstractLine(WHOLE);
    expect(buildReading(paperWith(stored), null, new Date("2026-12-14T00:00:00Z")).abstract.sentences.join(" ")).toBe(stored);
  });

  it("a record's abstract that is not the document's first words is left as it is", () => {
    expect(wholeAbstractOf("A feed paper's own abstract, written by its publisher.", doc)).toBe("A feed paper's own abstract, written by its publisher.");
    expect(wholeAbstractOf("", doc)).toBe("");
    expect(wholeAbstractOf(abstractLine(WHOLE), { ...doc, sections: doc.sections.slice(1) })).toBe(abstractLine(WHOLE));
    // An abstract that fits is already whole.
    expect(wholeAbstractOf(SENTENCES[0], { ...doc, sections: [{ ...doc.sections[0], text: SENTENCES[0] }] })).toBe(SENTENCES[0]);
  });

  it("a first sentence cut with an ellipsis is still the start of the whole", () => {
    const long = `${"word ".repeat(300).trim()}. Then a second sentence follows it.`;
    const stored = abstractLine(long);
    expect(stored.endsWith("…")).toBe(true);
    expect(wholeAbstractOf(stored, { ...doc, sections: [{ ...doc.sections[0], text: long }] })).toBe(long);
  });

  it("the feed card's line stays capped: abstractLine is unchanged", () => {
    expect(abstractLine(WHOLE).length).toBeLessThanOrEqual(ABSTRACT_LINE_MAX);
    expect(abstractLine("A short abstract.")).toBe("A short abstract.");
  });
});
