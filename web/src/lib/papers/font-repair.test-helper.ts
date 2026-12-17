// A synthetic PDF whose fonts have no Unicode map, for the font-repair tests (M2). Not a test file itself.
//
// The fonts are real Type1C (CFF) font programs written here, byte by byte: empty glyphs, an encoding that maps each
// code to its glyph, and glyph names that are only the code ("C174"), the way the typesetter's fonts name them.
// There is no /ToUnicode and no /Encoding in the font dictionary, so pdf.js can only print the code.

import { CFF_STANDARD_STRINGS } from "./glyph-names";

/** One glyph of a synthetic font: the code it is drawn for, its width (1/1000 em). */
export interface TestGlyph {
  code: number;
  width: number;
  /** The glyph has an outline (a small square) instead of being empty: a mark, not a space. */
  ink?: boolean;
  /** The glyph's name in the font program; a standard CFF name ("bar") is written as its standard string. Default: prefix + code. */
  name?: string;
}

/** An outline of twelve bytes: move, then a small square, then end. Enough to count as ink. */
const INK_CHARSTRING = [139 + 10, 139 + 10, 21, 139 + 50, 6, 139 + 50, 7, 139 - 50, 6, 139 - 50, 7, 14];

function index(items: number[][]): number[] {
  if (items.length === 0) return [0, 0];
  const out: number[] = [(items.length >> 8) & 255, items.length & 255, 2];
  let at = 1;
  const offsets = [at];
  for (const item of items) {
    at += item.length;
    offsets.push(at);
  }
  for (const o of offsets) out.push((o >> 8) & 255, o & 255);
  for (const item of items) out.push(...item);
  return out;
}

const int32 = (n: number) => [29, (n >>> 24) & 255, (n >>> 16) & 255, (n >>> 8) & 255, n & 255];

/** A name-keyed CFF font with one empty glyph per code, each named `<prefix><code>` and encoded at its code. */
export function buildCff(fontName: string, glyphs: TestGlyph[], prefix = "C"): Uint8Array {
  const bytes = (s: string) => [...s].map((c) => c.charCodeAt(0));
  const header = [1, 0, 4, 1];
  const nameIndex = index([bytes(fontName)]);
  const names = glyphs.map((g) => g.name ?? `${prefix}${g.code}`);
  // A standard name is written as its standard string id; any other name is a string of the font.
  const custom = names.filter((n) => !CFF_STANDARD_STRINGS.includes(n));
  const strings = index(custom.map(bytes));
  const gsubrs = index([]);
  const sidOf = (n: string) => {
    const std = CFF_STANDARD_STRINGS.indexOf(n);
    return std >= 0 ? std : 391 + custom.indexOf(n);
  };
  const charset = [0, ...names.flatMap((n) => [(sidOf(n) >> 8) & 255, sidOf(n) & 255])];
  const encoding = [0, glyphs.length, ...glyphs.map((g) => g.code)];
  const charStrings = index([[14], ...glyphs.map((g) => (g.ink ? INK_CHARSTRING : [14]))]);
  const topLength = 5 + 1 + 5 + 1 + 5 + 1 + 5 + 5 + 1;
  const topIndexLength = index([new Array(topLength).fill(0)]).length;
  const base = header.length + nameIndex.length + topIndexLength + strings.length + gsubrs.length;
  const charsetAt = base;
  const encodingAt = charsetAt + charset.length;
  const charStringsAt = encodingAt + encoding.length;
  const privateAt = charStringsAt + charStrings.length;
  const top = [...int32(charsetAt), 15, ...int32(encodingAt), 16, ...int32(charStringsAt), 17, ...int32(0), ...int32(privateAt), 18];
  return Uint8Array.from([...header, ...nameIndex, ...index([top]), ...strings, ...gsubrs, ...charset, ...encoding, ...charStrings]);
}

/** A page's text: runs of one font, each a list of codes (a latin1 string; code 0-255). */
export interface FontRun {
  font: "A" | "B" | "H";
  /** The bytes shown. */
  text: string;
  x: number;
  top: number;
  size?: number;
}

export interface UnmappedFontSpec {
  /** The font's name in the PDF, with or without a subset prefix. */
  name: string;
  glyphs: TestGlyph[];
  /** Glyph name prefix; "C" gives "C174", "p" gives "p174". Names like "uni00AE" would make the font an ordinary one. */
  namePrefix?: string;
}

