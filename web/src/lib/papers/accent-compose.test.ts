import { describe, expect, it } from "vitest";
import { composeAccents } from "./accent-compose";
import { readPages } from "./pdf-text";
import { minimalPdf } from "./minimal-pdf.test-helper";

// 1-B1-02: a spacing accent that opens the next text item, put back on the letter before it.
const item = (str: string, x: number, width: number, y = 100) => ({ str, x, y, width, height: 10 });

describe("composeAccents (1-B1-02)", () => {
  it("joins a diaeresis to the letter it sits over and drops the spurious gap", () => {
    const items = [item("Du", 10, 14), item("\u00A8 sseldorf", 20, 40)];
    const out = composeAccents(items);
    expect(out.map((i) => i.str)).toEqual(["Dü", "sseldorf"]);
  });

  it("keeps a real space before a short particle (Adrià de Besòs)", () => {
    const out = composeAccents([item("Adria", 10, 25), item("\u0060 de Beso", 31, 40)]);
    expect(out.map((i) => i.str)).toEqual(["Adrià", " de Beso"]);
  });

  it("composes an acute and keeps a gap that is not spurious", () => {
    const out = composeAccents([item("Dupre", 10, 22), item("\u00B4", 28, 4), item("Is", 36, 8)]);
    expect(out.map((i) => i.str)).toEqual(["Dupré", "Is"]);
  });

  it("leaves an accent that has no precomposed letter (a macron-like mark over t) as printed", () => {
    const items = [item("t", 10, 4), item("\u00B4x", 12, 5)];
    // t + acute has no single precomposed character in NFC.
    expect(composeAccents(items)).toEqual(items);
  });

  it("negative: an accent far from the previous item, or on another line, is not joined", () => {
    const far = [item("Du", 10, 14), item("\u00A8sseldorf", 80, 40)];
    expect(composeAccents(far)).toEqual(far);
    const other = [item("Du", 10, 14), item("\u00A8sseldorf", 20, 40, 130)];
    expect(composeAccents(other)).toEqual(other);
  });

  it("negative: a raised mark (superscript), or an accent that starts at the previous item's end (meant for the next letter), is not joined", () => {
    const raised = [item("mAh", 10, 20), { ...item("\u00A8", 25, 5), y: 104 }];
    expect(composeAccents(raised)).toEqual(raised);
    const forNext = [item("Fern", 10, 20), item("`andez", 30, 30)];
    expect(composeAccents(forNext)).toEqual(forNext);
  });

  it("negative: a previous item ending in a digit or a space is not joined", () => {
    const digit = [item("x2", 10, 14), item("\u00A8y", 20, 5)];
    expect(composeAccents(digit)).toEqual(digit);
  });

  it("is applied when a PDF is read (two items from the same line)", async () => {
    const pages = await readPages(
      // The accent run is set in the bold face so pdf.js hands it over as an item of its own, kerned back over the "u".
      minimalPdf([[["Du", 72, 100, 11], ["\u00A8sseldorf is a city", 82.6, 100, 11, true]]]),
    );
    expect(pages[0]!.items.map((i) => i.str).join("")).toContain("Düsseldorf is a city");
  });
});
