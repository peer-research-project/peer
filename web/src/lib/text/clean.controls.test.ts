import { describe, expect, it } from "vitest";
import { cleanDisplayText, cleanPaperText } from "./clean";

// 1-B1-03: C0/C1 control characters never reach the reader.
describe("cleanText strips control characters (1-B1-03)", () => {
  it("removes them (not replacing with a space) in both cleaners", () => {
    const dirty = "Uni\u001Dver\u0000sity \u0008of\u001B \u001E\u001F Duss\u007Feldorf\u009F";
    expect(cleanPaperText(dirty)).toBe("University of Dusseldorf");
    expect(cleanDisplayText(dirty)).toBe("University of Dusseldorf");
  });

  it("keeps tab and newline", () => {
    expect(cleanPaperText("a\tb\nc")).toBe("a b\nc");
  });

  it("keeps ordinary non-ASCII text", () => {
    expect(cleanPaperText("Düsseldorf 650 °C ± 2")).toBe("Düsseldorf 650 °C ± 2");
  });
});
