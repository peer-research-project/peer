import { describe, expect, it } from "vitest";
import { buildOutline, equationOf, groupSideBySideCaptions, type PdfLine, type PdfPageText, type PdfTextItem } from "./pdf-outline";

// G2 (PDF garbled text, round 3): structure rules for scans and short papers. Every text is invented.

function item(str: string, at: Partial<PdfTextItem> = {}): PdfTextItem {
  return { str, height: 10, width: str.length * 4.6, fontName: "body", x: 100, y: 500, ...at };
}
type Row = [string, Partial<PdfTextItem>?];
const pageOf = (n: number, rows: Row[], top = 780, pitch = 12): PdfPageText => ({
  page: n,
  items: rows.map(([text, at], i) => item(text, { y: top - i * pitch, ...at })),
});
const headingsOf = (pages: PdfPageText[]) => (buildOutline(pages).sections ?? []).map((s) => s.heading);

const PROSE = [
  "Quillwort cathodes fade when the lattice strains under",
  "repeated cycling, and the fade can be slowed by a coating",
  "that carries part of the strain away from the grain edges.",
  "Marsh samplers were left in the tank for the whole of the",
  "second week, and the readings that came back were steady",
  "enough to be averaged over the full run of the series.",
];

describe("1-B2-01 a scan's page-local font ids", () => {
  const pageWith = (n: number, font: (i: number) => string): PdfPageText =>
    pageOf(n, [...PROSE, ...PROSE].map((t): Row => [t, { fontName: font(n) }]));
  const scanPages = [1, 2, 3, 4].map((n) => pageWith(n, (p) => `page-${p}-font`));
  const bornDigital = [1, 2, 3, 4].map((n) => pageWith(n, () => "shared-font"));

  it("does not read every paragraph-opening line of a scan as a heading", () => {
    // Without the normalisation each page's lines are "another face" than the one page the body face was read from.
    expect(headingsOf(scanPages).filter(Boolean)).toEqual([]);
  });

  it("leaves a born-digital paper (one font across pages) as it was", () => {
    expect(headingsOf(bornDigital).filter(Boolean)).toEqual([]);
  });

  it("still finds a heading set in its own face on a scan page", () => {
    const pages = scanPages.map((p, i) =>
      i === 1
        ? { ...p, items: [item("Crystal growth", { fontName: "page-2-italic", y: 790 }), ...p.items] }
        : p,
    );
    expect(headingsOf(pages)).toContain("Crystal growth");
  });
});

describe("1-B2-02 a candidate that opens with a lowercase letter is never a heading", () => {
  const prose: Row[] = [...PROSE, ...PROSE].map((t): Row => [t]);
  const withLine = (text: string, at: Partial<PdfTextItem>): PdfPageText[] => [
    pageOf(1, [...prose.slice(0, 4), [text, at], ...prose.slice(4)]),
    pageOf(2, prose),
  ];

  it("refuses a larger line whose tall run lifts it (lowercase start)", () => {
    expect(headingsOf(withLine("suggested that the ratio of the currents is", { height: 14 }))).not.toContain(
      "suggested that the ratio of the currents is",
    );
  });

  it("refuses one that follows a leading percent sign the maths face draws for a capital sigma", () => {
    expect(headingsOf(withLine("% hixi terms", { height: 14 }))).not.toContain("% hixi terms");
  });

  it("keeps a larger line that opens with a capital", () => {
    expect(headingsOf(withLine("Nucleation kinetics", { height: 14 }))).toContain("Nucleation kinetics");
  });
});

