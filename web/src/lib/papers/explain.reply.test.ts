import { describe, expect, it } from "vitest";
import { buildExplainReplyPrompt, parseReplyJson, sanitizeExplainReply, verifyExplainReply } from "./explain";
import type { ExtractedDocument } from "./html-text";

// The owner, 2026-12-29: a follow-up with two numbered questions came back as "Peer could not explain this just now." A good reply was thrown
// away for its shape (an array, a raw line break, a lone backslash, a JSON cut off by the token cap), and a numbered answer lost its second
// part, since "1." and "2." each counted as a sentence. Every text here is invented.

const DEF = "We define the rafting ratio as the fraction of the gauge length covered by plates.";
const doc = { source: "pdf", sections: [{ id: "s2", heading: "2 Methods", text: DEF, page: 2 }] } as unknown as ExtractedDocument;
const read = (raw: string, message?: string) => sanitizeExplainReply(parseReplyJson(raw), { message });

describe("parseReplyJson — a good reply is not thrown away for its shape", () => {
  it("reads what parses as it is: a plain object, a fenced one, escaped line breaks and quotes", () => {
    const reply = { reply: 'It is a "share".\nNo unit.', evidence: DEF };
    for (const raw of [JSON.stringify(reply), JSON.stringify(reply, null, 2), "```json\n" + JSON.stringify(reply) + "\n```"]) expect(parseReplyJson(raw)).toEqual(reply);
  });

  it("joins a reply sent as an array or an object of strings, in order; anything else in it is no reply", () => {
    expect(read('{"reply": ["1. It is a share.", "2. It has no unit."]}')?.reply).toBe("1. It is a share. 2. It has no unit.");
    expect(read('{"reply": {"first": "It is a share.", "second": "It has no unit."}}')?.reply).toBe("It is a share. It has no unit.");
    for (const bad of ['{"reply": []}', '{"reply": {}}', '{"reply": [1, 2]}', '{"reply": ["It is a share.", {"text": "x"}]}', '{"reply": 4}', "no json here", ""]) expect(read(bad), bad).toBeNull();
  });

  it("tolerates raw line breaks and tabs inside the string", () => {
    expect(read(`{\n  "reply": "1. It is a share.\n\n2.\tIt has no unit.",\n  "evidence": "${DEF}"\n}`)).toEqual({ reply: "1. It is a share. 2. It has no unit.", evidence: DEF });
  });

  it("tolerates a lone backslash, and does not read a TeX command as a tab or a line break", () => {
    expect(parseReplyJson(String.raw`{"reply": "The unit is \Omega or \ mm."}`)).toEqual({ reply: String.raw`The unit is \Omega or \ mm.` });
    expect(parseReplyJson(String.raw`{"reply": "It is 5 \times 10, \beta and \nu; a break\nNext, a \"word\", \\times and \u00b5m."}`)).toEqual({
      reply: `${String.raw`It is 5 \times 10, \beta and \nu; a break`}\n${String.raw`Next, a "word", \times and µm.`}`,
    });
  });

  it("keeps a complete reply when the JSON is cut off after it, with the quote only when that is complete", () => {
    const whole = '{"reply": "It is a share. It has no unit"';
    for (const rest of ["", ",", ', "evid', ', "evidence": "We define the raft', ', "evidence": oops}']) expect(read(whole + rest), rest).toEqual({ reply: "It is a share. It has no unit" });
    expect(read(`${whole}, "evidence": "${DEF}", "items": [{"term": "rafting ratio", "here": "a sh`)).toEqual({ reply: "It is a share. It has no unit", evidence: DEF });
    expect(read('```json\n{"reply": ["It is a share.", "It has no unit."], "evidence": "We')?.reply).toBe("It is a share. It has no unit.");
  });

  it("keeps only the whole sentences when the JSON is cut off inside the reply, and nothing when there is none", () => {
    expect(read('{"reply": "1. It is a share. 2. It has no unit, since it is a len')?.reply).toBe("1. It is a share.");
    expect(read('{"reply": "It is a share. It has no unit.')?.reply).toBe("It is a share. It has no unit.");
    expect(read('{"reply": ["It is a share.", "It has no un')?.reply).toBe("It is a share.");
    expect(read('{"reply": ["It is a share.",')?.reply).toBe("It is a share.");
    expect(read('{"reply": "这是一个比值。它没有单位，因为')?.reply).toBe("这是一个比值。");
    for (const none of ['{"reply": "It is a sha', '{"reply": "', '{"reply":', '{"re']) expect(read(none), none).toBeNull();
  });

  it("does not take a number, an abbreviation or a list's number at the cut for the end of a sentence", () => {
    // "0." may be the start of "0.5", "Fig." of "Fig. 3", and "2." has nothing after it.
    for (const cut of ["The ratio rose to 0.", "It is shown in Fig.", "2.", "Then 0.5 \\"]) expect(read(`{"reply": "It is a share. ${cut}`)?.reply, cut).toBe("It is a share.");
  });

  it("does not guess at a reply whose own quotes are not escaped: a piece of it is not the reply", () => {
    expect(read('{"reply": "The word "ratio" means a share."}')).toBeNull();
    expect(read('{"reply": "The word "ratio", as used, means a share.", "evidence": "x"}')).toBeNull();
    expect(read('{"reply": "The gauge is 5", or 127 mm, long.", "evidence": "x"}')).toBeNull();
  });

  it("never shows a quote the paper does not hold, however the reply was read", () => {
    const cut = (evidence: string) => verifyExplainReply(read(`{"reply": "It is a share.", "evidence": "${evidence}", "items": [{"te`)!, doc, "s2");

    expect(cut(DEF)).toMatchObject({ text: "It is a share.", evidence: DEF, sectionId: "s2" });
    expect(cut("We define the rafting ratio as the age of the plates.")).toEqual({ role: "peer", text: "It is a share.", peer: true });
  });
});

