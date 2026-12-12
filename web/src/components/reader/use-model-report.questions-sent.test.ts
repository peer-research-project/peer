// Round 4 (ruling 18 follow-up): `questionsSent` says whether the reader's questions rode the request. It decides
// between "The model did not answer this question." + "Try again" and "Only the abstract was available ... " with no
// retry, so it is pinned here at the hook: true for a deep request with settled questions; false for an abstract-only
// request (the questions are never sent) and for a deep request with no questions.
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

vi.mock("react", async (importOriginal) => {
  const actual = await importOriginal<typeof import("react")>();
  const { hookRuntime } = await import("@/test-support/hook-runtime");
  return { ...actual, ...hookRuntime.hooks };
});

type Event = Record<string, unknown>;
type Script = (body: Record<string, unknown>) => Event[];

const net = vi.hoisted(() => ({
  streamCalls: [] as Array<Record<string, unknown>>,
  jsonCalls: [] as Array<Record<string, unknown>>,
  script: null as unknown,
  /** What the JSON fallback answers. */
  json: null as unknown,
}));

vi.mock("@/lib/papers/report-stream", () => ({
  streamPaperReport: async function* (body: Record<string, unknown>) {
    net.streamCalls.push(body);
    for (const event of (net.script as Script)(body)) yield event;
  },
}));
vi.mock("@/lib/api", () => ({
  apiFetch: async (_path: string, init?: { body?: string }) => {
    net.jsonCalls.push(JSON.parse(init?.body ?? "{}") as Record<string, unknown>);
    return net.json;
  },
}));
vi.mock("@/components/profile-sync", () => ({
  useSyncGate: (select: (state: { authOutcome: string }) => unknown) => select({ authOutcome: "signed-in" }),
}));

import { hookRuntime } from "@/test-support/hook-runtime";
import { emptyReport } from "@/lib/papers/report";
import { buildReading, describeAvailability } from "@/lib/papers/reading";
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

// An invented placeholder, never a key: nothing leaves the process.
const keyed: UserProfile = { ...defaultProfile, feedAiProvider: "gemini", feedAiApiKey: "placeholder-not-a-key", deepReportEnabled: false };
const noKey: UserProfile = { ...defaultProfile, feedAiApiKey: "", deepReportEnabled: false };

/** A standalone uploaded PDF as the page holds it: full text read, no abstract. */
const standalone: Paper = {
  id: "upload:0f1e2d3c4b5a6978",
  title: "An Invented Note on Canopy Water Retention",
  authors: [],
  relevanceReason: "",
  venue: "",
  source: "other",
  summaryIntro: "",
  summaryExperimentKeywords: [],
  summaryResultDiscussion: "",
  isSaved: false,
  textStatus: "ok",
};
/** A public paper with an abstract. */
const withAbstract: Paper = {
  ...standalone,
  id: "arxiv:2611.00001",
  title: "An Invented Study of Seaweed Mulch",
  summaryIntro: "We test seaweed mulch on sandy plots.",
  summaryResultDiscussion: "Mulched plots kept more soil water.",
};
/** A public paper Peer has no abstract for (and no attached PDF). */
const noAbstract: Paper = { ...standalone, id: "openalex:W0000000001", title: "An Invented Course Page" };

const mode = (aiMode: string): Event => ({ type: "mode", aiMode });
const stage = (name: string, pct: number): Event => ({ type: "stage", stage: name, label: name, pct });
const reportOf = (report: unknown): Event => ({ type: "report", report });
const modelReport = (body: Record<string, unknown>) => ({
  noLlm: false,
  depth: body.deepReport ? "deep" : "abstract",
  skim: [],
  whatItProposes: { summary: "Invented.", methods: [] },
  resultsAndSignificance: { summary: "", keyResults: [] },
  provenance: { basis: body.deepReport ? "model-full-text" : "model-abstract", droppedClaims: 0 },
});

/**
 * The route as it streams, stood in for: Tier 0 without a key; with one, the abstract tier asks
 * the model only about an abstract (none: the empty report, no call), and the deep tier reads the
 * full text (`reading`) and asks the model about it.
 */
const route: Script = (body) => {
  if (!body.llmOverride) return [mode("tier0"), stage("done", 100)];
  if (body.deepReport) return [mode("tier2"), stage("source", 10), stage("reading", 35), stage("writing", 75), reportOf(modelReport(body))];
  const paper = body.paper as Paper;
  const abstract = [paper.summaryIntro, paper.summaryResultDiscussion].filter(Boolean).join(" ");
  return [mode("tier1"), stage("writing", 20), reportOf(abstract.trim() ? modelReport(body) : emptyReport("fallback"))];
};

async function open(paper: Paper, profile: UserProfile): Promise<ModelReportState> {
  const opened = await hookRuntime.mount(() => useModelReport({ paper, profile }), { maxRounds: 200 });
  opened.unmount();
  return opened.value;
}

beforeEach(() => {
  vi.stubGlobal("localStorage", memoryStorage());
  vi.stubGlobal("window", quietWindow);
  net.streamCalls.length = 0;
  net.jsonCalls.length = 0;
  net.script = route;
  net.json = emptyReport("fallback");
});
afterEach(() => {
  vi.unstubAllGlobals();
});


async function openWith(paper: Paper, profile: UserProfile, questions: readonly string[]): Promise<ModelReportState> {
  const opened = await hookRuntime.mount(() => useModelReport({ paper, profile, questions }), { maxRounds: 200 });
  opened.unmount();
  return opened.value;
}

beforeEach(() => {
  vi.stubGlobal("localStorage", memoryStorage());
  vi.stubGlobal("window", quietWindow);
  net.streamCalls.length = 0;
  net.jsonCalls.length = 0;
  net.script = route;
  net.json = emptyReport("fallback");
});
afterEach(() => {
  vi.unstubAllGlobals();
});

describe("questionsSent (ruling 18)", () => {
  const asked = ["Does it work at 300 C?"];

  it("a deep request carrying settled questions: true, and the questions are on the wire", async () => {
    const state = await openWith(standalone, keyed, asked);
    expect(net.streamCalls[0].deepReport).toBe(true);
    expect(net.streamCalls[0].questions).toEqual(asked);
    expect(state.questionsSent).toBe(true);
  });

  it("an abstract-only request: false, and no question is sent", async () => {
    const state = await openWith(withAbstract, keyed, asked);
    expect(net.streamCalls[0].deepReport).toBe(false);
    expect(net.streamCalls[0].questions).toBeUndefined();
    expect(state.report?.depth).toBe("abstract");
    expect(state.questionsSent).toBe(false);
  });

  it("a deep request with no questions: false", async () => {
    const state = await openWith(standalone, keyed, []);
    expect(net.streamCalls[0].deepReport).toBe(true);
    expect(state.questionsSent).toBe(false);
  });
});