describe("1-B2-05 a running head the OCR spaced differently on every page is one head", () => {
  const heads = [
    "E L E C T R O C R Y S T A L L I Z A T I O N - T H E O R Y 56",
    "ELECTROCRYSTALLIZATION - THEORY 5 71",
    "ELECTROCRYSTALLIZATION- THEORY 57 7",
    "E LECTRO CRYSTALLIZATION - THEORY 58",
  ];
  const pages = heads.map((head, n) =>
    pageOf(n + 1, [[head, { height: 12 }], ...[...PROSE, ...PROSE].map((t): Row => [t])], 780),
  );

  it("does not leave the head as a heading or in the text", () => {
    const outline = buildOutline(pages);
    const joined = (outline.sections ?? []).map((s) => `${s.heading ?? ""} ${s.text ?? ""}`).join(" ");
    expect(joined).not.toMatch(/CRYSTALLIZATION|E L E C T R O/);
  });
});

describe("2-B7-01 the opening page's foot lines are margin print", () => {
  const FOOT = "This journal is the copyright of an invented society 2001";
  const body = (n: number): Row[] => [...PROSE, ...PROSE].map((t, i): Row => [i === 11 && n === 1 ? "using the plasma instru-" : t]);
  const makePages = (font: string) => {
    const folio = (n: number): Row => [String(629 + n), { y: 40, x: 300 }];
    const p1 = pageOf(1, body(1));
    p1.items.push(item(...(folio(1) as [string, Partial<PdfTextItem>])));
    p1.items.push(item(FOOT, { y: 28, fontName: font }));
    const rest = [2, 3, 4].map((n) => {
      const p = pageOf(n, n === 2 ? [["mentation of the sample was run twice."], ...body(n).slice(1)] : body(n));
      p.items.push(item(String(629 + n), { y: 40, x: 300 }));
      return p;
    });
    return [p1, ...rest];
  };

  it("keeps the foot line out of the headings and the text, and the sentence it cut reads whole", () => {
    const out = buildOutline(makePages("bold"));
    const all = (out.sections ?? []).map((s) => `${s.heading ?? ""}|${s.text ?? ""}`).join("\n");
    expect(all).not.toContain("copyright of an invented society");
    expect(out.sections?.map((s) => s.heading).filter(Boolean)).toEqual([]);
    expect(all).toContain("instrumentation");
  });

  it("leaves a foot line set in the body's own face and size alone", () => {
    const all = (buildOutline(makePages("body")).sections ?? []).map((s) => s.text ?? "").join("\n");
    expect(all).toContain("copyright of an invented society");
  });
});

describe("2-B7-02 a roman numeral is not a lead-in", () => {
  const prose: Row[] = [...PROSE, ...PROSE].map((t): Row => [t]);
  it("keeps 'III. Results and Discussion' as a heading", () => {
    const pages = [
      pageOf(1, [...prose.slice(0, 6), ["III. Results and Discussion", { fontName: "bold" }], ...prose.slice(6)]),
      pageOf(2, prose),
    ];
    expect((buildOutline(pages).sections ?? []).map((s) => s.heading)).toContain("III. Results and Discussion");
  });
});

describe("2-B7-03 paired running heads on a short paper", () => {
  const prose: Row[] = [...PROSE, ...PROSE].map((t): Row => [t]);
  const paper = (leftHead: string, rightHead: string, headFont = "italic") => [
    pageOf(1, prose),
    { ...pageOf(2, prose), items: [item(leftHead, { y: 800, fontName: headFont, x: 60 }), ...pageOf(2, prose).items] },
    { ...pageOf(3, prose), items: [item(rightHead, { y: 800, fontName: headFont, x: 60 }), ...pageOf(3, prose).items] },
  ];
  const textOf = (pages: PdfPageText[]) => (buildOutline(pages).sections ?? []).map((s) => `${s.heading ?? ""}|${s.text ?? ""}`).join("\n");

  it("takes a left head and a right head that carry different page numbers", () => {
    const all = textOf(paper("234 Communications of the Invented Ceramic Society Vol. 84", "January 2001 Communications of the Invented Ceramic Society 235"));
    expect(all).not.toContain("Communications of the Invented");
  });

  it("does not take two lines that merely share words when they are set in the body's own face and size", () => {
    const all = textOf(paper("Quillwort cathodes fade when the lattice strains under", "Quillwort cathodes fade when the lattice strains again", "body"));
    expect(all).toContain("Quillwort cathodes fade when the lattice strains under");
  });
});

