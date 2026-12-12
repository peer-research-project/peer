import { describe, expect, it } from "vitest";
import { normalizeForMatch } from "@/lib/papers/evidence";
import { cleanDisplayText, cleanPaperText } from "./clean";
import { plainMath, splitMath } from "./math";
import { UNREADABLE_GLYPH, countUnreadable } from "./unreadable";

// C3: the visible marker is a shared contract; the text cleaners must keep it intact.
describe("UNREADABLE_GLYPH (C3)", () => {
  it("is the agreed marker", () => {
    expect(UNREADABLE_GLYPH).toBe("\uFFFD");
  });

  it("counts marks", () => {
    expect(countUnreadable(`a${UNREADABLE_GLYPH}b${UNREADABLE_GLYPH}`)).toBe(2);
    expect(countUnreadable("no marks ? here")).toBe(0);
  });

  it.each([
    `heated to 650 ${UNREADABLE_GLYPH}C for 3 h`,
    `Ni2${UNREADABLE_GLYPH} and ${UNREADABLE_GLYPH}${UNREADABLE_GLYPH}`,
    `(${UNREADABLE_GLYPH}98%) at ${UNREADABLE_GLYPH}.`,
  ])("survives the cleaners: %s", (text) => {
    expect(cleanPaperText(text)).toBe(text);
    expect(cleanDisplayText(text)).toBe(text);
    expect(normalizeForMatch(text)).toBe(text.toLowerCase());
    expect(countUnreadable(cleanPaperText(text))).toBe(countUnreadable(text));
  });

  it("is plain text to the math reader, never a formula (ruling 15)", () => {
    const text = `heated to 650 ${UNREADABLE_GLYPH}C and Ni2${UNREADABLE_GLYPH} was seen`;
    expect(splitMath(text)).toEqual([{ kind: "text", value: text }]);
    expect(plainMath(text)).toBe(text);
    // Next to a real inline formula the marker stays text and the formula stays math.
    const mixed = `a ${UNREADABLE_GLYPH} then \u27E6h_{t}\u27E7`;
    expect(splitMath(mixed).filter((run) => run.kind === "math").map((run) => run.value)).toEqual(["h_{t}"]);
  });

  it("is not eaten by the mojibake repair of the closing-quote sequence, except right after the characters that spell it", () => {
    expect(cleanPaperText(`a lone ${UNREADABLE_GLYPH} stays`)).toBe(`a lone ${UNREADABLE_GLYPH} stays`);
    expect(cleanPaperText(`value\u00E2${UNREADABLE_GLYPH}x`)).toBe(`value\u00E2${UNREADABLE_GLYPH}x`);
    // "â€" followed by the marker is exactly the mojibake of a closing quote, and is read as one (acceptable: the text is already mis-decoded).
    expect(cleanPaperText(`said \u00E2\u20AC${UNREADABLE_GLYPH}`)).toBe('said "');
  });
});
