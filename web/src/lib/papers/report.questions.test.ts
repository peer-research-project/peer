import { describe, expect, it } from "vitest";
import type { ExtractedDocument } from "./html-text";
import { REPORT_CAPS, sanitizePaperReport, type PaperReport } from "./report";
import { verifyReportEvidence } from "./evidence";
import { unansweredQuestions } from "@/components/reader/for-your-questions";

// P2-02 (§1g.3; acceptance §3d 9, 10): the server's hand on the answers to
// the reader's questions. The model's `question` is never trusted (the
// request's own text by index), every cap holds, every answer's evidence is
// the paper's own sentence or the answer is gone and counted, a "Read next"
// names a real section, and a term is the paper's definition or labelled as
// Peer's words. Without questions, nothing about a report changes.

const ABSTRACT = "We charged quillwort cells fast and opened every one of them afterwards.";
const SENT = {
  intro: "Quillwort cathodes are used in small cells because they store a great deal of charge.",
  methods: "We cycled twelve quillwort cells at three charge rates for one month in a warm room.",
  results: "Cracking along the grain boundaries rose with the charge rate in every cell we opened.",
};
const DOC: ExtractedDocument = {
  source: "pdf",
  figureCaptions: [{ ordinal: 1, label: "Figure 1", caption: "Cracks along grain boundaries against the charge rate in twelve cells.", page: 4 }],
  sections: [
    { id: "s0", heading: "Abstract", canonical: "abstract", text: ABSTRACT },
    { id: "s1", heading: "1 Introduction", canonical: "introduction", text: SENT.intro, page: 1 },
    { id: "s2", heading: "2 Methods", canonical: "methods", text: SENT.methods, page: 2 },
    { id: "s3", heading: "3 Results", canonical: "results", text: SENT.results, page: 4 },
  ],
};

/** A model answer with every block — and, volunteered, the question blocks. */
const RAW = {
  skim: [
    { text: "Fast charging cracks quillwort cathodes.", evidence: SENT.results },
    { text: "Invented.", evidence: "A sentence that the paper never wrote anywhere at all, not even once." },
  ],
  whatItProposes: {
    summary: "It charges cells fast and looks for cracks.",
    methods: [{ text: "Twelve cells at three rates.", evidence: SENT.methods }],
    newHere: ["Cracks are counted cell by cell."],
  },
  resultsAndSignificance: {
    summary: "Cracking rose with the charge rate.",
    keyResults: [{ title: "Cracks", detail: "More cracks at higher rates.", evidence: SENT.results, novelty: "First count of cracks." }],
  },
  limitations: [{ text: "One month only.", evidence: SENT.methods }],
  nextStep: { text: "Cycle for a year.", evidence: SENT.intro },
  relationToYourWork: { basedOn: "my project", items: [{ text: "Relates.", evidence: SENT.intro }] },
  forYourQuestions: [{ question: "volunteered", verdict: "answered", answers: [{ text: "x", evidence: SENT.results, sectionId: "s3" }], readNext: [] }],
  terms: [{ term: "quillwort", definition: "a plant" }],
  provenance: { basis: "model-fulltext", droppedClaims: 0 },
};

/** `sanitizePaperReport(RAW)` and `verifyReportEvidence` of it, as the code
 *  before P2-02 (28fa8cd) produced them — captured by running it. */
const BEFORE = JSON.parse(
  '{"sanitized":{"skim":[{"text":"Fast charging cracks quillwort cathodes.","evidence":"Cracking along the grain boundaries rose with the charge rate in every cell we opened."},{"text":"Invented.","evidence":"A sentence that the paper never wrote anywhere at all, not even once."}],"whatItProposes":{"summary":"It charges cells fast and looks for cracks.","methods":[{"text":"Twelve cells at three rates.","evidence":"We cycled twelve quillwort cells at three charge rates for one month in a warm room."}],"newHere":["Cracks are counted cell by cell."]},"resultsAndSignificance":{"summary":"Cracking rose with the charge rate.","keyResults":[{"title":"Cracks","detail":"More cracks at higher rates.","evidence":"Cracking along the grain boundaries rose with the charge rate in every cell we opened.","novelty":"First count of cracks."}]},"provenance":{"basis":"model-fulltext","droppedClaims":0},"limitations":[{"text":"One month only.","evidence":"We cycled twelve quillwort cells at three charge rates for one month in a warm room."}],"relationToYourWork":{"basedOn":"my project","items":[{"text":"Relates.","evidence":"Quillwort cathodes are used in small cells because they store a great deal of charge."}]},"nextStep":{"text":"Cycle for a year.","evidence":"Quillwort cathodes are used in small cells because they store a great deal of charge."}},"verified":{"report":{"skim":[{"text":"Fast charging cracks quillwort cathodes.","evidence":"Cracking along the grain boundaries rose with the charge rate in every cell we opened.","evidenceWhere":"3 Results"}],"whatItProposes":{"summary":"It charges cells fast and looks for cracks.","methods":[{"text":"Twelve cells at three rates.","evidence":"We cycled twelve quillwort cells at three charge rates for one month in a warm room.","evidenceWhere":"2 Methods"}],"newHere":["Cracks are counted cell by cell."]},"resultsAndSignificance":{"summary":"Cracking rose with the charge rate.","keyResults":[{"title":"Cracks","detail":"More cracks at higher rates.","evidence":"Cracking along the grain boundaries rose with the charge rate in every cell we opened.","novelty":"First count of cracks.","evidenceWhere":"3 Results"}]},"provenance":{"basis":"model-fulltext","droppedClaims":1},"limitations":[{"text":"One month only.","evidence":"We cycled twelve quillwort cells at three charge rates for one month in a warm room.","evidenceWhere":"2 Methods"}],"relationToYourWork":{"basedOn":"my project","items":[{"text":"Relates.","evidence":"Quillwort cathodes are used in small cells because they store a great deal of charge.","evidenceWhere":"1 Introduction"}]},"nextStep":{"text":"Cycle for a year.","evidence":"Quillwort cathodes are used in small cells because they store a great deal of charge.","evidenceWhere":"1 Introduction"}},"dropped":1}}',
) as { sanitized: PaperReport; verified: { report: PaperReport; dropped: number } };

