import { describe, expect, it } from "vitest";
import { figureKey, figureLinks, figuresByKey } from "./figure-mentions";

// The owner, 2026-12-29: "在文中提到的任何figure（不包括不在pdf里面的supply info的）可以被点击". Which words name a figure of THIS paper. Every text is invented.

const paper = (...labels: string[]) => figuresByKey(labels, (label) => label);
const FIVE = paper("Figure 1", "Fig. 2", "Figure 3", "FIG 4", "Figure 5");
/** The links of `text`, as "words → figure". */
const links = (text: string, figures = FIVE) => figureLinks(text, figures).map(({ start, end, figure }) => `${text.slice(start, end)} → ${figure}`);

describe("a figure's number", () => {
  it("is read from its label, each numbering apart", () => {
    expect(["Figure 3", "Fig. 3", "FIG 3", "Fig.3"].map(figureKey)).toEqual(["3", "3", "3", "3"]);
    expect(["Extended Data Fig. 3", "Figure S3", "Supplementary Fig. 3", "Supplementary Fig. S3", "Figure A.1", "Figure 3.2", "Figure 3a"].map(figureKey)).toEqual(["ED3", "S3", "S3", "S3", "A1", "3.2", "3a"]);
    expect(["Table 3", "Figure IV", "Figure 3-2", "Figure", "Scheme 1"].map(figureKey)).toEqual([null, null, null, null, null]);
  });

  it("belongs to the first of two figures that have it", () => {
    const two = figuresByKey(["one", "two"], () => "Figure 1");
    expect([...two]).toEqual([["1", "one"]]);
  });
});

describe("the words that name a figure", () => {
  it("are found however they are written", () => {
    expect(links("Figure 3 shows it.")).toEqual(["Figure 3 → Figure 3"]);
    expect(links("It creeps (Fig. 1), then stops (see figure 2; FIG. 3).")).toEqual(["Fig. 1 → Figure 1", "figure 2 → Fig. 2", "FIG. 3 → Figure 3"]);
    expect(links("In Fig.\u00a03, Fig.4 and Fig 5.")).toEqual(["Fig.\u00a03 → Figure 3", "Fig.4 → FIG 4", "Fig 5 → Figure 5"]);
  });

  it("take their panels with them", () => {
    expect(links("Fig. 3a, Fig. 3b,c and Fig. 3A–C")).toEqual(["Fig. 3a → Figure 3", "Fig. 3b,c → Figure 3", "Fig. 3A–C → Figure 3"]);
    expect(links("Fig. 3e1 and Fig. 2a1–a3")).toEqual(["Fig. 3e1 → Figure 3", "Fig. 2a1–a3 → Fig. 2"]);
    expect(links("Fig. 3(a) and Figure 2 (a, b) differ")).toEqual(["Fig. 3(a) → Figure 3", "Figure 2 (a, b) → Fig. 2"]);
    expect(links("Fig. 3a, a new rig (left)")).toEqual(["Fig. 3a → Figure 3"]);
    expect(links("Fig. 3 (left) and Fig. 3 (Smith)")).toEqual(["Fig. 3 → Figure 3", "Fig. 3 → Figure 3"]);
  });

  it("open the panel's own figure where the paper has one", () => {
    const panels = paper("Figure 1", "Figure 1a", "Figure 1b");
    expect(links("Fig. 1b, Fig. 1c, Fig. 1", panels)).toEqual(["Fig. 1b → Figure 1b", "Fig. 1c → Figure 1", "Fig. 1 → Figure 1"]);
  });

  it("are one link for each figure of a list", () => {
    expect(links("Figs. 1 and 2")).toEqual(["Figs. 1 → Figure 1", "2 → Fig. 2"]);
    expect(links("Figures 1, 2, and 3 show")).toEqual(["Figures 1 → Figure 1", "2 → Fig. 2", "3 → Figure 3"]);
    expect(links("Figs. 2–4")).toEqual(["Figs. 2 → Fig. 2", "4 → FIG 4"]);
    expect(links("Figs. 2a, b and 3c")).toEqual(["Figs. 2a → Fig. 2", "3c → Figure 3"]);
    expect(links("Fig. 2a, 3b")).toEqual(["Fig. 2a → Fig. 2", "3b → Figure 3"]);
  });

  it("end where the list ends: a number of something else is no figure", () => {
    expect(links("Figure 2 and 3 samples")).toEqual(["Figure 2 → Fig. 2"]);
    expect(links("Figs. 1 and 2, 3 samples")).toEqual(["Figs. 1 → Figure 1", "2 → Fig. 2"]);
    expect(links("Fig. 2a, 3D printing")).toEqual(["Fig. 2a → Fig. 2"]);
    expect(links("Fig. 2, 5 mm")).toEqual(["Fig. 2 → Fig. 2"]);
  });
});

