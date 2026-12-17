import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { NextRequest } from "next/server";
import type { ReportStreamEvent } from "@/lib/papers/report-stream";

// 2-B5-03: the model calls a request makes run inside the route's time budget, on BOTH paths. The stream's calls
// happen inside its async `start`, after POST has returned, so they are checked separately from the JSON path.
const mocks = vi.hoisted(() => ({
  ownedUpload: vi.fn(),
  resolveProvider: vi.fn(),
  generateDeepReport: vi.fn(),
  buildPaywalledFallback: vi.fn(),
  bindFiguresToReport: vi.fn(),
  getFullText: vi.fn(),
  getFigurePool: vi.fn(),
  generateContent: vi.fn(),
}));
vi.mock("@google/genai", async (importOriginal) => ({
  ...(await importOriginal<typeof import("@google/genai")>()),
  GoogleGenAI: class {
    models = { generateContent: mocks.generateContent };
  },
}));
vi.mock("@/lib/llm/providers/registry", async (importOriginal) => ({
  ...(await importOriginal<typeof import("@/lib/llm/providers/registry")>()),
  resolveProvider: mocks.resolveProvider,
}));
vi.mock("@/lib/papers/upload-access", async (original) => ({
  ...(await original<typeof import("@/lib/papers/upload-access")>()),
  ownedUpload: mocks.ownedUpload,
}));
vi.mock("@/lib/papers/deep-report", () => ({
  generateDeepReport: mocks.generateDeepReport,
  buildPaywalledFallback: mocks.buildPaywalledFallback,
}));
vi.mock("@/lib/papers/figure-binding", () => ({ bindFiguresToReport: mocks.bindFiguresToReport }));
vi.mock("@/lib/papers/full-text", () => ({ getFullText: mocks.getFullText }));
vi.mock("@/lib/figures/extract", () => ({ getFigurePool: mocks.getFigurePool }));

import { POST, maxDuration } from "./route";
import { budgetRemainingMs, failureOf } from "@/lib/llm/call-budget";
import { createGeminiApiProvider } from "@/lib/llm/providers/gemini";
import { resetCounterStoreForTests } from "@/lib/usage/counters";

// No abstract: the abstract-tier fallback has nothing to read, so the deep read's own reason is what stands.
const paper = {
  id: "arxiv:2607.00003",
  title: "A focused paper",
  authors: ["A. Researcher"],
  relevanceReason: "Matches.",
  venue: "Peer Review",
  source: "arxiv" as const,
  summaryExperimentKeywords: [],
  isSaved: false,
};
const doc = { title: paper.title, source: "pdf", sections: [{ heading: "Results", canonical: "results", text: "Body." }], figureCaptions: [] };

function request(accept: string): NextRequest {
  return new NextRequest("http://localhost/api/papers/report", {
    method: "POST",
    headers: { "Content-Type": "application/json", Accept: accept },
    body: JSON.stringify({ paper, deepReport: true }),
  });
}
async function events(response: Response): Promise<ReportStreamEvent[]> {
  return (await response.text()).split("\n").map((l) => l.trim()).filter(Boolean).map((l) => JSON.parse(l) as ReportStreamEvent);
}

beforeEach(() => {
  resetCounterStoreForTests();
  vi.clearAllMocks();
  vi.spyOn(console, "error").mockImplementation(() => {});
  vi.spyOn(console, "warn").mockImplementation(() => {});
  vi.spyOn(console, "log").mockImplementation(() => {});
  mocks.ownedUpload.mockResolvedValue(null);
  mocks.resolveProvider.mockReturnValue({ generateJsonText: vi.fn() });
  mocks.getFullText.mockResolvedValue({ status: "ok", doc, attempts: [] });
  mocks.getFigurePool.mockResolvedValue(null);
});
afterEach(() => {
  vi.useRealTimers();
  vi.restoreAllMocks();
});

describe("the report route's model calls run inside its time budget", () => {
  it.each(["application/x-ndjson", "application/json"])("a deep read sees a budget no larger than maxDuration (%s)", async (accept) => {
    const seen: Array<number | null> = [];
    mocks.generateDeepReport.mockImplementation(async () => {
      // After an await, as the stream's calls are: the budget must still be there.
      await Promise.resolve();
      seen.push(budgetRemainingMs());
      return null;
    });
    const response = await POST(request(accept));
    if (accept.includes("ndjson")) await events(response);
    else await response.json();
    expect(seen).toHaveLength(1);
    expect(seen[0]).not.toBeNull();
    expect(seen[0]!).toBeGreaterThan(maxDuration * 1000 - 10_000);
    expect(seen[0]!).toBeLessThanOrEqual(maxDuration * 1000);
  });

  it("a Gemini chain inside the route stops on a spent budget: the second model is never called, and the reason is timeout", async () => {
    vi.useFakeTimers({ toFake: ["Date"] });
    const provider = createGeminiApiProvider("fake-key");
    mocks.resolveProvider.mockReturnValue(provider);
    // The first attempt hangs until almost the whole 180 s are gone.
    mocks.generateContent.mockImplementation(async () => {
      vi.setSystemTime(Date.now() + 175_000);
      throw Object.assign(new Error("slow"), { name: "TimeoutError" });
    });
    mocks.generateDeepReport.mockImplementation(async (args: { onFailure?: (r: string) => void }) => {
      try {
        await provider.generateJsonText!({ systemPrompt: "s", userPrompt: "u" });
      } catch (err) {
        args.onFailure?.(failureOf(err));
      }
      return null;
    });
    const all = await events(await POST(request("application/x-ndjson")));
    const report = (all.find((e) => e.type === "report") as unknown as { report: Record<string, unknown> }).report;
    expect(mocks.generateContent).toHaveBeenCalledTimes(1);
    expect(report.noLlm).toBe(true);
    expect(report.failureReason).toBe("timeout");
  });
});
