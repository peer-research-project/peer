// PDF garbled text, G3 item 3 — an equation's page and box (contract C2) pass from the extracted document to the
// reading's equation, so the reader can ask for a picture cut from the page. A place that is not whole is dropped.
import { describe, expect, it } from "vitest";
import { sectionParagraphs } from "./reading-map";
import { blockMarker } from "@/lib/text/math";

const text = `Before it.\n\n${blockMarker(0)}\n\nAfter it, words.`;

describe("sectionParagraphs — an equation's place on its page", () => {
  it("passes page and box through, with the text and the number", () => {
    const { equations } = sectionParagraphs({ text }, [{ text: "J=AJ exp -", number: "(3)", page: 4, box: [72, 500, 300, 560] }]);
    expect(equations).toEqual([{ text: "J=AJ exp -", number: "(3)", page: 4, box: [72, 500, 300, 560], after: 0 }]);
  });

  it("keeps an equation that has a place but no text: its picture is its view", () => {
    const { equations } = sectionParagraphs({ text }, [{ number: "(5)", page: 2, box: [10, 10, 100, 40] }]);
    expect(equations).toHaveLength(1);
    expect(equations[0]).toMatchObject({ number: "(5)", page: 2, box: [10, 10, 100, 40], after: 0 });
  });

  it("still drops an equation with no text, no TeX and no whole place", () => {
    expect(sectionParagraphs({ text }, [{ number: "(5)", page: 2 }]).equations).toEqual([]);
    expect(sectionParagraphs({ text }, [{ number: "(5)", box: [1, 1, 5, 5] }]).equations).toEqual([]);
  });

  it.each([
    ["page 0", { page: 0, box: [1, 1, 5, 5] }],
    ["a fractional page", { page: 1.5, box: [1, 1, 5, 5] }],
    ["a box of three numbers", { page: 1, box: [1, 1, 5] }],
    ["a box with NaN", { page: 1, box: [1, Number.NaN, 5, 5] }],
    ["an empty box", { page: 1, box: [5, 1, 5, 9] }],
    ["an upside-down box", { page: 1, box: [1, 9, 5, 1] }],
  ])("drops the place of %s, and keeps the text", (_name, place) => {
    const { equations } = sectionParagraphs({ text }, [{ text: "x = y", ...place } as never]);
    expect(equations).toEqual([{ text: "x = y", after: 0 }]);
  });

  it("leaves an HTML equation as it was: no page, no box", () => {
    const { equations } = sectionParagraphs({ text }, [{ latex: "a+b", number: "(1)" }]);
    expect(equations).toEqual([{ latex: "a+b", number: "(1)", after: 0 }]);
  });
});