describe("2-B7-04 the cover's overhang at the head of the right column", () => {
  const col = (x: number, top: number, n: number, offset = 0): PdfTextItem[] =>
    Array.from({ length: n }, (_, i) => item(PROSE[(i + offset) % PROSE.length], { x, y: top - i * 12 }));
  const page = (overhang: boolean): PdfPageText => ({
    page: 1,
    items: [
      item("A Study of Invented Cathodes", { y: 790, height: 18, x: 60, fontName: "bold" }),
      item("Introduction", { y: 700, height: 12, x: 60, fontName: "bold" }),
      ...col(60, 686, 14),
      ...(overhang
        ? [item("Jane Invented", { y: 740, height: 12, x: 380, fontName: "bold" }), item("Elmstead Institute, Norland", { y: 726, height: 9, x: 380 })]
        : []),
      ...col(380, 690, 14, 3),
    ],
  });
  const headings = (p: PdfPageText) => (buildOutline([p, { ...p, page: 2, items: col(60, 700, 14) }]).sections ?? []).map((s) => s.heading);

  it("drops a name at the head of the right column that stands above the first column", () => {
    expect(headings(page(true))).not.toContain("Jane Invented");
  });

  it("leaves a right column whose first line is body prose alone", () => {
    expect(headings(page(false))).toEqual(["Introduction"]);
  });
});

describe("2-B7-05 a drop cap above a first line set in small caps", () => {
  const rows = (smallSize: number): PdfPageText[] => {
    const body = [...PROSE, ...PROSE].map((t, i) => item(t, { y: 700 - i * 12 }));
    const capRowY = 700 - 12 * 12 - 20;
    const items = [
      ...body,
      item("ICKEL OXIDE (NiO) is commonly used as the cathode material", { x: 76, y: capRowY + 11, height: smallSize }),
      item("N", { x: 60, y: capRowY, height: 24, width: 14 }),
      item("for molten carbonate fuel cells because it is cheap.", { x: 76, y: capRowY }),
      item("Further lines of the same paragraph run on under it here.", { y: capRowY - 12 }),
    ];
    return [{ page: 1, items }, { page: 2, items: body }];
  };
  const text = (p: PdfPageText[]) => (buildOutline(p).sections ?? []).map((s) => s.text).join(" ");

  it("puts the capital back on the word it starts", () => {
    const t = text(rows(7));
    expect(t).toContain("NICKEL OXIDE");
    expect(t).not.toMatch(/Nfor/);
  });
});

describe("2-B7-06 the opening page's column-tail footnote block", () => {
  const NOTE = ["R. E. Invented - contributing editor", "Manuscript No. 000000. Received June 1, 1999.", "Supported by invented grants from nowhere."];
  const pages = (continues: boolean): PdfPageText[] => {
    const body = [...PROSE, ...PROSE].map((t, i) => item(t, { y: 700 - i * 12 }));
    const note = NOTE.map((t, i) => item(t, { y: 500 - i * 9, height: 7 }));
    const after = continues ? PROSE.map((t, i) => item(t, { y: 450 - i * 12 })) : [];
    const folio = (n: number) => item(String(232 + n), { y: 38, x: 300 });
    return [{ page: 1, items: [...body, ...note, ...after, folio(1)] }, { page: 2, items: [...body, folio(2)] }, { page: 3, items: [...body, folio(3)] }, { page: 4, items: [...body, folio(4)] }];
  };
  const text = (p: PdfPageText[]) => (buildOutline(p).sections ?? []).map((s) => s.text).join(" ");

  it("removes a small block that ends the column, with no footnote marker", () => {
    expect(text(pages(false))).not.toContain("contributing editor");
  });

  it("keeps small print that the column's prose goes on under", () => {
    expect(text(pages(true))).toContain("contributing editor");
  });
});