/**
 * A one-page PDF: fonts `A` and `B` are unmapped synthetic Type1C fonts (no ToUnicode, built-in encoding), `H` is
 * Helvetica with WinAnsiEncoding (an ordinary font).
 */
export function unmappedFontPdf(fontA: UnmappedFontSpec, fontB: UnmappedFontSpec | null, runs: FontRun[]): Buffer {
  const objects: Array<string | { dict: string; stream: Uint8Array }> = [];
  const add = (body: string | { dict: string; stream: Uint8Array }) => objects.push(body);
  const fontIds: Record<string, number> = {};
  const pagesId = add("");
  const helvetica = add("<< /Type /Font /Subtype /Type1 /BaseFont /Helvetica /Encoding /WinAnsiEncoding >>");
  fontIds["H"] = helvetica;
  for (const [key, spec] of [["A", fontA], ["B", fontB]] as const) {
    if (!spec) continue;
    const cff = buildCff(spec.name, spec.glyphs, spec.namePrefix ?? "C");
    const file = add({ dict: `<< /Subtype /Type1C /Length ${cff.length} >>`, stream: cff });
    const first = Math.min(...spec.glyphs.map((g) => g.code));
    const last = Math.max(...spec.glyphs.map((g) => g.code));
    const widths = Array.from({ length: last - first + 1 }, (_, i) => spec.glyphs.find((g) => g.code === first + i)?.width ?? 0);
    const descriptor = add(
      `<< /Type /FontDescriptor /FontName /ABCDEF+${spec.name} /Flags 4 /FontBBox [0 -200 1000 800] /ItalicAngle 0 /Ascent 800 /Descent -200 /CapHeight 700 /StemV 80 /FontFile3 ${file} 0 R >>`,
    );
    fontIds[key] = add(
      `<< /Type /Font /Subtype /Type1 /BaseFont /ABCDEF+${spec.name} /FirstChar ${first} /LastChar ${last} /Widths [${widths.join(" ")}] /FontDescriptor ${descriptor} 0 R >>`,
    );
  }
  const escape = (s: string) => s.replace(/\\/g, "\\\\").replace(/\(/g, "\\(").replace(/\)/g, "\\)");
  const content = runs
    .map((r) => `BT /F${r.font} ${r.size ?? 11} Tf ${r.x} ${842 - r.top} Td (${escape(r.text)}) Tj ET`)
    .join("\n");
  const contentId = add({ dict: `<< /Length ${Buffer.byteLength(content, "latin1")} >>`, stream: Buffer.from(content, "latin1") });
  const fontRes = Object.entries(fontIds)
    .map(([k, id]) => `/F${k} ${id} 0 R`)
    .join(" ");
  const pageId = add(`<< /Type /Page /Parent ${pagesId} 0 R /MediaBox [0 0 595 842] /Resources << /Font << ${fontRes} >> >> /Contents ${contentId} 0 R >>`);
  objects[pagesId - 1] = `<< /Type /Pages /Kids [${pageId} 0 R] /Count 1 >>`;
  const catalog = add(`<< /Type /Catalog /Pages ${pagesId} 0 R >>`);
  const chunks: Buffer[] = [Buffer.from("%PDF-1.4\n", "latin1")];
  const offsets: number[] = [];
  let length = chunks[0]!.length;
  objects.forEach((body, i) => {
    offsets.push(length);
    const chunk =
      typeof body === "string"
        ? Buffer.from(`${i + 1} 0 obj\n${body}\nendobj\n`, "latin1")
        : Buffer.concat([Buffer.from(`${i + 1} 0 obj\n${body.dict}\nstream\n`, "latin1"), Buffer.from(body.stream), Buffer.from("\nendstream\nendobj\n", "latin1")]);
    chunks.push(chunk);
    length += chunk.length;
  });
  let tail = `xref\n0 ${objects.length + 1}\n0000000000 65535 f \n`;
  tail += offsets.map((o) => `${String(o).padStart(10, "0")} 00000 n \n`).join("");
  tail += `trailer\n<< /Size ${objects.length + 1} /Root ${catalog} 0 R >>\nstartxref\n${length}\n%%EOF\n`;
  chunks.push(Buffer.from(tail, "latin1"));
  return Buffer.concat(chunks);
}