const Q = ["Does cracking rise with the charge rate?", "How many cells were cycled?", "Is the room temperature controlled?"];

function verify(raw: unknown, questions: readonly string[] = Q) {
  return verifyReportEvidence(sanitizePaperReport(raw, { questions }), { abstract: ABSTRACT, doc: DOC });
}

describe("a report without questions is the report it was (§1g.3)", () => {
  it("sanitizes byte-identically, and drops the question blocks the model volunteered", () => {
    expect(JSON.stringify(sanitizePaperReport(RAW))).toBe(JSON.stringify(BEFORE.sanitized));
    expect(JSON.stringify(sanitizePaperReport(RAW, { questions: [] }))).toBe(JSON.stringify(BEFORE.sanitized));
    expect(sanitizePaperReport(RAW)).not.toHaveProperty("forYourQuestions");
    expect(sanitizePaperReport(RAW)).not.toHaveProperty("terms");
  });

  it("preserves all other verified bytes while grounding unsupported free prose", () => {
    const verified = verifyReportEvidence(sanitizePaperReport(RAW), { abstract: ABSTRACT, doc: DOC });
    // The authorized source-truth guard replaces unsupported free summaries
    // with supported excerpts and removes unsupported novelty. Keep BEFORE as
    // the original baseline and require every remaining byte to stay intact.
    const expected = structuredClone(BEFORE.verified);
    expected.report.whatItProposes.summary = SENT.methods;
    delete expected.report.whatItProposes.newHere;
    expected.report.resultsAndSignificance.summary = SENT.results;
    // Re-aimed for R-BYOK-2 (W25, 2026-11-05): RAW's "new here" line and its
    // result's novelty ("First count of cracks.") carry no sentence of the
    // paper that states them, so both are removed and both are counted —
    // the baseline's one drop becomes three. Every other byte is unchanged.
    delete expected.report.resultsAndSignificance.keyResults[0].novelty;
    expected.report.provenance.droppedClaims += 2;
    expected.dropped += 2;
    expect(JSON.stringify(verified)).toBe(JSON.stringify(expected));
    expect(verified.report.resultsAndSignificance.keyResults[0]).not.toHaveProperty("novelty");
    expect(verified.report.whatItProposes.summary).not.toBe(BEFORE.verified.report.whatItProposes.summary);
    expect(verified.report.whatItProposes).not.toHaveProperty("newHere");
    expect(verified.report.resultsAndSignificance.summary).not.toBe(BEFORE.verified.report.resultsAndSignificance.summary);
  });
});