describe("a numbered answer keeps all its parts", () => {
  const TWO = "1. Rafting ratio: the share of the gauge length covered by plates. 2. Creep rate: how fast the sample stretches under load.";
  const say = (count: number) => Array.from({ length: count }, (_, i) => `Point ${i + 1} is plain.`).join(" ");
  const kept = (reply: string, message?: string, over: object = {}) => sanitizeExplainReply({ reply, ...over }, { message })?.reply;

  it("does not count a list's number as a sentence", () => {
    expect(kept(TWO)).toBe(TWO);
    expect(kept(TWO.replace("1.", "1)").replace("2.", "2)"))).toBe(TWO.replace("1.", "1)").replace("2.", "2)"));
    // The cut is still after a sentence, and never leaves the next number behind.
    expect(kept("1. One is plain. 2. Two is plain. 3. Three is plain. 4. Four must go.")).toBe("1. One is plain. 2. Two is plain. 3. Three is plain.");
    expect(kept("3.")).toBe("3.");
  });

  it("allows twice the sentences and characters to a message with several questions, and no more than twice", () => {
    for (const several of ["1. What is it? 2. What is its unit?", "1. what is it 2. its unit", "1) what is it 2) its unit", "What is it? And its unit?", "这是什么？单位是什么？", "1、这是什么 2、单位", "What? How? Why? When? Where?"]) {
      expect(kept(say(9), several), several).toBe(say(6));
    }
    for (const one of [undefined, "What is it?", "What is it??", "Why did it rise from 0.2 to 0.7", "What does step 2. mean", "1. what is it"]) expect(kept(say(9), one), one).toBe(say(3));

    const long = Array.from({ length: 6 }, (_, i) => `${`Point ${i + 1} `.padEnd(299, "x")}.`).join(" ");
    expect(kept(long, "What? Why?")!.length).toBeGreaterThan(560);
    expect(kept(long, "What? Why?")!.length).toBeLessThanOrEqual(1120);
    // The long form is above that already.
    expect(sanitizeExplainReply({ reply: say(12) }, { detail: true, message: "What? Why?" })?.reply).toBe(say(8));
    // Above a table: two sentences, or four.
    const items = [{ term: "ratio", here: "a share", read: "a number" }];
    expect(kept(say(9), "What?", { items })).toBe(say(2));
    expect(kept(say(9), "What? Why?", { items })).toBe(say(4));
  });

  it("the prompt says the cap the code applies, for a passage of the paper and for Peer's own words", () => {
    const base = { paper: { title: "T", abstract: "A." }, map: [], passage: "the rafting ratio" };
    const paper = { ...base, located: { paragraph: DEF, before: null, after: null } };
    const text = (from: typeof paper | (typeof base & { peerWords: "summary" }), message: string, detail = false) => {
      const { outputSchema, rules } = JSON.parse(buildExplainReplyPrompt({ ...from, thread: [{ role: "reader", text: message }], detail }).userPrompt) as { outputSchema: { reply: string }; rules: string[] };
      return `${outputSchema.reply} ${rules.join(" ")}`;
    };

    for (const from of [paper, { ...base, peerWords: "summary" as const }]) {
      const several = text(from, "1. What is it?\n2. What is its unit?");
      expect(several).toContain("at most six sentences and 1,120 characters");
      expect(several).toContain("in at most six sentences (1,120 characters)");
      expect(several).toContain("It asks more than one question: answer every one, in the order asked.");
      expect(several).not.toMatch(/three sentences|560/);
      expect(text(from, "What is it?")).toContain("at most three sentences and 560 characters");
      expect(text(from, "What is it?")).not.toContain("more than one question");
      expect(text(from, "What is it? Why?", true)).toContain("at most eight sentences and 1,400 characters");
    }
    expect(text(paper, "What is it? Why?")).toContain("With `items`, `reply` is at most four sentences");
    expect(text(paper, "What is it?")).toContain("With `items`, `reply` is at most two sentences");
  });
});
