import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

// 2-B5-03: model calls take their timeout from the request's remaining budget.
const generateContentMock = vi.hoisted(() => vi.fn());
vi.mock("@google/genai", async (importOriginal) => ({
  ...(await importOriginal<typeof import("@google/genai")>()),
  GoogleGenAI: class {
    models = { generateContent: generateContentMock };
  },
}));

import {
  attemptTimeoutMs,
  BudgetExhaustedError,
  BUDGET_SAFETY_MARGIN_MS,
  budgetRemainingMs,
  outcomeLabel,
  runWithCallBudget,
} from "./call-budget";
import { createGeminiApiProvider, GEMINI_API_CHAIN_IDS } from "./providers/gemini";
import { createOpenAIProvider } from "./providers/openai";

describe("attemptTimeoutMs", () => {
  it("is the provider's own cap outside any budget", () => {
    expect(budgetRemainingMs()).toBeNull();
    expect(attemptTimeoutMs(15_000)).toBe(15_000);
  });

  it("is the budget minus the margin inside one, raising a short cap", () => {
    let t = 0;
    runWithCallBudget(180_000, () => {
      expect(attemptTimeoutMs(15_000)).toBe(180_000 - BUDGET_SAFETY_MARGIN_MS);
      t = 100_000;
      expect(attemptTimeoutMs(15_000)).toBe(80_000 - BUDGET_SAFETY_MARGIN_MS);
    }, () => t);
  });

  it("never exceeds the long cap, and throws when the budget is spent", () => {
    let t = 0;
    runWithCallBudget(180_000, () => {
      expect(attemptTimeoutMs(15_000, 120_000)).toBe(120_000);
      t = 175_000;
      expect(() => attemptTimeoutMs(15_000, 120_000)).toThrow(BudgetExhaustedError);
    }, () => t);
  });
});

describe("outcomeLabel", () => {
  it("names a kind and a status, never a message", () => {
    expect(outcomeLabel(new DOMException("secret prompt text", "TimeoutError"))).toBe("timeout");
    expect(outcomeLabel(new Error("OpenAI API error 429: quote of the prompt"))).toBe("http 429");
    expect(outcomeLabel(Object.assign(new Error("x"), { status: 503 }))).toBe("http 503");
    expect(outcomeLabel(new BudgetExhaustedError())).toBe("budget-spent");
    expect(outcomeLabel(new Error("boom"))).toBe("error");
  });
});

describe("the Gemini fallback chain under a budget", () => {
  beforeEach(() => {
    generateContentMock.mockReset();
    vi.spyOn(console, "log").mockImplementation(() => {});
    vi.spyOn(console, "warn").mockImplementation(() => {});
  });
  afterEach(() => vi.restoreAllMocks());

  it("gives every attempt at most what is left, and stops once the budget is spent", async () => {
    let t = 0;
    const timeouts: number[] = [];
    generateContentMock.mockImplementation(async (req: { config: { httpOptions: { timeout: number } } }) => {
      timeouts.push(req.config.httpOptions.timeout);
      t += req.config.httpOptions.timeout; // each attempt hangs until its own timeout
      throw Object.assign(new Error("slow"), { name: "TimeoutError" });
    });
    const provider = createGeminiApiProvider("fake-key");
    await expect(
      runWithCallBudget(
        180_000,
        () => provider.generateJsonText!({ systemPrompt: "s", userPrompt: "u" }),
        () => t,
      ),
    ).rejects.toBeInstanceOf(BudgetExhaustedError);
    expect(timeouts[0]).toBe(120_000);
    // The second attempt only gets what remains; the chain never runs past the deadline.
    expect(timeouts[1]).toBe(180_000 - 120_000 - BUDGET_SAFETY_MARGIN_MS);
    expect(t).toBeLessThanOrEqual(180_000 - BUDGET_SAFETY_MARGIN_MS);
    expect(timeouts.length).toBeLessThan(GEMINI_API_CHAIN_IDS.length + 1);
    expect(generateContentMock.mock.calls.length).toBe(timeouts.length);
  });
});

describe("a fixed-cap provider under a budget", () => {
  afterEach(() => vi.restoreAllMocks());

  it("lifts the 15 s cap to the budget and logs a failure without any content", async () => {
    const fetchMock = vi.fn(async (_url: string, init: { signal: AbortSignal }) => {
      expect(init.signal).toBeInstanceOf(AbortSignal);
      return new Response("quoted prompt SECRET", { status: 429 });
    });
    vi.stubGlobal("fetch", fetchMock);
    const timeoutSpy = vi.spyOn(AbortSignal, "timeout");
    const log = vi.spyOn(console, "log").mockImplementation(() => {});
    const provider = createOpenAIProvider("fake-key");
    await expect(
      runWithCallBudget(180_000, () => provider.generateJsonText!({ systemPrompt: "s", userPrompt: "u" })),
    ).rejects.toThrow();
    // Real clock: a few ms of the 180 s are already gone.
    const used = timeoutSpy.mock.calls[0][0] as number;
    expect(used).toBeGreaterThan(169_000);
    expect(used).toBeLessThanOrEqual(180_000 - BUDGET_SAFETY_MARGIN_MS);
    const line = log.mock.calls.map((c) => String(c[0])).find((l) => l.startsWith("[llm] openai"));
    expect(line).toMatch(/outcome=http-429 \d+ms ERR$/);
    expect(line).not.toMatch(/SECRET/);

    // Outside a budget the short cap is unchanged.
    timeoutSpy.mockClear();
    await expect(provider.generateJsonText!({ systemPrompt: "s", userPrompt: "u" })).rejects.toThrow();
    expect(timeoutSpy).toHaveBeenCalledWith(15_000);
    vi.unstubAllGlobals();
  });
});
