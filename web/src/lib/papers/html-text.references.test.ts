import { describe, expect, it } from "vitest";
import { chooseHtmlExtractor } from "./html-text";

// Ruling 32 (round 7, C-7d): an HTML paper's reference list is kept apart from its sections, as a PDF's is. Invented text only.

const LATEXML = `
<html><head><title>Quillwort cell walls</title></head><body><article class="ltx_document">
<div class="ltx_abstract"><h6 class="ltx_title ltx_title_abstract">Abstract</h6><p class="ltx_p">We measure the wall of the quillwort cell.</p></div>
<section id="S1" class="ltx_section"><h2 class="ltx_title ltx_title_section"><span class="ltx_tag ltx_tag_section">1 </span>Introduction</h2>
<p class="ltx_p">The wall of a quillwort cell matters a great deal to the marsh.</p></section>
<section id="bib" class="ltx_bibliography"><h2 class="ltx_title ltx_title_bibliography">References</h2>
<ul class="ltx_biblist">
<li id="bib.bib1" class="ltx_bibitem"><span class="ltx_tag ltx_tag_bibitem">[1]</span><span class="ltx_bibblock">A. Quillwort. Growth of the xylophonic cell wall. <em>J. Invented Bot.</em>, 12:345-360, 1990.</span></li>
<li id="bib.bib2" class="ltx_bibitem"><span class="ltx_tag ltx_tag_bibitem">[2]</span><span class="ltx_bibblock">C. Rush. <em>The reed and its cells</em>. Reedbed Press, 1984.</span></li>
</ul></section></article></body></html>`;

const GENERIC = `
<html><head><title>Marsh study</title></head><body><article>
<h2>Introduction</h2><p>The marsh wall is thick and we study it carefully in this paper of ours.</p>
<h2>Results</h2><p>The wall was thicker after flooding by a factor of 1.4 in every trial.</p>
<h2>References</h2><ol><li>A. Quillwort. Growth of the xylophonic cell wall. J. Invented Bot. 12 (1990).</li><li>C. Rush. The reed and its cells. Reedbed Press, 1984.</li></ol>
</article></body></html>`;

describe("ruling 32: an HTML paper's reference list", () => {
  it("LaTeXML: one entry per bibitem, its own tag in front, and no word of it in a section", () => {
    const doc = chooseHtmlExtractor("https://arxiv.org/html/2401.00001")(LATEXML);
    expect(doc.references?.heading).toBe("References");
    expect(doc.references?.entries).toEqual([
      "[1] A. Quillwort. Growth of the xylophonic cell wall. J. Invented Bot., 12:345-360, 1990.",
      "[2] C. Rush. The reed and its cells. Reedbed Press, 1984.",
    ]);
    expect(doc.sections.map((section) => section.text).join(" ")).not.toMatch(/xylophonic|Reedbed/);
    expect(doc.sections.map((section) => section.canonical)).not.toContain("references");
  });

  it("a generic page: the list under its heading, one entry per item, out of the sections", () => {
    const doc = chooseHtmlExtractor("https://example.org/paper")(GENERIC);
    expect(doc.references?.entries).toEqual([
      "A. Quillwort. Growth of the xylophonic cell wall. J. Invented Bot. 12 (1990).",
      "C. Rush. The reed and its cells. Reedbed Press, 1984.",
    ]);
    expect(doc.sections.map((section) => section.heading)).toEqual(["Introduction", "Results"]);
    expect(JSON.stringify(doc.sections)).not.toContain("xylophonic");
  });

  it("a page with no list has none", () => {
    expect(chooseHtmlExtractor("https://example.org/paper")(GENERIC.replace(/<h2>References[\s\S]*<\/ol>/, "")).references).toBeUndefined();
  });
});