describe("a figure that is not in this paper is no link", () => {
  it("whatever number the paper does not have", () => {
    expect(links("Fig. 6, Figure 12, Fig. 3.5 and Figure IV")).toEqual([]);
    expect(links("Figs. 5 and 6")).toEqual(["Figs. 5 → Figure 5"]);
    expect(links("Figure 1", paper())).toEqual([]);
    expect(links("config 3, prefig. 3")).toEqual([]);
  });

  it("one of the supplement, though this paper has one with its number", () => {
    for (const text of [
      "Fig. S3", "Figure S.3", "Supplementary Fig. 3", "Supplementary Figures 3 and 4", "Supp. Fig. 3", "Suppl. Fig. 3", "Supporting Figure 3", "Supplementary Information, Fig. 3",
      "Supporting Information Fig. 3", "SI Fig. 3", "ESI, Fig. 3", "SI Appendix, Fig. 3", "Additional file 1: Fig. 3", "Appendix Fig. 3", "Online Fig. 3", "eFigure 3",
      "Fig. 3 in the Supplementary Information", "Figure 3 of the SI", "Figs. 3 and 4 in the Supplement", "Fig. 3 (in the Supporting Information)",
    ]) expect(links(text), text).toEqual([]);
    expect(links("grown on Si, Fig. 3 shows")).toEqual(["Fig. 3 → Figure 3"]);
    expect(links("in the Supplementary Information. Figure 3 shows")).toEqual(["Figure 3 → Figure 3"]);
    expect(links("(Supplementary Table 1; Fig. 3)")).toEqual(["Fig. 3 → Figure 3"]);
  });

  it("but one of the supplement that is printed in this paper is", () => {
    const own = paper("Figure 3", "Figure S3", "Extended Data Fig. 3", "Figure S4");
    expect(links("Fig. 3, Fig. S3, Extended Data Fig. 3 and Supplementary Fig. 4", own)).toEqual([
      "Fig. 3 → Figure 3", "Fig. S3 → Figure S3", "Extended Data Fig. 3 → Extended Data Fig. 3", "Fig. 4 → Figure S4",
    ]);
    expect(links("Figs. S3–4", own)).toEqual(["Figs. S3 → Figure S3", "4 → Figure S4"]);
    expect(links("Extended Data Fig. 3")).toEqual([]);
  });

  it("one of another paper", () => {
    for (const text of [
      "Fig. 3 in ref. 12", "Fig. 3 of Ref. [12]", "Figure 3 of [12]", "Fig. 3a from Smith et al.", "Figure 3 in Smith and Wu (2020)", "Fig. 3 of Smith, 2020", "Figs. 3 and 4 in (Smith et al., 2020)",
      "their Fig. 3", "ref. 12, Fig. 3", "[12, Fig. 3]", "(Smith et al., 2020, Fig. 3)", "Smith et al. (2020, Figs. 3 and 4)",
    ]) expect(links(text), text).toEqual([]);
  });

  it("but one beside a reference is this paper's", () => {
    for (const text of ["(Smith et al., 2020; Fig. 3)", "(Fig. 3; Smith et al., 2020)", "Fig. 3, adapted from Smith et al.", "As in (Smith, 2020), Fig. 3 shows", "Fig. 3 [12]", "In Fig. 3, Smith et al. (2020)", "Fig. 3 in Section 2", "Fig. 3 of this work"])
      expect(links(text), text).toEqual(["Fig. 3 → Figure 3"]);
  });
});
