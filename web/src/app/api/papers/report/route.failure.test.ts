import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { NextRequest } from "next/server";
import type { ReportStreamEvent } from "@/lib/papers/report-stream";

// 2-B5-01: a deep read that fails sends the empty report with the reason, and a stream that breaks says why.
const mocks = vi.hoisted(() => ({
  ownedUpload: vi.fn(),
  resolveProvider: vi.fn(),
  generateDeepReport: vi.fn(),
  buildPaywalledFallback: vi.fn(),
  bindFiguresToReport: vi.fn(),
  getFullText: vi.fn(),
  getFigurePool: vi.fn(),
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

import { POST } from "./route";
import { resetCounterStoreForTests } from "@/lib/usage/counters";

// No abstract: the abstract-tier fallback has nothing to read, so the deep read's own reason is what stands.
const paper = {
  id: "arxiv:2607.00002",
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
  mocks.ownedUpload.mockResolvedValue(null);
  mocks.resolveProvider.mockReturnValue({ generateJsonText: vi.fn() });
  mocks.getFullText.mockResolvedValue({ status: "ok", doc, attempts: [] });
  mocks.getFigurePool.mockResolvedValue(null);
});
afterEach(() => vi.restoreAllMocks());

describe("the report route says why a deep read failed", () => {
  it.each(["application/x-ndjson", "application/json"])("sends the reason on the empty report (%s)", async (accept) => {
    mocks.generateDeepReport.mockImplementation(async (args: { onFailure?: (r: string) => void }) => {
      args.onFailure?.("timeout");
      return null;
    });
    const response = await POST(request(accept));
    const report = accept.includes("ndjson")
      ? ((await events(response)).find((e) => e.type === "report") as unknown as { report: Record<string, unknown> }).report
      : await response.json();
    expect(report.noLlm).toBe(true);
    expect(report.failureReason).toBe("timeout");
  });

  it("without a reason from the deep read, sends none (nothing is guessed)", async () => {
    mocks.generateDeepReport.mockResolvedValue(null);
    const report = ((await events(await POST(request("application/x-ndjson")))).find((e) => e.type === "report") as unknown as { report: Record<string, unknown> }).report;
    expect(report.noLlm).toBe(true);
    expect(report.failureReason).toBeUndefined();
  });

  it("a stream that breaks after the mode event says what kind of break it was", async () => {
    mocks.getFullText.mockRejectedValue(Object.assign(new Error("slow"), { name: "TimeoutError" }));
    const all = await events(await POST(request("application/x-ndjson")));
    const error = all.find((e) => e.type === "error") as { message: string; reason?: string };
    expect(error.message).toBe("Peer could not finish the report stream.");
    expect(error.reason).toBe("timeout");
  });
});
