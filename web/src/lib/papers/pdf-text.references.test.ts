import { mkdtemp, rm, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import path from "node:path";
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { minimalPdf, prose, type Run } from "./minimal-pdf.test-helper";
import { extractPdfTextFromPath } from "./pdf-text";

// Ruling 32 (round 7, C-7d): a real PDF, read by pdf.js through the whole path (`readPages` -> `buildOutline` -> `normalize`):
// the list comes out in `doc.references`, repaired like the body, and never in `doc.sections`. Invented text.

let dir: string;
beforeAll(async () => {
  dir = await mkdtemp(path.join(tmpdir(), "peer-pdf-refs-"));
});
afterAll(async () => {
  await rm(dir, { recursive: true, force: true }).catch(() => undefined);
});

const BODY: Run[] = prose(
  [
    "1 Introduction",
    "Superlattices let the layer ratio be tuned one unit cell at a time across the stack.",
    "The tuning changes how the electrons order, and with it the critical temperature here.",
    "2 Results",
    "The critical temperature rose by a factor of 1.4 in every trial that we ran in the lab.",
    "The effect held when the stack was cooled slowly and when it was cooled in one step.",
  ],
  100,
);

describe("a PDF's reference list", () => {
  it("is in doc.references, one entry per bracket, and in no section", async () => {
    const refs: Run[] = [
      ["References", 72, 520, 13, true],
      ["[1] A. Quillwort, B. Sedge, Growth of the quillwort cell wall, J. Invented Bot. 12 (1990) 345-360.", 72, 545, 10],
      ["[2] C. Rush, The reed and its cells, Reedbed Press, Marsh City, 1984, p. 55.", 72, 560, 10],
      ["[3] D. Fen, E. Bog, Wall thickness under flooding, Ann. Mire Sci. 7 (2001) 1-9.", 72, 575, 10],
      ["[4] F. Moss, Peat chemistry, Mire Rev. 3 (1975) 22-30.", 72, 590, 10],
    ];
    const file = path.join(dir, "refs.pdf");
    await writeFile(file, minimalPdf([[...BODY, ...refs]]));
    const result = await extractPdfTextFromPath(file);
    expect(result.ok).toBe(true);
    expect(result.doc?.references?.heading).toBe("References");
    expect(result.doc?.references?.entries).toHaveLength(4);
    expect(result.doc?.references?.entries[1]).toBe("[2] C. Rush, The reed and its cells, Reedbed Press, Marsh City, 1984, p. 55.");
    expect(JSON.stringify(result.doc?.sections)).not.toMatch(/Quillwort|Reedbed|Peat chemistry/);
    expect(result.doc?.sections.map((section) => section.canonical)).not.toContain("references");
  });

  it("a paper without a list has no references field", async () => {
    const file = path.join(dir, "norefs.pdf");
    await writeFile(file, minimalPdf([BODY]));
    const result = await extractPdfTextFromPath(file);
    expect(result.ok).toBe(true);
    expect(result.doc?.references).toBeUndefined();
  });
});
