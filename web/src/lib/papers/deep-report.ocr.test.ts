import { describe, expect, it } from "vitest";
import type { Paper } from "@/types";
import type { DigestProvider } from "@/lib/llm/providers/types";
import type { ExtractedDocument } from "./html-text";
import { generateDeepReport, OCR_COPY_RULE } from "./deep-report";

// M7: for a scan's OCR layer every deep-report prompt tells the model to copy evidence as printed, misreads included.
// A clean document's prompts are untouched.
const paper: Paper = {
  id: "openalex:Wocr",
  title: "A scanned paper",
  authors: [],
  relevanceReason: "",
  venue: "",
  source: "other",
  summaryIntro: "",
  summaryExperimentKeywords: [],
  summaryResultDiscussion: "",
  isSaved: false,
};
const FILLER = "This sentence exists only to pad the introduction. ".repeat(250);
function doc(ocrLayer: boolean): ExtractedDocument {
  return {
    sections: [
      { id: "s0", heading: "Introduction", canonical: "introduction", text: FILLER },
      { id: "s1", heading: "Results", canonical: "results", text: "The devosit rate rose with the current." },
    ],
    figureCaptions: [],
    source: "pdf",
    ...(ocrLayer ? { textQuality: { ocrLayer: true } } : {}),
  };
}

async function prompts(d: ExtractedDocument): Promise<string[]> {
  const seen: string[] = [];
  const provider: DigestProvider = {
    id: "gemini",
    generateDigest: async () => ({ bullets: [] }),
    testConnection: async () => ({ ok: true }),
    generateJsonText: async (args) => {
      seen.push(args.userPrompt);
      return "{}";
    },
  };
  await generateDeepReport({ paper, doc: d, provider, questions: ["Does the deposit rate rise?"] });
  return seen;
}

describe("the OCR copy rule in the deep-report prompts (M7)", () => {
  it("is in Pass 1, Pass 1q and Pass 2 for an OCR-layer document", async () => {
    const seen = await prompts(doc(true));
    expect(seen).toHaveLength(3);
    for (const prompt of seen) expect(prompt).toContain(JSON.stringify(OCR_COPY_RULE).slice(1, -1));
    expect(OCR_COPY_RULE).toMatch(/misreads included/);
  });

  it("is in none of them for clean text", async () => {
    const seen = await prompts(doc(false));
    expect(seen).toHaveLength(3);
    for (const prompt of seen) expect(prompt).not.toContain("old OCR software");
  });
});