describe("2-B5-05 an unlabelled abstract ahead of a labelled Introduction", () => {
  const SUMMARY = [
    "Cathode films were prepared by a simple dip method. The films were dried in air and then heated for an hour.",
    "The heated films showed a smooth surface and a thin even layer. Their capacity held steady over the series of runs.",
    "A second set of films, made with a thicker coat, behaved in much the same way across the whole test.",
  ];
  const cover = (summaryLines: string[], second = false): PdfPageText[] => {
    const rows: PdfTextItem[] = [
      item("Invented Films for Cells", { y: 780, height: 14, fontName: "title" }),
      item("Jane Invented, Joe Sample", { y: 750, height: 10, fontName: "au" }),
      item("Department of Invented Science, Elmstead", { y: 738, height: 10, fontName: "au" }),
      ...summaryLines.map((t, i) => item(t, { y: 700 - i * 11, height: 9, fontName: "sum" })),
      ...(second ? SUMMARY.map((t, i) => item(t.replace("Cathode", "Anode"), { y: 640 - i * 11, height: 8, fontName: "kw" })) : []),
      item("Introduction", { y: 600, height: 11, fontName: "title" }),
      ...[...PROSE, ...PROSE].map((t, i) => item(t, { y: 580 - i * 12, height: 9, fontName: "body" })),
    ];
    return [{ page: 1, items: rows }, { page: 2, items: [...PROSE, ...PROSE].map((t, i) => item(t, { y: 700 - i * 12, height: 9, fontName: "body" })) }];
  };

  it("promotes the one long block of the cover to an Abstract section, flagged unlabelled", () => {
    const sections = buildOutline(cover(SUMMARY)).sections ?? [];
    expect(sections[0]).toMatchObject({ heading: "Abstract", canonical: "abstract", unlabeled: true });
    expect(sections[0].text).toContain("dip method");
    expect(sections[1].heading).toBe("Introduction");
  });

  it("promotes nothing from a block that is too short, and nothing when two blocks qualify", () => {
    expect((buildOutline(cover(SUMMARY.slice(0, 1))).sections ?? [])[0].heading).toBe("Introduction");
    expect((buildOutline(cover(SUMMARY, true)).sections ?? [])[0].heading).toBe("Introduction");
  });
});

describe("column-aware captions: groupSideBySideCaptions", () => {
  const ln = (text: string, x: number, y: number): PdfLine => ({ page: 1, text, x, y, size: 8, font: "cap" });
  // Three captions side by side under a row of figures, read in the interleaved order a two-column reader gives them,
  // with the tail of one caption sent after the page's prose.
  const f3 = ln("Fig. 3. The cross section of the", 64, 552);
  const f3b = ln("particle with 5 mass% CoO.", 64, 543);
  const f5 = ln("Fig. 5. Cross section of the CoO/NiO compos-", 148, 552);
  const f5b = ln("ite with 5 mass% CoO content.", 148, 543);
  const f4 = ln("Fig. 4. SEM photograph of the CoO/NiO com-", 238, 556);
  const f4b = ln("posite obtained by sintering at 850 C.", 238, 547);
  const prose: PdfLine = { page: 1, text: "A line of body prose, set larger, runs on here.", x: 64, y: 491, size: 9, font: "cap" };

  it("moves each caption's lines to follow its opening", () => {
    const out = groupSideBySideCaptions([f4, f3, f5, f4b, f3b, prose, f5b], 10);
    expect(out.map((l) => l.text.slice(0, 8))).toEqual(["Fig. 4. ", "posite o", "Fig. 3. ", "particle", "Fig. 5. ", "ite with", "A line o"]);
  });

  it("leaves a page with one caption opening in its row alone", () => {
    const lines = [f3, prose, f3b];
    expect(groupSideBySideCaptions(lines, 10)).toBe(lines);
  });
});

