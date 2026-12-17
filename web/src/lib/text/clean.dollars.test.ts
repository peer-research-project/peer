import { describe, expect, it } from "vitest";
import { cleanDisplayText, cleanPaperText } from "./clean";
import { isDollarTex, plainMath, splitMath } from "./math";
import { joinProse, type PdfLine } from "@/lib/papers/pdf-outline";

// Round 9 (C-9d, ruling 41): a paragraph that holds two prices ("150 US$ kWh-1 ... 300 US$ kWh-1") lost both dollar signs, because the cleaner
// took the text between two dollar signs on one line for TeX and kept only that text. Round 8 (joinProse keeps a run whole) put the two signs on one line.
// Synthetic prose only (a study of quillwort pods); no sentence of any real paper.

describe("a dollar sign is kept unless the text between two of them is TeX (ruling 41)", () => {
  const prose = "The pods cost 150 US$ kWh-1 in 2015 and later 90 US$ kWh-1 in the open stream.";
  it("keeps both signs of two prices on one line, in both cleaners", () => {
    expect(cleanPaperText(prose)).toBe(prose);
    expect(cleanDisplayText(prose)).toBe(prose);
  });
  it("keeps a price written with the sign first, and the sign that closes a range", () => {
    for (const s of ["A market of > $2.4 billion in 2011, > $8.9 billion in 2015.", "Cost $5-10 and then $20 each.", "Price [sale US$|rent US$] was given."]) {
      expect(cleanPaperText(s)).toBe(s);
    }
  });
  it("still strips the dollars of real TeX", () => {
    expect(cleanDisplayText("$5 \\times 10$ and $\\pm 0.2$")).toBe("5 × 10 and ± 0.2");
    expect(cleanDisplayText("the rate $x$ and $E=mc^2$ held")).toBe("the rate x and E = mc(2) held");
  });
  it("splitMath and plainMath agree: prices stay text, TeX is math", () => {
    expect(isDollarTex(" 5 and US")).toBe(false);
    expect(isDollarTex("x")).toBe(true);
    expect(plainMath("pods at 150 US$ and 90 US$ each")).toBe("pods at 150 US$ and 90 US$ each");
    expect(splitMath("range $5-10 and then $20").every((r) => r.kind === "text")).toBe(true);
    expect(splitMath("Let $x$ be given.").some((r) => r.kind === "math")).toBe(true);
  });
});

describe("the joined paragraph keeps every dollar sign the page prints (ruling 41, end to end)", () => {
  const line = (text: string, y: number): PdfLine => ({ page: 1, text, x: 35, y, size: 10, font: "body" });
  it("keeps the signs of two prices that land on one line after the join", () => {
    const text = joinProse([
      line("The pods were dear: the first lot cost 150 US$ kWh-1 in the first year of the", 700),
      line("study, and a later lot cost 90 US$ kWh-1 once the stream was open to all.", 690),
    ]);
    expect(cleanPaperText(text).split("$")).toHaveLength(3);
  });
});

// Round 10 (C-10c, ruling 45): a pair glued to a word on both outer sides is formula text, not TeX. Synthetic formulas.
describe("a dollar pair glued to a word on both outer sides keeps both signs (ruling 45)", () => {
  const glued = "The film of QzC2O4$yH2O/WkC2O4$yH2O formed first.";
  it("keeps both signs in both cleaners and in splitMath", () => {
    expect(cleanPaperText(glued)).toBe(glued);
    expect(cleanDisplayText(glued)).toBe(glued);
    expect(plainMath(glued)).toBe(glued);
    expect(splitMath(glued).every((r) => r.kind === "text")).toBe(true);
  });
  it("still reads real TeX as math", () => {
    expect(cleanDisplayText("where $x$ is, ($x$), $x$, and $\\alpha$ or $5 \\times 10$")).toBe("where x is, (x), x, and alpha or 5 × 10");
    expect(splitMath("where $x$ is").some((r) => r.kind === "math")).toBe(true);
    expect(splitMath("($x$)").some((r) => r.kind === "math")).toBe(true);
    expect(splitMath("$x$,").some((r) => r.kind === "math")).toBe(true);
  });
});
