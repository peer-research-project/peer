import { renderToStaticMarkup } from "react-dom/server";
import { describe, expect, it } from "vitest";
import { readFileSync } from "node:fs";
import { resolve } from "node:path";
import { ModelRetry } from "./model-retry";

// 2-B5-04: where a lone "Submitted" would stand, the question area says the model did not finish, with one retry.
describe("ModelRetry", () => {
  it("with a question: says the answer did not finish and offers Try again", () => {
    const html = renderToStaticMarkup(<ModelRetry hasQuestion onRetry={() => {}} />);
    expect(html).toContain("The model did not finish this answer.");
    expect(html).toContain("Try again");
  });

  it("with no question: only the retry (the cause is in the availability line)", () => {
    const html = renderToStaticMarkup(<ModelRetry hasQuestion={false} onRetry={() => {}} />);
    expect(html).not.toContain("did not finish this answer");
    expect(html).toContain("Try again");
  });

  it("is drawn by the page right after the answers, only while the model has failed", () => {
    const source = readFileSync(resolve(process.cwd(), "src/app/papers/[id]/page.tsx"), "utf8");
    expect(source).toContain("const modelRetry = model.failed ? <ModelRetry");
    expect(source.indexOf("{modelRetry}")).toBeGreaterThan(source.indexOf("{answers}</div>"));
  });
});