describe("1-B3-02 equation labels", () => {
  const eq = (text: string, tail?: { text: string; gap: number }): PdfLine => ({ page: 1, text, x: 60, y: 500, size: 10, font: "m", ...(tail ? { tail } : {}) });

  it("reads a spaced number, an l for the digit 1 and a letter-comma number, as a run of its own at the margin", () => {
    expect(equationOf(eq("J = K S exp ( 1 )", { text: "( 1 )", gap: 80 }))?.number).toBe("(1)");
    expect(equationOf(eq("J = K S exp ( l )", { text: "( l )", gap: 80 }))?.number).toBe("(1)");
    expect(equationOf(eq("a = b + c (7a,b,c)", { text: "(7a,b,c)", gap: 80 }))?.number).toBe("(7a,b,c)");
  });

  it("still reads a number on a one-run row (an OCR line written whole) by its words", () => {
    expect(equationOf(eq("a = b + c (2)"))?.number).toBe("(2)");
  });

  it("refuses a citation of an equation, a figure or a table, and a number that is no run of its own (it is the tail of a sentence's run)", () => {
    expect(equationOf(eq("is as in Eq. (3)"))).toBeNull();
    expect(equationOf(eq("J- h = 2 presentation (Fig. 1a) according to Eq. (12)", { text: "(12)", gap: 80 }))).toBeNull();
    expect(equationOf(eq("the rate is = 0.5 and as shown in (3)", { text: "in (3)", gap: 2 }))).toBeNull();
  });
});

describe("1-B3-04 notation rows are not headings", () => {
  // A big bracket glyph the font could not map (control characters around a symbol), set at 2.4 x the body, and the
  // small fragment rows of the same stack.
  const rows: Row[] = [
    ["Introduction", { fontName: "head", height: 14 }],
    ...PROSE.map((t): Row => [t]),
    ["\u001d DG(crit)\u001e", { fontName: "math", height: 24 }],
    ["RT RT", { height: 7 }],
    ["kT", { height: 7 }],
    ...PROSE.map((t): Row => [t]),
    ["Results", { fontName: "head", height: 14 }],
    ...PROSE.map((t): Row => [t]),
  ];
  const pages = [pageOf(1, rows, 780, 18), pageOf(2, PROSE.map((t): Row => [t]))];

  it("keeps the bracket glyph row and the fragment rows out of headings and prose", () => {
    const sections = buildOutline(pages).sections ?? [];
    expect(sections.map((s) => s.heading)).toEqual(["Introduction", "Results"]);
    const text = sections.map((s) => s.text).join("\n");
    expect(text).not.toContain("RT RT");
    expect(text).not.toContain("DG(crit)");
  });

  it("keeps a heading with a lost symbol between two letters or digits (a word, not a bracket)", () => {
    const heading = "Characterization of KyMnO2\u0001zH2O products";
    const real = [pageOf(1, [["Introduction", { fontName: "head", height: 14 }], ...PROSE.map((t): Row => [t]), [heading, { fontName: "head", height: 14 }], ...PROSE.map((t): Row => [t])])];
    expect(headingsOf(real)).toContain(heading);
  });
});