describe("the server's hand on forYourQuestions (§1g.3)", () => {
  // Re-aimed 2026-12-14 (safe question matching): this used a paraphrase that
  // shares no word with its question, and an empty copy, and expected both
  // kept by position. Position no longer places an entry whose copy matches
  // nothing, so the copies here are the model's small changes to the
  // question; the assertions it was about — the request's own text is kept,
  // entries past the request's count are dropped — are unchanged.
  it("writes the request's own question over the model's copy, and drops entries beyond the request's count", () => {
    const report = sanitizePaperReport(
      {
        forYourQuestions: [
          { question: "  does CRACKING rise with the charge rate  ", verdict: "answered", answers: [{ text: "Yes.", evidence: SENT.results, sectionId: "s3" }], readNext: [] },
          { question: "How many cells were cycled", verdict: "partly", answers: [], readNext: [] },
          { question: "a question nobody asked", verdict: "answered", answers: [], readNext: [] },
          { question: "and another", verdict: "answered", answers: [], readNext: [] },
        ],
      },
      { questions: Q.slice(0, 2) },
    );

    expect(report.forYourQuestions?.map((entry) => entry.question)).toEqual(Q.slice(0, 2));
    expect(report.forYourQuestions).toHaveLength(2);
    expect(report.provenance.droppedClaims).toBe(2);
  });

  it("caps: 5 questions, 3 answers of ≤ 360 characters, 4 readNext with why ≤ 160, 8 terms with term ≤ 60 and definition ≤ 160", () => {
    const long = (n: number) => "w ".repeat(n).trim();
    const entry = {
      question: "q",
      verdict: "answered",
      answers: Array.from({ length: 6 }, () => ({ text: long(400), evidence: SENT.results, sectionId: "s3" })),
      // P2-08b (§1g.19 a, F4): six rows over six DISTINCT sections. This used six
      // copies of section s2 and expected four, which only held because a repeat
      // was kept; a repeat is now one row, so the cap needs distinct sections to
      // be reached. The cap itself (four) is asserted exactly as before.
      readNext: Array.from({ length: 6 }, (_, i) => ({ sectionId: `s${i + 1}`, why: long(200), kind: "answer" })),
    };
    const report = sanitizePaperReport(
      {
        // Re-aimed 2026-12-14 (safe question matching): every entry copied back
        // "q", which matches none of the questions; each now copies back its own.
        forYourQuestions: Array.from({ length: 7 }, (_, i) => ({ ...entry, question: String(i + 1) })),
        terms: Array.from({ length: 10 }, () => ({ term: long(80), definition: long(200) })),
      },
      { questions: ["1", "2", "3", "4", "5", "6", "7"] },
    );

    expect(REPORT_CAPS).toMatchObject({ questions: 5, answers: 3, readNext: 4, terms: 8, answerChars: 360, whyChars: 160, termChars: 60, definitionChars: 160 });
    expect(report.forYourQuestions).toHaveLength(5);
    for (const item of report.forYourQuestions ?? []) {
      expect(item.answers).toHaveLength(3);
      for (const answer of item.answers) expect(answer.text.length).toBeLessThanOrEqual(360);
      expect(item.readNext).toHaveLength(4);
      for (const next of item.readNext) expect(next.why.length).toBeLessThanOrEqual(160);
    }
    expect(report.terms).toHaveLength(8);
    for (const term of report.terms ?? []) {
      expect(term.term.length).toBeLessThanOrEqual(60);
      expect(term.definition.length).toBeLessThanOrEqual(160);
    }
  });

  it("keeps only the verdicts and kinds the schema names", () => {
    const report = sanitizePaperReport(
      {
        forYourQuestions: [
          { verdict: "maybe", answers: [], readNext: [] },
          { verdict: "partly", answers: [], readNext: [{ sectionId: "s2", why: "Counts.", kind: "aside" }, { sectionId: "s2", why: "Counts.", kind: "background" }] },
        ],
      },
      { questions: Q.slice(0, 2) },
    );

    expect(report.forYourQuestions?.map((entry) => entry.question)).toEqual([Q[1]]);
    expect(report.forYourQuestions?.[0].readNext).toEqual([{ sectionId: "s2", why: "Counts.", kind: "background" }]);
  });
});

// P2-08b (§1g.19 a, F4): a model that names one section twice must not make
// the page draw it twice (and break React's keys). The sanitizer keeps one row
// per section: the first wins, and an `answer` beats a `background` for the
// same section. The cap of four counts distinct sections.
describe("readNext is distinct by section (P2-08b, F4)", () => {
  const nextOf = (readNext: unknown[]) =>
    sanitizePaperReport({ forYourQuestions: [{ verdict: "partly", answers: [], readNext }] }, { questions: Q.slice(0, 1) }).forYourQuestions?.[0].readNext;

  it("keeps the first row for a section named twice", () => {
    expect(
      nextOf([
        { sectionId: "s1", why: "First.", kind: "answer" },
        { sectionId: "s2", why: "Other.", kind: "background" },
        { sectionId: "s1", why: "Again.", kind: "answer" },
      ]),
    ).toEqual([
      { sectionId: "s1", why: "First.", kind: "answer" },
      { sectionId: "s2", why: "Other.", kind: "background" },
    ]);
  });

  it("an answer row replaces an earlier background row for the same section, in its place", () => {
    expect(
      nextOf([
        { sectionId: "s1", why: "Context.", kind: "background" },
        { sectionId: "s2", why: "Other.", kind: "background" },
        { sectionId: "s1", why: "It answers.", kind: "answer" },
      ]),
    ).toEqual([
      { sectionId: "s1", why: "It answers.", kind: "answer" },
      { sectionId: "s2", why: "Other.", kind: "background" },
    ]);
  });

  it("a background row never replaces an earlier answer row", () => {
    expect(
      nextOf([
        { sectionId: "s1", why: "It answers.", kind: "answer" },
        { sectionId: "s1", why: "Context.", kind: "background" },
      ]),
    ).toEqual([{ sectionId: "s1", why: "It answers.", kind: "answer" }]);
  });

  it("the cap of four counts distinct sections, not rows", () => {
    const rows = [1, 1, 2, 2, 3, 4, 5, 6].map((n) => ({ sectionId: `s${n}`, why: `Row ${n}.`, kind: "answer" }));

    expect(nextOf(rows)?.map((next) => next.sectionId)).toEqual(["s1", "s2", "s3", "s4"]);
  });
});

