import { createElement } from "react";
import { renderToStaticMarkup } from "react-dom/server";
import { describe, expect, it } from "vitest";
import type { ExtractedDocument } from "./html-text";
import { sanitizePaperReport } from "./report";
import { verifyReportEvidence } from "./evidence";
import { questionEntryLines } from "./reading-markdown";
import { ForYourQuestions, unverifiedLine } from "@/components/reader/for-your-questions";
import { FOR_YOUR_QUESTIONS } from "@/components/reader/copy";

// 1-B4-04: when nothing a model quoted can be found, the reader is told WHY: a scan's reading errors, or clean text.
// The verifier decides; the page and the export only say it. The model's own answer text is never shown.
const SENT = "Cracking along the grain boundaries rose with the charge rate in every cell we opened.";
const DOC: ExtractedDocument = {
  source: "pdf",
  figureCaptions: [],
  sections: [{ id: "s0", heading: "3 Results", canonical: "results", text: SENT, page: 4 }],
};
const Q = ["Does cracking rise with the charge rate?"];
const RAW = {
  forYourQuestions: [
    { verdict: "answered", answers: [{ text: "Paraphrase.", evidence: "Cracks went up when the cells were charged faster than before.", sectionId: "s0" }], readNext: [] },
  ],
};

function verified(doc: ExtractedDocument) {
  return verifyReportEvidence(sanitizePaperReport(RAW, { questions: Q }), { abstract: "", doc }).report.forYourQuestions![0];
}

describe("the verifier says why an entry is unverified", () => {
  it("a scan's text layer: reason scan", () => {
    const entry = verified({ ...DOC, textQuality: { ocrLayer: true } });
    expect(entry.verdict).toBe("unverified");
    expect(entry.unverifiedReason).toBe("scan");
  });

  it("clean text: reason text", () => {
    const entry = verified(DOC);
    expect(entry.verdict).toBe("unverified");
    expect(entry.unverifiedReason).toBe("text");
  });

  it("a verified answer carries no reason", () => {
    const raw = { forYourQuestions: [{ verdict: "answered", answers: [{ text: "Yes.", evidence: SENT, sectionId: "s0" }], readNext: [] }] };
    const entry = verifyReportEvidence(sanitizePaperReport(raw, { questions: Q }), { abstract: "", doc: DOC }).report.forYourQuestions![0];
    expect(entry.verdict).toBe("answered");
    expect(entry.unverifiedReason).toBeUndefined();
  });
});

describe("the lines", () => {
  it("scan, text, and the old line for a report cached without a reason", () => {
    expect(unverifiedLine("scan")).toBe(
      "Peer could not check an answer against this PDF. Its text comes from a scan with reading errors, so quotes cannot be matched exactly. Read the marked sections.",
    );
    expect(unverifiedLine("text")).toBe("Peer could not verify an answer in the paper's own words. The paper may still cover it; read the marked sections.");
    expect(unverifiedLine(undefined)).toBe("Peer could not verify an answer in the paper's own words.");
  });

  it("the page and the Markdown export say the same line, and never an answer text", () => {
    const entry = { question: Q[0], verdict: "unverified" as const, unverifiedReason: "scan" as const, answers: [], readNext: [] };
    const text = (html: string) => html.replace(/<[^>]+>/g, "").replace(/&#x27;/g, "'");
    const html = renderToStaticMarkup(createElement(ForYourQuestions, { report: { forYourQuestions: [entry] }, map: undefined }));
    expect(text(html)).toContain(FOR_YOUR_QUESTIONS.unverifiedScan);
    // The Markdown export's writer is the page's own (`questionEntryLines`).
    expect(questionEntryLines(entry).verdict).toBe(FOR_YOUR_QUESTIONS.unverifiedScan);
    expect(questionEntryLines({ ...entry, unverifiedReason: "text" }).verdict).toBe(FOR_YOUR_QUESTIONS.unverifiedText);
    expect(questionEntryLines({ ...entry, unverifiedReason: undefined }).verdict).toBe(FOR_YOUR_QUESTIONS.unverified);
  });
});