describe("E2 / 1-B2-06 small-capital headings on a scan", () => {
  // Capitals only, a little under the body, alone between two paragraphs, with prose under it; page-local font ids so the
  // paper reads as a scan (item 1's gate).
  const pageWith = (n: number, scan: boolean, extra: Row[] = []): PdfPageText => {
    const font = scan ? `page-${n}-font` : "shared-font";
    const body = (rows: string[]): Row[] => rows.map((t): Row => [t, { fontName: font, height: 11 }]);
    const rows: Row[] = [
      ...body(PROSE),
      ["THEORY OF GROWTH", { fontName: font, height: 9, y: 780 - PROSE.length * 12 - 14 }],
      ...body(PROSE).map(([t, at], i): Row => [t, { ...at, y: 780 - PROSE.length * 12 - 14 - 20 - i * 12 }]),
      ...extra,
    ];
    return { page: n, items: rows.map(([t, at], i) => item(t, { y: 780 - i * 12, ...at })) };
  };
  const pages = (scan: boolean) => [1, 2, 3, 4].map((n) => pageWith(n, scan));

  it("takes a line of capitals standing alone above prose as a heading, on a scan", () => {
    expect(headingsOf(pages(true))).toContain("THEORY OF GROWTH");
  });

  it("leaves a born-digital paper as it was (the gate is the scan reading)", () => {
    expect(headingsOf(pages(false))).not.toContain("THEORY OF GROWTH");
  });

  it("does not take letter-spaced capitals, a caption with a quote in a word, or a title with no prose under it", () => {
    const noise = (text: string, top: number): PdfPageText => ({
      page: 5,
      items: [item(text, { fontName: "page-5-font", height: 9, y: top }), ...PROSE.map((t, i) => item(t, { fontName: "page-5-font", height: 11, y: top - 100 - i * 12 }))],
    });
    for (const text of ["T A B L E II", "F'IGURE ONE", "HARDNESS AND WEAR"]) {
      const last = noise(text, 600);
      // the third check: nothing but a row of figures under the title
      const rows = text === "HARDNESS AND WEAR" ? { ...last, items: [last.items[0], item("1 2 3 4 5 6 7", { fontName: "page-5-font", height: 9, y: 590 })] } : last;
      expect(headingsOf([...pages(true), rows])).not.toContain(text);
    }
  });
});

describe("H-1 (round 4) a row that reads as a piece of a sentence is not a heading on a scan", () => {
  // A scan (page-local font ids) whose page 2 opens with one extra row in another face, set 0.6 of a leading above the prose.
  const scanWith = (row: string, gap = 30): PdfPageText[] =>
    [1, 2, 3, 4].map((n) => {
      const base = pageOf(n, [...PROSE, ...PROSE].map((t): Row => [t, { fontName: `page-${n}-font` }]), 700);
      return n === 2 ? { ...base, items: [item(row, { fontName: "page-2-italic", y: 700 + gap }), ...base.items] } : base;
    });
  it("refuses a row that ends mid-sentence, or a long row with a finite verb", () => {
    expect(headingsOf(scanWith("Electrocrystallization will be considered in this paper as the science and"))).not.toContain("Electrocrystallization will be considered in this paper as the science and");
    expect(headingsOf(scanWith("Zinc alloys were also studied for high current density plating"))).not.toContain("Zinc alloys were also studied for high current density plating");
  });
  it("refuses an OCR label of a figure squeezed between rows, and keeps a real heading and a capitals row ending on OF", () => {
    expect(headingsOf(scanWith("Medium I tigh", 8))).not.toContain("Medium I tigh");
    expect(headingsOf(scanWith("Crystal growth"))).toContain("Crystal growth");
    expect(headingsOf(scanWith("THE PROPERTIES OF"))).toContain("THE PROPERTIES OF");
  });
});