describe("verbatim verification of the answers (§1g.3)", () => {
  it("locates each answer: evidenceWhere and page from its section; the model's sectionId kept when right, corrected when wrong", () => {
    const { report, dropped } = verify({
      forYourQuestions: [
        {
          question: Q[0],
          verdict: "answered",
          answers: [
            { text: "It rises.", evidence: SENT.results, sectionId: "s3" },
            { text: "Twelve.", evidence: SENT.methods, sectionId: "s3" },
            { text: "From the abstract.", evidence: ABSTRACT, sectionId: "s2" },
          ],
          readNext: [{ sectionId: "s3", why: "The counts.", kind: "answer" }],
        },
      ],
    });

    expect(dropped).toBe(0);
    expect(report.forYourQuestions?.[0].answers).toEqual([
      { text: "It rises.", evidence: SENT.results, evidenceWhere: "3 Results", sectionId: "s3", page: 4 },
      { text: "Twelve.", evidence: SENT.methods, evidenceWhere: "2 Methods", sectionId: "s2", page: 2 },
      // The abstract is quoted as itself: no section, no page.
      { text: "From the abstract.", evidence: ABSTRACT, evidenceWhere: "abstract" },
    ]);
    expect(report.forYourQuestions?.[0].verdict).toBe("answered");
  });

  // P2-08b (§1g.21 (2)): the title and the first assertion below used to say
  // "with every answer gone the verdict is not_addressed" (§1g.3). That was a
  // false statement about the paper when the model had offered answers that
  // failed verification; the ruling gives the verifier a fourth verdict,
  // `unverified`, for exactly that case. The drops are still counted, the
  // answers still gone — only the verdict word changes, so the rest stands.
  it("drops an answer whose evidence is not the paper's and counts it; with every answer gone the verdict is unverified", () => {
    const { report, dropped } = verify({
      forYourQuestions: [
        {
          question: Q[0],
          verdict: "answered",
          answers: [
            { text: "Paraphrased.", evidence: "Cracks went up when the cells were charged faster than before.", sectionId: "s3" },
            { text: "Invented.", evidence: "The cells were kept at exactly twenty degrees for the whole month.", sectionId: "s2" },
          ],
          readNext: [],
        },
        { question: Q[1], verdict: "partly", answers: [{ text: "Kept.", evidence: SENT.methods, sectionId: "s2" }, { text: "Gone.", evidence: "Nothing like this sentence is anywhere in the paper at all, really." }], readNext: [] },
      ],
    });

    expect(report.forYourQuestions?.[0]).toMatchObject({ question: Q[0], verdict: "unverified", answers: [] });
    expect(report.forYourQuestions?.[1]).toMatchObject({ question: Q[1], verdict: "partly" });
    expect(report.forYourQuestions?.[1].answers.map((answer) => answer.text)).toEqual(["Kept."]);
    expect(dropped).toBe(3);
    expect(report.provenance.droppedClaims).toBe(3);
  });

  // P2-08b (§1g.21 (2), clarified 03:1xZ): `unverified` needs an entry that
  // carried at least one answer and lost them all to verification; `partly`
  // and `answered` entries both qualify, an entry that arrived with none does
  // not, and a `not_addressed` entry is left as it is.
  it("sets unverified only when an answered or partly entry carried answers and every one failed; read next rows are kept", () => {
    const failing = [{ text: "Gone.", evidence: "Nothing like this sentence is anywhere in the paper at all, really.", sectionId: "s3" }];
    const { report, dropped } = verify({
      forYourQuestions: [
        { verdict: "answered", answers: failing, readNext: [{ sectionId: "s3", why: "The counts.", kind: "answer" }] },
        { verdict: "partly", answers: failing, readNext: [{ sectionId: "s1", why: "The setting.", kind: "background" }] },
        { verdict: "answered", answers: [], readNext: [] },
      ],
    });

    expect(report.forYourQuestions?.map((entry) => [entry.verdict, entry.answers.length])).toEqual([
      ["unverified", 0],
      ["unverified", 0],
      // Zero answers in: nothing was offered to verify, so nothing was unverified.
      ["not_addressed", 0],
    ]);
    expect(report.forYourQuestions?.[0].readNext).toEqual([{ sectionId: "s3", why: "The counts.", kind: "answer" }]);
    expect(report.forYourQuestions?.[1].readNext).toEqual([{ sectionId: "s1", why: "The setting.", kind: "background" }]);
    expect(dropped).toBe(2);
    expect(report.provenance.droppedClaims).toBe(2);
  });

  it("a not_addressed entry that arrived with answers stays not_addressed: the model said nothing was there, nothing was verified or dropped", () => {
    const { report, dropped } = verify({
      forYourQuestions: [
        { question: Q[0], verdict: "not_addressed", answers: [{ text: "Gone.", evidence: "Nothing like this sentence is anywhere in the paper at all, really." }], readNext: [] },
      ],
    });

    expect(report.forYourQuestions?.[0]).toMatchObject({ verdict: "not_addressed", answers: [] });
    expect(dropped).toBe(0);
  });

  it("only the verifier sets unverified: a model-sent unverified is a not_addressed entry, never one that survives into the report", () => {
    const sanitized = sanitizePaperReport(
      { forYourQuestions: [{ verdict: "unverified", answers: [{ text: "Yes.", evidence: SENT.results, sectionId: "s3" }], readNext: [] }] },
      { questions: Q.slice(0, 1) },
    );
    expect(sanitized.forYourQuestions).toHaveLength(1);
    expect(sanitized.forYourQuestions?.[0].verdict).toBe("not_addressed");

    const { report } = verifyReportEvidence(sanitized, { abstract: ABSTRACT, doc: DOC });
    expect(report.forYourQuestions?.[0]).toMatchObject({ question: Q[0], verdict: "not_addressed", answers: [] });
  });

  // P2-08b (§1g.16, F1) on the answers: an answer whose middle was changed is
  // not the paper's sentence. Sentences here are 80–90 characters, so the long
  // one joins two of them in one section, as the paper would.
  it("drops an answer whose middle was altered, counts it, and calls an entry left with none unverified (P2-08b, §1g.16)", () => {
    const long = `${SENT.methods} ${SENT.results}`;
    const doc: ExtractedDocument = {
      ...DOC,
      sections: DOC.sections.map((section) => (section.id === "s2" ? { ...section, text: long } : section)),
    };
    // The edit sits in the middle: past the first 80 characters, before the last 40.
    const flipped = long.replace("Cracking along the grain boundaries", "Cracking across the grain boundaries");
    expect(flipped.indexOf("across")).toBeGreaterThan(80);
    expect(long.length - flipped.indexOf("across")).toBeGreaterThan(40);
    const run = (evidence: string) =>
      verifyReportEvidence(
        sanitizePaperReport({ forYourQuestions: [{ verdict: "answered", answers: [{ text: "x", evidence, sectionId: "s2" }], readNext: [] }] }, { questions: Q.slice(0, 1) }),
        { abstract: ABSTRACT, doc },
      );

    const exact = run(long);
    expect(exact.dropped).toBe(0);
    expect(exact.report.forYourQuestions?.[0]).toMatchObject({ verdict: "answered" });
    expect(exact.report.forYourQuestions?.[0].answers).toHaveLength(1);

    const altered = run(flipped);
    expect(altered.dropped).toBe(1);
    expect(altered.report.provenance.droppedClaims).toBe(1);
    expect(altered.report.forYourQuestions?.[0]).toMatchObject({ verdict: "unverified", answers: [] });
  });

  it("an answered verdict with no answer at all is not_addressed; a not_addressed verdict carries no answers", () => {
    const { report, dropped } = verify({
      forYourQuestions: [
        { question: Q[0], verdict: "answered", answers: [], readNext: [] },
        { question: Q[1], verdict: "not_addressed", answers: [{ text: "But here.", evidence: SENT.results }], readNext: [] },
      ],
    });

    expect(report.forYourQuestions?.map((entry) => [entry.verdict, entry.answers.length])).toEqual([
      ["not_addressed", 0],
      ["not_addressed", 0],
    ]);
    expect(dropped).toBe(0);
  });

  it("drops and counts a readNext whose section is not a section of the paper's body", () => {
    const { report, dropped } = verify({
      forYourQuestions: [
        {
          question: Q[1],
          verdict: "partly",
          answers: [{ text: "Twelve.", evidence: SENT.methods, sectionId: "s2" }],
          readNext: [
            { sectionId: "s2", why: "How it was done.", kind: "answer" },
            { sectionId: "s9", why: "Nowhere.", kind: "answer" },
            { sectionId: "s0", why: "The abstract is not a section to read next.", kind: "background" },
            { sectionId: "s1", why: "What a quillwort cathode is.", kind: "background" },
          ],
        },
      ],
    });

    expect(report.forYourQuestions?.[0].readNext.map((next) => next.sectionId)).toEqual(["s2", "s1"]);
    expect(dropped).toBe(2);
  });
});

