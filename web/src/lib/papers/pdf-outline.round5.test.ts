import { describe, expect, it } from "vitest";
import { headingOf, type PdfLine } from "./pdf-outline";

// Round 5 (C-5b, ruling 24): synthetic rows only.

function line(text: string, at: Partial<PdfLine> = {}): PdfLine {
  return { page: 1, text, x: 100, y: 500, size: 10, font: "body", ...at };
}
const BODY = { size: 10, font: "body" };

describe("item 1 (A4 N3): a sub-section heading made mostly of a number and a formula is a heading", () => {
  it("takes the number-and-formula rows of a chemistry paper", () => {
    expect(headingOf(line("3.2.2. O2 \u2013LiCoO\u2082", { size: 10.4 }), BODY)).toBe("3.2.2. O2 \u2013LiCoO\u2082");
    expect(headingOf(line("3.2.3. P3- and O3 phases", { size: 10.4 }), BODY)).toBe("3.2.3. P3- and O3 phases");
    expect(headingOf(line("3.2.1. P2 \u2013Na2 / 3 CoO\u2082", { size: 10.4 }), BODY)).toBe("3.2.1. P2 \u2013Na2 / 3 CoO\u2082");
  });

  it("still refuses a row of figures that happens to start with a point number, and a plain-number one", () => {
    expect(headingOf(line("3.2.2. 10 20 30 40 50 60", { size: 10.4 }), BODY)).toBeNull();
    // a plain integer number is judged by the whole row, as before (a list item or a page number with a code)
    expect(headingOf(line("9 I0 ii"), BODY)).toBeNull();
  });
});