describe("H-3 / H-4 (round 4) a scan's capitals titles nest the mixed-case titles between them", () => {
  // Page 2 of a scan: THEORY OF GROWTH, a sub-heading with text, an empty sub-heading ("Seed layers") followed at once by
  // another ("Edge growth"), APPLICATIONS. Page-local font ids make the paper read as a scan (item 1's gate).
  const build = (scan: boolean): PdfPageText[] =>
    [1, 2, 3, 4].map((n) => {
      const body = scan ? `page-${n}-font` : "shared-font";
      const alt = scan ? `page-${n}-italic` : "shared-italic";
      const prose = (top: number): Row[] => PROSE.map((t, i): Row => [t, { fontName: body, height: 11, y: top - i * 12 }]);
      const rows: Row[] = n === 1 ? [["INTRODUCTION", { fontName: body, height: 9, y: 790 }], ...prose(766)] : [...prose(780)];
      if (n === 2) {
        rows.push(["THEORY OF GROWTH", { fontName: body, height: 9, y: 700 }], ...prose(676));
        rows.push(["Crystal growth", { fontName: alt, height: 11, y: 592 }], ...prose(568));
        rows.push(["Seed layers", { fontName: alt, height: 11, y: 490 }], ["Edge growth", { fontName: alt, height: 11, y: 460 }], ...prose(436));
        rows.push(["APPLICATIONS", { fontName: body, height: 9, y: 352 }], ...prose(328));
      }
      return { page: n, items: rows.map(([t, at]) => item(t, at)) };
    });
  const levels = (pages: PdfPageText[]) => (buildOutline(pages).sections ?? []).map((s) => [s.heading, s.level ?? 1]);

  it("keeps an empty sub-heading and nests the sub-headings (level 2) between two capitals titles", () => {
    const got = levels(build(true));
    expect(got).toContainEqual(["THEORY OF GROWTH", 1]);
    expect(got).toContainEqual(["Crystal growth", 2]);
    expect(got).toContainEqual(["Seed layers", 2]);
    expect(got).toContainEqual(["Edge growth", 2]);
    expect(got).toContainEqual(["APPLICATIONS", 1]);
  });

  it("leaves a born-digital paper's levels as they were (no level 2 from the capitals rule)", () => {
    expect((buildOutline(build(false)).sections ?? []).filter((s) => s.level === 2)).toEqual([]);
  });

  it("does not nest a mixed-case heading after the last capitals title, nor under a running head with digits", () => {
    const pages = build(true).map((p, n) => (n === 3 ? { ...p, items: [item("1508 J. ELECTROCHEM. SOC. NOVEMBER 1969", { fontName: "page-4-font", height: 9, y: 790 }), ...p.items] } : p));
    expect(levels(pages)).toContainEqual(["Crystal growth", 2]);
    const none = build(true).map((p) => ({ ...p, items: p.items.filter((i) => i.str !== "APPLICATIONS") }));
    expect(levels(none).filter(([, l]) => l === 2)).toEqual([]);
  });
});

describe("H-5 (round 4) a scan's paragraph that opens with a printed run-in title", () => {
  // Page 2: a heading in its own face, then a paragraph in the body face whose first line is `opening`, then prose.
  const build = (opening: string, scan: boolean): PdfPageText[] =>
    [1, 2, 3, 4].map((n) => {
      const body = scan ? `page-${n}-font` : "shared-font";
      const alt = scan ? `page-${n}-italic` : "shared-italic";
      const prose = (top: number): Row[] => PROSE.map((t, i): Row => [t, { fontName: body, height: 11, y: top - i * 12 }]);
      const rows: Row[] = [...prose(780)];
      if (n === 2) rows.push(["Experimental", { fontName: alt, height: 11, y: 690 }], [opening, { fontName: body, height: 11, y: 666 }], ...prose(654));
      return { page: n, items: rows.map(([t, at]) => item(t, at)) };
    });
  const sectionsOf = (pages: PdfPageText[]) => buildOutline(pages).sections ?? [];

  it("makes the title the heading (level 2 under its section) and keeps the rest of the line as the paragraph's first words", () => {
    const got = sectionsOf(build("Model of the cell.--The cell was sealed under argon", true));
    const row = got.find((s) => s.heading === "Model of the cell");
    expect(row?.level).toBe(2);
    expect(row?.text).toContain("The cell was sealed under argon");
    expect(row?.text).not.toContain("--");
    expect(got.find((s) => s.heading === "Experimental")).toBeTruthy();
  });

  it("takes the dash forms, and leaves a born-digital paper and non-titles alone", () => {
    expect(sectionsOf(build("Procedure.\u2014Following the insertion of the electrode", true)).map((s) => s.heading)).toContain("Procedure");
    expect(sectionsOf(build("Model of the cell.--The cell was sealed under argon", false)).map((s) => s.heading)).not.toContain("Model of the cell");
    for (const opening of ["model of the cell.--the cell was sealed", "Fig. 3.--The cell was sealed under argon", "The cell was sealed under argon and was found tight.--Then", "Run 2.--The cell was sealed under argon"]) {
      expect(sectionsOf(build(opening, true)).map((s) => s.heading).filter((h) => h && !["Experimental"].includes(h))).toEqual([]);
    }
  });
});
