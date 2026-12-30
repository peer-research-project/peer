import { readFileSync } from "node:fs";
import { describe, expect, it } from "vitest";

// The owner, 2026-12-29: the paper's text is set full, both edges even, in one column and in Book view.
const read = (name: string) => readFileSync(new URL(name, import.meta.url), "utf8").replace(/\r\n/g, "\n");
const ruleOf = (css: string, selector: string) => {
  const at = css.indexOf(`${selector} {`);
  expect(at, selector).toBeGreaterThan(-1);
  return css.slice(at, css.indexOf("}", at));
};

describe("the paper's text is justified", () => {
  const page = read("./paper-body-reading.css");
  const body = ruleOf(page, '.reading-scaled #paper-body section[id^="paper-section-"] > div');
  const copy = ruleOf(read("./book-reader.css"), ".reading-scaled .reader-book-snapshot section[data-book-snapshot-section] > div");

  it("sets the sections and the abstract full, with words broken at the line's end", () => {
    for (const rule of [body, ruleOf(page, "\n.reader-abstract-prose")]) {
      expect(rule).toContain("text-align: justify;");
      expect(rule).toContain("hyphens: auto;");
    }
  });

  it("sets the page-turn's copy exactly as the page, or the lines would jump at every turn", () => {
    const declarations = (rule: string) => rule.slice(rule.indexOf("{") + 1).trim();
    expect(declarations(copy)).toBe(declarations(body));
  });

  it("leaves figures, tables, listings, buttons and formulas as they were, with a rule of no weight", () => {
    const rule = ruleOf(page, ":where(#paper-body, [data-book-snapshot-body]) :where(figure, table, pre, button, .reader-equation)");
    expect(rule).toContain("text-align: left;");
    expect(rule).toContain("hyphens: manual;");
  });
});
