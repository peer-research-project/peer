import { describe, expect, it } from "vitest";
import { normalizeForMatch } from "@/lib/papers/evidence";
import { cleanDisplayText, cleanPaperText } from "./clean";
import { UNREADABLE_GLYPH, countUnreadable } from "./unreadable";

// C3: the visible marker is a shared contract; the text cleaners must keep it intact.
describe("UNREADABLE_GLYPH (C3)", () => {
  it("is the agreed marker", () => {
    expect(UNREADABLE_GLYPH).toBe("⟦?⟧");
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
});
