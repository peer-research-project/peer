import { describe, expect, it } from "vitest";
import { bucketInheritor, dropStrayHeadings, isOrdinalHeading, numbersHeading } from "./html-text";
import { readingMapOf, type ReadableSection } from "./reading-map";

// 2-B7-02 (G2): "(1)", "(a)", "(iv)" headings are children of the nearest numbered heading. Every text is invented.

describe("ordinal headings (2-B7-02)", () => {
  it("reads (1), (a), (iv) as ordinals and not a number or a word", () => {
    for (const h of ["(1) Morphology of powders", "(a) Cells", "(iv) Limits"]) expect(isOrdinalHeading(h)).toBe(true);
    for (const h of ["1. Morphology", "Morphology (1)", "(see) the cells", "(12345) Long"]) expect(isOrdinalHeading(h)).toBe(false);
  });

  it("numbers a part under a numbered heading, and keeps the empty numbered heading above them", () => {
    expect(numbersHeading("III. Results and Discussion", "(1) Morphology of powders")).toBe(true);
    expect(numbersHeading("Results", "(1) Morphology of powders")).toBe(false);
    const kept = dropStrayHeadings([
      { heading: "III. Results and Discussion", text: "" },
      { heading: "(1) Morphology of powders", text: "Particles were round." },
    ]);
    expect(kept.map((s) => s.heading)).toEqual(["III. Results and Discussion", "(1) Morphology of powders"]);
  });

  it("gives the (1) heading the bucket of the numbered heading above it, unless it names a structural one", () => {
    const inherit = bucketInheritor();
    expect(inherit("III. Results and Discussion", "results")).toBe("results");
    expect(inherit("(1) Morphology of powders", "body")).toBe("results");
    expect(inherit("(2) Limitations", "limitations")).toBe("limitations");
  });

  it("puts the (1) rows one level under the numbered row in the Contents map", () => {
    const row = (id: string, heading: string, canonical: string): ReadableSection => ({
      id,
      section: { id, heading, canonical, text: "Some words here." },
      paragraphs: ["Some words here."],
      equations: [],
    });
    const map = readingMapOf([
      row("s0", "II. Experimental Procedure", "methods"),
      row("s1", "III. Results and Discussion", "results"),
      row("s2", "(1) Morphology of powders", "results"),
      row("s3", "(2) Solubility", "results"),
      row("s4", "IV. Conclusions", "conclusion"),
    ]);
    expect(map.sections.map((r) => r.level)).toEqual([1, 1, 2, 2, 1]);
    expect(map.sections[2].parentId).toBe("s1");
  });
});