describe("terms (§1g.3)", () => {
  it("keeps a term the paper defines, verified and placed; labels one without evidence as Peer's words; drops one whose evidence is not the paper's", () => {
    const { report, dropped } = verify({
      forYourQuestions: [{ verdict: "partly", answers: [{ text: "Twelve.", evidence: SENT.methods, sectionId: "s2" }], readNext: [] }],
      terms: [
        { term: "quillwort cathode", definition: "The cathode these cells use.", evidence: SENT.intro },
        { term: "charge rate", definition: "How fast a cell is charged." },
        { term: "grain boundary", definition: "Where crystals meet.", evidence: "A grain boundary is where two crystals of the cathode meet each other." },
      ],
    });

    expect(report.terms).toEqual([
      { term: "quillwort cathode", definition: "The cathode these cells use.", evidence: SENT.intro, evidenceWhere: "1 Introduction", sectionId: "s1", page: 1 },
      { term: "charge rate", definition: "How fast a cell is charged.", peer: true },
    ]);
    expect(dropped).toBe(1);
  });

  // P2-08b (§1g.16, F1): a term's "the paper's definition" is the whole quote
  // or nothing — one altered in the middle is dropped, counted, and `terms`
  // is absent when it was the only one.
  it("drops and counts a term whose evidence was altered in the middle (P2-08b, §1g.16)", () => {
    const long = `${SENT.methods} ${SENT.results}`;
    const doc: ExtractedDocument = {
      ...DOC,
      sections: DOC.sections.map((section) => (section.id === "s2" ? { ...section, text: long } : section)),
    };
    const flipped = long.replace("Cracking along the grain boundaries", "Cracking across the grain boundaries");
    const { report, dropped } = verifyReportEvidence(
      sanitizePaperReport(
        {
          forYourQuestions: [{ verdict: "partly", answers: [{ text: "Twelve.", evidence: SENT.methods, sectionId: "s2" }], readNext: [] }],
          terms: [{ term: "grain boundary", definition: "Where crystals meet.", evidence: flipped }],
        },
        { questions: Q.slice(0, 1) },
      ),
      { abstract: ABSTRACT, doc },
    );

    expect(dropped).toBe(1);
    expect(report.provenance.droppedClaims).toBe(1);
    expect(report).not.toHaveProperty("terms");
  });

  it("leaves terms absent when none survives", () => {
    const { report } = verify({
      forYourQuestions: [{ verdict: "partly", answers: [{ text: "Twelve.", evidence: SENT.methods }], readNext: [] }],
      terms: [{ term: "grain boundary", definition: "Where crystals meet.", evidence: "A grain boundary is where two crystals of the cathode meet each other." }],
    });
    expect(report).not.toHaveProperty("terms");
  });
});

