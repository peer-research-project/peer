// 2-B5-01 / 2-B5-04: a model that was asked and did not finish says why, and the reader can ask again once.
// The stream is a stub; the hook runs on `test-support/hook-runtime`. Nothing leaves the process.
import { beforeEach, afterEach, describe, expect, it, vi } from "vitest";

vi.mock("react", async (importOriginal) => {
  const actual = await importOriginal<typeof import("react")>();
  const { hookRuntime } = await import("@/test-support/hook-runtime");
  return { ...actual, ...hookRuntime.hooks };
});

const net = vi.hoisted(() => ({ calls: 0, replies: [] as Array<Record<string, unknown>> }));
vi.mock("@/lib/papers/report-stream", () => ({
  streamPaperReport: async function* () {
    const reply = net.replies[Math.min(net.calls, net.replies.length - 1)];
    net.calls += 1;
    yield { type: "mode", aiMode: "tier2" };
    yield { type: "stage", stage: "reading", label: "Reading it", pct: 35 };
    yield { type: "report", report: reply };
  },
}));
vi.mock("@/lib/api", () => ({ apiFetch: async () => ({ noLlm: true }) }));
vi.mock("@/components/profile-sync", () => ({
  useSyncGate: (select: (state: { authOutcome: string }) => unknown) => select({ authOutcome: "signed-in" }),
}));

import { useEffect } from "react";
import { hookRuntime } from "@/test-support/hook-runtime";
import { defaultProfile, type Paper, type UserProfile } from "@/types";
import { useModelReport, type ModelReportState } from "./use-model-report";

function memoryStorage(): Storage {
  const items = new Map<string, string>();
  return {
    get length() {
      return items.size;
    },
    clear: () => items.clear(),
    getItem: (key) => items.get(key) ?? null,
    key: (index) => [...items.keys()][index] ?? null,
    removeItem: (key) => void items.delete(key),
    setItem: (key, value) => void items.set(key, String(value)),
  };
}
const quietWindow = Object.assign(Object.create(globalThis) as object, {
  addEventListener: () => {},
  removeEventListener: () => {},
});
const profile: UserProfile = { ...defaultProfile, feedAiProvider: "anthropic", feedAiApiKey: "placeholder-not-a-key", deepReportEnabled: true };
const paper: Paper = {
  id: "upload:0123456789abcdef",
  title: "An Invented Paper About Seaweed Mulch",
  authors: [],
  relevanceReason: "",
  venue: "",
  source: "other",
  summaryIntro: "",
  summaryExperimentKeywords: [],
  summaryResultDiscussion: "",
  isSaved: false,
  revision: 1,
  textStatus: "ok",
};
const EMPTY = { noLlm: true, depth: "fallback", skim: [], whatItProposes: { summary: "", methods: [] }, resultsAndSignificance: { summary: "", keyResults: [] }, provenance: { basis: "model-abstract", droppedClaims: 0 } };
const GOOD = { ...EMPTY, noLlm: false, depth: "deep", whatItProposes: { summary: "Invented.", methods: [] }, provenance: { basis: "model-fulltext", droppedClaims: 0 } };

async function run(replies: Array<Record<string, unknown>>, retryOnFailure: boolean) {
  net.calls = 0;
  net.replies = replies;
  const history: Array<Pick<ModelReportState, "failed" | "failureReason" | "report">> = [];
  let retried = false;
  const opened = await hookRuntime.mount(() => {
    const state = useModelReport({ paper, profile, questions: [] });
    history.push({ failed: state.failed, failureReason: state.failureReason, report: state.report });
    useEffect(() => {
      if (state.failed && retryOnFailure && !retried) {
        retried = true;
        state.retry();
      }
    // eslint-disable-next-line react-hooks/exhaustive-deps -- a test probe that acts once, when the failure first shows
    }, [state.failed]);
    return state;
  });
  opened.unmount();
  return history;
}

describe("useModelReport — the cause of a failure and Try again (2-B5-01, 2-B5-04)", () => {
  beforeEach(() => vi.stubGlobal("localStorage", memoryStorage()));
  beforeEach(() => vi.stubGlobal("window", quietWindow));
  afterEach(() => {
    vi.unstubAllGlobals();
    vi.restoreAllMocks();
  });

  it("carries the server's reason on the failed state", async () => {
    const history = await run([{ ...EMPTY, failureReason: "timeout" }], false);
    const last = history[history.length - 1];
    expect(last.failed).toBe(true);
    expect(last.failureReason).toBe("timeout");
    expect(net.calls).toBe(1);
  });

  it("has no reason for a failure nobody explained (an older server or report): today's line", async () => {
    const history = await run([EMPTY], false);
    const last = history[history.length - 1];
    expect(last.failed).toBe(true);
    expect(last.failureReason).toBeUndefined();
  });

  it("asks again once when the reader says Try again, and shows the report that then arrives", async () => {
    const history = await run([{ ...EMPTY, failureReason: "provider_error" }, GOOD], true);
    expect(net.calls).toBe(2);
    expect(history.some((h) => h.failed && h.failureReason === "provider_error")).toBe(true);
    const last = history[history.length - 1];
    expect(last.failed).toBe(false);
    expect(last.report).not.toBeNull();
  });
});
