import { describe, expect, it } from "vitest";
import { sameArticle, sameDocument } from "./same-document";

const paper = { title: "Crystal Tectonics in Crack-Resistant Cathode Films", doi: "10.1021/jacs.5c15436", pageCount: 12 };

describe("sameDocument", () => {
  it("is sure when DOI, title and page count agree, however each is written", () => {
    expect(sameDocument(paper, { title: "Crystal tectonics in crack\u2010resistant  cathode films", doi: "https://doi.org/10.1021/JACS.5c15436", pageCount: 12 })).toBe("same");
  });
  it.each([
    ["a supplement with the article's DOI", { title: "Supporting Information", doi: paper.doi, pageCount: 30 }],
    ["the article with another page count", { ...paper, pageCount: 13 }],
    ["a page count nobody read", { ...paper, pageCount: undefined }],
    ["no DOI on one side", { ...paper, doi: undefined }],
  ])("asks about %s", (_, other) => { expect(sameDocument(paper, other)).toBe("maybe"); });
  it.each([
    ["two DOIs", { ...paper, doi: "10.1021/other" }],
    ["another title and no DOI", { title: "A different paper on cathode films", pageCount: 12 }],
  ])("says no to %s", (_, other) => { expect(sameDocument(paper, other)).toBe("no"); });
  it("does not take a line every supplement or journal prints for a title", () => {
    for (const title of ["scan 1", "Electronic Supplementary Material (ESI) for Energy & Environmental Science", "Journal of the American Chemical Society"]) {
      expect(sameDocument({ title, pageCount: 4 }, { title, pageCount: 4 })).toBe("no");
    }
  });
});

it("sameArticle goes by the title, unless the DOIs differ", () => {
  expect(sameArticle({ title: paper.title }, paper)).toBe(true);
  expect(sameArticle({ title: paper.title, doi: "10.1021/other" }, paper)).toBe(false);
  expect(sameArticle({ title: "Supporting Information", doi: paper.doi }, paper)).toBe(false);
});
