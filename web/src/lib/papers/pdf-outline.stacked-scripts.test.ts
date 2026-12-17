import { describe, expect, it } from "vitest";
import { unmappedFontPdf } from "./font-repair.test-helper";
import { extractPdfTextFromBytes } from "./pdf-text";

// Round 4, A3 defect 6: a subscript and a superscript printed one above the other at the same x ("nu" with m under it
// and 2/3 over it) were cut apart by the sort on x and read "n ²m/3". Synthetic PDFs only (ruling 9).

const h = (text: string, top: number, x = 72, size = 11) => ({ font: "H" as const, text, x, top, size });
function paper(row: ReturnType<typeof h>[]) {
  return unmappedFontPdf(
    { name: "CMR10", glyphs: [{ code: 65, width: 500 }], namePrefix: "uni" },
    null,
    [
      h("Reading Papers With A Question In Mind", 80, 72, 18),
      h("Abstract", 130, 72, 14),
      h("We study how readers find the few sentences that answer their question.", 150),
      h("A map of the paper before reading shortens the search considerably.", 164),
      h("1 Introduction", 210),
      h("Every paper is a haystack and the reader is looking for a few needles in it.", 240),
      ...row,
      h("Without a map, the only strategy is to read everything from the first page.", 300),
      h("A reader with a question wants the sentences that answer it, nothing more.", 314),
    ],
  );
}
async function read(pdf: Buffer): Promise<string> {
  const result = await extractPdfTextFromBytes(pdf);
  expect(result.ok).toBe(true);
  return result.doc!.sections.map((s) => `${s.heading}\n${s.text}`).join("\n");
}

describe("a subscript stacked under a superscript", () => {
  it("is written with the subscript first and the superscript as one mark after it", async () => {
    const text = await read(
      paper([
        h("The constant is b W", 270),
        // The raised "1" and the subscript start at the same x; the raised "/2" follows them.
        h("1", 266, 92, 6),
        h("m", 273.5, 92.1, 6),
        h("/", 266, 95.4, 6),
        h("2", 266, 97.1, 6),
        h("and it grows with the size of the cluster that forms here.", 270, 108),
      ]),
    );
    expect(text).toContain("b Wm\u00B9/\u00B2 and it grows");
    expect(text).not.toMatch(/\u00B9m|m\/2|\^\(/);
  });

  it("is the same when the raised piece is stored first", async () => {
    const text = await read(
      paper([
        h("The constant is B n", 270),
        h("2", 266, 89.5, 6),
        h("m", 273.5, 89.6, 6),
        h("/", 266, 92.8, 6),
        h("3", 266, 94.5, 6),
        h("and it grows with the size of the cluster that forms here.", 270, 106),
      ]),
    );
    expect(text).toContain("B nm²/³ and it grows");
  });

  it("a negative exponent cut by its subscript is one superscript after it", async () => {
    const text = await read(
      paper([
        h("The step distance is L", 270),
        h("-", 266, 85, 6),
        h("s", 273.5, 85.1, 6),
        h("1", 266, 87, 6),
        h("and it falls with time in the cell that we studied here.", 270, 96),
      ]),
    );
    expect(text).toContain("Ls\u207B\u00B9 and it falls");
  });

  it("a subscript before the raised mark that it does not cut is left as it was", async () => {
    const text = await read(
      paper([
        h("The constant is B n", 270),
        h("m", 273.5, 89.5, 6),
        h("2", 266, 89.5, 6),
        h("and it grows with the size of the cluster that forms here.", 270, 100),
      ]),
    );
    expect(text).not.toContain("^(");
    expect(text).toContain("B nm");
  });

  it("an ordinary superscript with no subscript near it is not touched", async () => {
    const text = await read(
      paper([
        h("The area is measured in cm", 270),
        h("2", 266, 160, 6),
        h("and the subscript s", 270, 168),
        h("m", 273.5, 240, 6),
        h("stays apart from it as before in this line of text here.", 270, 250),
      ]),
    );
    expect(text).toContain("cm²");
    expect(text).not.toContain("^(");
  });
});