// P2-02b (§1g.12), made safe 2026-12-14: an entry belongs to the question
// whose text it copied back — exactly (trimmed, case-insensitive, whitespace
// collapsed), or closely (most meaningful words shared, and clearly nearer that
// question than any other). Position places an entry only when the model
// copied back no text at all and sent one entry per question. Any other entry
// is dropped and counted. The request's own text is still the one kept.
describe("answers follow the question's text; position only when it is the one signal (P2-02b)", () => {
  const entry = (question: string, verdict = "partly") => ({ question, verdict, answers: [], readNext: [] });

  it("a skipped middle question: the later entries land on their own questions", () => {
    const report = sanitizePaperReport(
      { forYourQuestions: [entry(Q[0], "answered"), entry(Q[2], "not_addressed")] },
      { questions: Q },
    );

    expect(report.forYourQuestions?.map((item) => [item.question, item.verdict])).toEqual([
      [Q[0], "answered"],
      [Q[2], "not_addressed"],
    ]);
    expect(report.provenance.droppedClaims).toBe(0);
  });

  // Re-aimed 2026-12-14 (safe question matching): this said "and nothing
  // looser", and dropped the copy without its "?". A copy that differs only in
  // punctuation now matches its question closely (the same words), so it is
  // kept under Q[0] instead of being dropped.
  it("matches exactly after trimming, case and whitespace; a copy without its question mark matches closely", () => {
    const report = sanitizePaperReport(
      { forYourQuestions: [entry("  how MANY   cells were\tcycled? "), entry("Does cracking rise with the charge rate")] },
      { questions: Q },
    );

    expect(report.forYourQuestions?.map((item) => item.question)).toEqual([Q[0], Q[1]]);
    expect(report.provenance.droppedClaims).toBe(0);
  });

  // Re-aimed 2026-12-14 (safe question matching): this was the unsafe rule
  // itself — an entry whose text matched nothing took its free position, so
  // an answer to some other question would be shown under Q[0]. Such an entry
  // is now dropped and counted, and Q[0] has no entry.
  it("an entry with unknown text is dropped and counted, even when its position is free", () => {
    const report = sanitizePaperReport(
      { forYourQuestions: [entry("the model's paraphrase of the first question", "answered"), entry(Q[1])] },
      { questions: Q.slice(0, 2) },
    );

    expect(report.forYourQuestions?.map((item) => [item.question, item.verdict])).toEqual([[Q[1], "partly"]]);
    expect(report.provenance.droppedClaims).toBe(1);
  });

  it("an entry that matches neither text nor a free position is dropped and counted", () => {
    const report = sanitizePaperReport(
      {
        forYourQuestions: [
          entry("something nobody asked"), // position 0, later taken by text
          entry(Q[0]),
          entry(Q[0]), // the same question twice: the second has no place
          entry("beyond the questions"), // position 3, past the request's count
        ],
      },
      { questions: Q.slice(0, 2) },
    );

    expect(report.forYourQuestions?.map((item) => item.question)).toEqual([Q[0]]);
    expect(report.provenance.droppedClaims).toBe(3);
  });

  it("never carries a droppedClaims number the model wrote: sanitized 0, verified the verifier's own drops", () => {
    const raw = { ...RAW, provenance: { basis: "model-fulltext", droppedClaims: 7 } };
    const sanitized = sanitizePaperReport(raw);
    expect(sanitized.provenance).toEqual({ basis: "model-fulltext", droppedClaims: 0 });

    const verified = verifyReportEvidence(sanitized, { abstract: ABSTRACT, doc: DOC });
    // Re-aimed for R-BYOK-2 (W25): 1 invented skim sentence + RAW's ungrounded
    // "new here" line + its ungrounded result novelty = 3, still never the 7.
    expect(verified.dropped).toBe(3);
    expect(verified.report.provenance.droppedClaims).toBe(verified.dropped);
  });

  it("the count reaches the verified report beside the evidence drops", () => {
    const { report, dropped } = verify({
      forYourQuestions: [
        entry("something nobody asked"),
        { question: Q[0], verdict: "answered", answers: [{ text: "Gone.", evidence: "Nothing like this sentence is anywhere in the paper at all, really." }], readNext: [] },
      ],
    }, Q.slice(0, 1));

    // P2-08b (§1g.21 (2)): the entry carried an answer and verification dropped
    // it, so its verdict is now `unverified`, not `not_addressed` (the count
    // this test is about — 1 evidence drop + 1 unmatched entry — is unchanged).
    expect(report.forYourQuestions?.map((item) => item.verdict)).toEqual(["unverified"]);
    expect(dropped).toBe(1);
    expect(report.provenance.droppedClaims).toBe(2);
  });
});

