import { renderToStaticMarkup } from "react-dom/server";
import { describe, expect, it } from "vitest";
import { readFileSync } from "node:fs";
import { resolve } from "node:path";
import { sanitizePaperReport } from "@/lib/papers/report";
import { unansweredQuestions } from "./for-your-questions";
import { UnansweredQuestions } from "./model-retry";

// Ruling 18 (round 4): when the reader asked and the report holds no usable entry for a question, the question
// area shows the question, "The model did not answer this question." and "Try again" - never nothing.
const ASKED = ["Does it work at 300 C?", "What is the cost?"];
const reply = (extra: Record<string, unknown>) => ({ depth: "deep", ...extra });
const entry = (question: string, verdict: string) => ({ question, verdict, answers: [], readNext: [] });

describe("unansweredQuestions (ruling 18)", () => {
  it("field missing: every asked question is unanswered", () => {
    const report = sanitizePaperReport(reply({}), { questions: ASKED });
    expect(unansweredQuestions(report, ASKED)).toEqual(ASKED);
  });
  it("empty array: every asked question is unanswered", () => {
    const report = sanitizePaperReport(reply({ forYourQuestions: [] }), { questions: ASKED });
    expect(unansweredQuestions(report, ASKED)).toEqual(ASKED);
  });
  it("unknown verdict: that question is unanswered", () => {
    const report = sanitizePaperReport(reply({ forYourQuestions: [entry(ASKED[0], "maybe"), entry(ASKED[1], "not_addressed")] }), { questions: ASKED });
    expect(unansweredQuestions(report, ASKED)).toEqual([ASKED[0]]);
  });
  it("one of two answered (by its text): only the other is unanswered", () => {
    const report = sanitizePaperReport(reply({ forYourQuestions: [entry(ASKED[1], "partly")] }), { questions: ASKED });
    expect(report.forYourQuestions?.map((e) => e.question)).toEqual([ASKED[1]]);
    expect(unansweredQuestions(report, ASKED)).toEqual([ASKED[0]]);
  });
  it("both answered: nothing", () => {
    const report = sanitizePaperReport(reply({ forYourQuestions: [entry(ASKED[0], "answered"), entry(ASKED[1], "not_addressed")] }), { questions: ASKED });
    expect(unansweredQuestions(report, ASKED)).toEqual([]);
  });
  it("no question asked, no report, or not a deep report: nothing", () => {
    expect(unansweredQuestions(null, ASKED)).toEqual([]);
    expect(unansweredQuestions(sanitizePaperReport(reply({}), {}), [])).toEqual([]);
    expect(unansweredQuestions({ depth: "abstract" }, ASKED)).toEqual([]);
  });
  it("an old cached report with no field behaves the same", () => {
    expect(unansweredQuestions({ depth: "deep" }, ASKED)).toEqual(ASKED);
  });
});

describe("UnansweredQuestions (ruling 18)", () => {
  it("shows the question, the line, and Try again", () => {
    const html = renderToStaticMarkup(<UnansweredQuestions questions={[ASKED[0]]} onRetry={() => {}} />);
    expect(html).toContain(ASKED[0]);
    expect(html).toContain("The model did not answer this question.");
    expect(html).toContain("Try again");
  });
  it("draws nothing when no question is unanswered", () => {
    expect(renderToStaticMarkup(<UnansweredQuestions questions={[]} onRetry={() => {}} />)).toBe("");
  });
  it("is drawn by the page after the retry, not while the model failed", () => {
    const source = readFileSync(resolve(process.cwd(), "src/app/papers/[id]/page.tsx"), "utf8");
    expect(source).toContain("!model.failed ? unansweredQuestions(report, settledQuestions(asked))");
    expect(source.indexOf("<UnansweredQuestions")).toBeGreaterThan(source.indexOf("{modelRetry}"));
  });
});
