import { afterEach, describe, expect, it, vi } from "vitest";
import type { Paper } from "@/types";
import type { DigestProvider } from "@/lib/llm/providers/types";
import type { ExtractedDocument } from "./html-text";
import { generateDeepReport } from "./deep-report";
import { emptyReport, sanitizePaperReport } from "./report";
import { BudgetExhaustedError } from "@/lib/llm/call-budget";

// 2-B5-01 / 2-B5-03: a deep read that fails says why — never the error's text, never any of the paper.
const paper: Paper = {
  id: "openalex:Wfail",
  title: "A short test paper",
  authors: ["A. Researcher"],
  relevanceReason: "Matches.",
  venue: "Test Venue",
  source: "other",
  summaryIntro: "",
  summaryExperimentKeywords: [],
  summaryResultDiscussion: "",
  isSaved: false,
};
const doc: ExtractedDocument = {
  sections: [{ id: "s0", heading: "Introduction", canonical: "introduction", text: "A short body of text." }],
  figureCaptions: [],
  source: "pdf",
  pageCount: 2,
};

function providerThat(generate: () => Promise<string>): DigestProvider {
  return {
    id: "gemini",
    generateDigest: async () => ({ bullets: [] }),
    testConnection: async () => ({ ok: true }),
    generateJsonText: generate,
  };
}

afterEach(() => vi.restoreAllMocks());

describe("generateDeepReport tells why it came back empty", () => {
  it.each([
    ["a time-out", () => Promise.reject(new DOMException("took 20000ms", "TimeoutError")), "timeout"],
    ["a spent budget", () => Promise.reject(new BudgetExhaustedError()), "timeout"],
    ["an HTTP error", () => Promise.reject(new Error("OpenAI API error 429: slow down")), "provider_error"],
    ["a reply that is not JSON", () => Promise.resolve("I could not do that, sorry."), "bad_reply"],
  ] as const)("%s -> %s", async (_name, generate, reason) => {
    vi.spyOn(console, "error").mockImplementation(() => {});
    const warn = vi.spyOn(console, "warn").mockImplementation(() => {});
    const seen: string[] = [];
    const report = await generateDeepReport({ paper, doc, provider: providerThat(generate), onFailure: (r) => seen.push(r) });
    expect(report).toBeNull();
    expect(seen).toEqual([reason]);
    if (reason === "bad_reply") {
      // The length of the reply is logged, none of its text.
      const line = warn.mock.calls.map((c) => String(c[0])).find((l) => l.includes("was not JSON"));
      expect(line).toContain(`(length ${"I could not do that, sorry.".length})`);
      expect(line).not.toContain("sorry");
    }
  });

  it("calls onFailure for no other result", async () => {
    const seen: string[] = [];
    const ok = JSON.stringify({ skim: [], whatItProposes: { summary: "", methods: [] }, resultsAndSignificance: { summary: "", keyResults: [] } });
    const report = await generateDeepReport({ paper, doc, provider: providerThat(() => Promise.resolve(ok)), onFailure: (r) => seen.push(r) });
    expect(report).not.toBeNull();
    expect(seen).toEqual([]);
  });
});

describe("the failure reason on the empty report", () => {
  it("is carried by emptyReport and survives the sanitizer, only on a noLlm report and only if known", () => {
    expect(emptyReport("fallback", "timeout").failureReason).toBe("timeout");
    expect(emptyReport("fallback").failureReason).toBeUndefined();
    expect(sanitizePaperReport({ ...emptyReport("fallback", "bad_reply") }).failureReason).toBe("bad_reply");
    expect(sanitizePaperReport({ ...emptyReport("fallback"), failureReason: "a guess" }).failureReason).toBeUndefined();
    expect(sanitizePaperReport({ skim: [], failureReason: "timeout" }).failureReason).toBeUndefined();
  });
});