// 2026-12-14 (safe question matching): an answer is shown under a question
// only on safe evidence. The model may reword or reorder the questions it
// copies back; when an entry cannot be tied to one question safely it is
// dropped and counted, and that question shows "The model did not answer this
// question." (`unansweredQuestions` is what the page uses to decide that).
// Every case here put an answer under the wrong question before this change.
describe("an answer is never shown under another question (safe matching)", () => {
  const entry = (question: string | undefined, verdict = "partly") => ({ ...(question === undefined ? {} : { question }), verdict, answers: [], readNext: [] });
  const placed = (report: PaperReport) => report.forYourQuestions?.map((item) => [item.question, item.verdict]) ?? [];
  // Small changes to Q[0..2] that keep most of their meaningful words.
  const REWORDED = [
    "Does cracking increase with the charge rate?", // one word changed: 0.75
    "1. How many cells did they cycle?", // numbered, reordered: the same words
    "Was the room temperature kept controlled?", // one word added: 0.86
  ];

  it("reordered and reworded: each entry lands on its own question, not on the question at its position", () => {
    const report = sanitizePaperReport(
      { forYourQuestions: [entry(REWORDED[2], "not_addressed"), entry(REWORDED[0], "answered"), entry(REWORDED[1], "partly")] },
      { questions: Q },
    );

    expect(placed(report)).toEqual([
      [Q[0], "answered"],
      [Q[1], "partly"],
      [Q[2], "not_addressed"],
    ]);
    expect(report.provenance.droppedClaims).toBe(0);
  });

  it("reordered with exact copies: each entry lands on its own question", () => {
    const report = sanitizePaperReport(
      { forYourQuestions: [entry(Q[1], "partly"), entry(Q[2], "not_addressed"), entry(Q[0], "answered")] },
      { questions: Q },
    );

    expect(placed(report)).toEqual([
      [Q[0], "answered"],
      [Q[1], "partly"],
      [Q[2], "not_addressed"],
    ]);
  });

  it("a rephrased question: a small change is kept on its question; a rewrite that shares few words is dropped and its question shows as not answered", () => {
    const report = sanitizePaperReport(
      {
        forYourQuestions: [
          entry(Q[1], "partly"),
          entry(REWORDED[0], "answered"), // at position 1, which is Q[1]'s
          entry("Did they hold the lab at a fixed warmth?", "answered"), // Q[2] rewritten: no meaningful word shared
        ],
      },
      { questions: Q },
    );

    expect(placed(report)).toEqual([
      [Q[0], "answered"],
      [Q[1], "partly"],
    ]);
    expect(report.provenance.droppedClaims).toBe(1);
    expect(unansweredQuestions(report, Q)).toEqual([Q[2]]);
  });

  it("a rephrased copy halfway between two asked questions is dropped: it is not clearly nearer either", () => {
    const near = ["How many cells were cycled at the fast rate?", "How many cells were cycled at the slow rate?"];
    const halfway = sanitizePaperReport({ forYourQuestions: [entry("How many cells were cycled at each rate?", "answered")] }, { questions: near });
    expect(placed(halfway)).toEqual([]);
    expect(halfway.provenance.droppedClaims).toBe(1);
    expect(unansweredQuestions(halfway, near)).toEqual(near);

    // A copy that keeps the one word telling them apart is clearly nearer one of them.
    const told = sanitizePaperReport({ forYourQuestions: [entry("How many cells were cycled at the slow charge rate?", "answered")] }, { questions: near });
    expect(placed(told)).toEqual([[near[1], "answered"]]);
  });

  it("a missing entry: the model skipped one question and reworded the next past recognition — both show as not answered, neither gets the other's answer", () => {
    const report = sanitizePaperReport(
      { forYourQuestions: [entry(Q[0], "answered"), entry("Did they hold the lab at a fixed warmth?", "partly")] },
      { questions: Q },
    );

    expect(placed(report)).toEqual([[Q[0], "answered"]]);
    expect(report.provenance.droppedClaims).toBe(1);
    expect(unansweredQuestions(report, Q)).toEqual([Q[1], Q[2]]);
  });

  it("a missing entry without copied text: fewer entries than questions, so position cannot say which is which — every entry is dropped", () => {
    const report = sanitizePaperReport({ forYourQuestions: [entry(undefined, "answered"), entry(undefined, "partly")] }, { questions: Q });

    expect(report).not.toHaveProperty("forYourQuestions");
    expect(report.provenance.droppedClaims).toBe(2);
    expect(unansweredQuestions(report, Q)).toEqual(Q);
  });

  it("an extra entry: a question the model added is dropped and counted, never shown under a free question", () => {
    const report = sanitizePaperReport(
      { forYourQuestions: [entry("What is a quillwort cathode made of?", "answered"), entry(Q[1], "partly")] },
      { questions: Q.slice(0, 2) },
    );

    expect(placed(report)).toEqual([[Q[1], "partly"]]);
    expect(report.provenance.droppedClaims).toBe(1);
    expect(unansweredQuestions(report, Q.slice(0, 2))).toEqual([Q[0]]);
  });

  it("no copied text and one entry per question: position is the one signal, and entry i is question i", () => {
    const report = sanitizePaperReport(
      { forYourQuestions: [entry(undefined, "answered"), entry("", "partly"), entry("   ", "not_addressed")] },
      { questions: Q },
    );

    expect(placed(report)).toEqual([
      [Q[0], "answered"],
      [Q[1], "partly"],
      [Q[2], "not_addressed"],
    ]);
    expect(report.provenance.droppedClaims).toBe(0);
  });

  it("one entry per question but some copied text: an entry without text is dropped, since position is no longer the only signal", () => {
    const report = sanitizePaperReport(
      { forYourQuestions: [entry(undefined, "answered"), entry(Q[1], "partly"), entry(undefined, "not_addressed")] },
      { questions: Q },
    );

    expect(placed(report)).toEqual([[Q[1], "partly"]]);
    expect(report.provenance.droppedClaims).toBe(2);
  });

  it("questions in Chinese: compared by pairs of characters, so a small change matches and a different question does not", () => {
    const zh = ["裂纹是否随充电速率增加？", "一共循环了多少个电池？"];
    const report = sanitizePaperReport(
      {
        forYourQuestions: [
          entry("总共循环了多少个电池？", "partly"), // zh[1], one character changed
          entry("裂纹是否随着充电速率增加？", "answered"), // zh[0], one character added
          entry("电池的寿命有多长？", "answered"), // a question nobody asked
        ],
      },
      { questions: zh },
    );

    expect(placed(report)).toEqual([
      [zh[0], "answered"],
      [zh[1], "partly"],
    ]);
    expect(report.provenance.droppedClaims).toBe(1);
  });

  it("the same question asked twice: each copy takes the next free one, and a third is dropped", () => {
    const twice = [Q[0], Q[0]];
    const report = sanitizePaperReport(
      { forYourQuestions: [entry(Q[0], "answered"), entry(Q[0], "partly"), entry(Q[0], "not_addressed")] },
      { questions: twice },
    );

    expect(placed(report)).toEqual([
      [Q[0], "answered"],
      [Q[0], "partly"],
    ]);
    expect(report.provenance.droppedClaims).toBe(1);
  });
});
