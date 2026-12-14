// Glyph names: what a font program's glyph names say about a glyph pdf.js handed over as a space (ruling 23).
//
// Two small tables, both public lists:
//   - the 391 standard strings of the CFF font format (Adobe Technical Note 5176, Appendix A), which a CFF charset
//     refers to by number, so a glyph whose name is a standard one ("bar", "plusminus") can be read back by name;
//   - a subset of the Adobe Glyph List (the symbols a math or symbol font sets: Greek letters, operators, arrows),
//     plus the "uniXXXX" / "uXXXX" forms. A name that is not here is NOT guessed: the caller marks it as unreadable.

/** The CFF standard strings, SID 0 to 390. */
export const CFF_STANDARD_STRINGS: readonly string[] = `
    .notdef space exclam quotedbl numbersign dollar percent ampersand quoteright parenleft parenright asterisk
    plus comma hyphen period slash zero one two three four five six seven eight nine colon semicolon less equal
    greater question at A B C D E F G H I J K L M N O P Q R S T U V W X Y Z bracketleft backslash bracketright
    asciicircum underscore quoteleft a b c d e f g h i j k l m n o p q r s t u v w x y z braceleft bar braceright
    asciitilde exclamdown cent sterling fraction yen florin section currency quotesingle quotedblleft
    guillemotleft guilsinglleft guilsinglright fi fl endash dagger daggerdbl periodcentered paragraph bullet
    quotesinglbase quotedblbase quotedblright guillemotright ellipsis perthousand questiondown grave acute
    circumflex tilde macron breve dotaccent dieresis ring cedilla hungarumlaut ogonek caron emdash AE ordfeminine
    Lslash Oslash OE ordmasculine ae dotlessi lslash oslash oe germandbls onesuperior logicalnot mu trademark Eth
    onehalf plusminus Thorn onequarter divide brokenbar degree thorn threequarters twosuperior registered minus
    eth multiply threesuperior copyright Aacute Acircumflex Adieresis Agrave Aring Atilde Ccedilla Eacute
    Ecircumflex Edieresis Egrave Iacute Icircumflex Idieresis Igrave Ntilde Oacute Ocircumflex Odieresis Ograve
    Otilde Scaron Uacute Ucircumflex Udieresis Ugrave Yacute Ydieresis Zcaron aacute acircumflex adieresis agrave
    aring atilde ccedilla eacute ecircumflex edieresis egrave iacute icircumflex idieresis igrave ntilde oacute
    ocircumflex odieresis ograve otilde scaron uacute ucircumflex udieresis ugrave yacute ydieresis zcaron
    exclamsmall Hungarumlautsmall dollaroldstyle dollarsuperior ampersandsmall Acutesmall parenleftsuperior
    parenrightsuperior twodotenleader onedotenleader zerooldstyle oneoldstyle twooldstyle threeoldstyle
    fouroldstyle fiveoldstyle sixoldstyle sevenoldstyle eightoldstyle nineoldstyle commasuperior
    threequartersemdash periodsuperior questionsmall asuperior bsuperior centsuperior dsuperior esuperior
    isuperior lsuperior msuperior nsuperior osuperior rsuperior ssuperior tsuperior ff ffi ffl parenleftinferior
    parenrightinferior Circumflexsmall hyphensuperior Gravesmall Asmall Bsmall Csmall Dsmall Esmall Fsmall Gsmall
    Hsmall Ismall Jsmall Ksmall Lsmall Msmall Nsmall Osmall Psmall Qsmall Rsmall Ssmall Tsmall Usmall Vsmall
    Wsmall Xsmall Ysmall Zsmall colonmonetary onefitted rupiah Tildesmall exclamdownsmall centoldstyle Lslashsmall
    Scaronsmall Zcaronsmall Dieresissmall Brevesmall Caronsmall Dotaccentsmall Macronsmall figuredash
    hypheninferior Ogoneksmall Ringsmall Cedillasmall questiondownsmall oneeighth threeeighths fiveeighths
    seveneighths onethird twothirds zerosuperior foursuperior fivesuperior sixsuperior sevensuperior eightsuperior
    ninesuperior zeroinferior oneinferior twoinferior threeinferior fourinferior fiveinferior sixinferior
    seveninferior eightinferior nineinferior centinferior dollarinferior periodinferior commainferior Agravesmall
    Aacutesmall Acircumflexsmall Atildesmall Adieresissmall Aringsmall AEsmall Ccedillasmall Egravesmall
    Eacutesmall Ecircumflexsmall Edieresissmall Igravesmall Iacutesmall Icircumflexsmall Idieresissmall Ethsmall
    Ntildesmall Ogravesmall Oacutesmall Ocircumflexsmall Otildesmall Odieresissmall OEsmall Oslashsmall
    Ugravesmall Uacutesmall Ucircumflexsmall Udieresissmall Yacutesmall Thornsmall Ydieresissmall 001.000 001.001
    001.002 001.003 Black Bold Book Light Medium Regular Roman Semibold
`
  .trim()
  .split(/\s+/);

/** Adobe Glyph List names -> text, for the symbols a font that hands pdf.js a space may carry. Ambiguous names (mu, tilde, Delta, Omega) are left out on purpose. */
const AGL: Readonly<Record<string, string>> = {
  exclam: "!", quotedbl: '"', numbersign: "#", dollar: "$", percent: "%", ampersand: "&", quotesingle: "'",
  parenleft: "(", parenright: ")", asterisk: "*", plus: "+", comma: ",", hyphen: "-", period: ".", slash: "/",
  colon: ":", semicolon: ";", less: "<", equal: "=", greater: ">", question: "?", at: "@", bracketleft: "[",
  backslash: "\\", bracketright: "]", asciicircum: "^", underscore: "_", grave: "`", braceleft: "{", bar: "|",
  braceright: "}", asciitilde: "~",
  minus: "\u2212", multiply: "\u00d7", divide: "\u00f7", plusminus: "\u00b1", periodcentered: "\u00b7",
  degree: "\u00b0", infinity: "\u221e", partialdiff: "\u2202", summation: "\u2211", product: "\u220f",
  radical: "\u221a", integral: "\u222b", approxequal: "\u2248", notequal: "\u2260", lessequal: "\u2264",
  greaterequal: "\u2265", equivalence: "\u2261", proportional: "\u221d", element: "\u2208", emptyset: "\u2205",
  gradient: "\u2207", asteriskmath: "\u2217", similar: "\u223c", universal: "\u2200", existential: "\u2203",
  therefore: "\u2234", angle: "\u2220", perpendicular: "\u22a5", union: "\u222a", intersection: "\u2229",
  propersubset: "\u2282", arrowleft: "\u2190", arrowup: "\u2191", arrowright: "\u2192", arrowdown: "\u2193",
  arrowboth: "\u2194", dagger: "\u2020", bullet: "\u2022", endash: "\u2013", emdash: "\u2014",
  quoteleft: "\u2018", quoteright: "\u2019", quotedblleft: "\u201c", quotedblright: "\u201d", ellipsis: "\u2026",
  alpha: "\u03b1", beta: "\u03b2", gamma: "\u03b3", delta: "\u03b4", epsilon: "\u03b5", zeta: "\u03b6",
  eta: "\u03b7", theta: "\u03b8", iota: "\u03b9", kappa: "\u03ba", lambda: "\u03bb", nu: "\u03bd", xi: "\u03be",
  omicron: "\u03bf", pi: "\u03c0", rho: "\u03c1", sigma: "\u03c3", tau: "\u03c4", upsilon: "\u03c5", phi: "\u03c6",
  chi: "\u03c7", psi: "\u03c8", omega: "\u03c9",
  Gamma: "\u0393", Theta: "\u0398", Lambda: "\u039b", Xi: "\u039e", Pi: "\u03a0", Sigma: "\u03a3",
  Upsilon: "\u03a5", Phi: "\u03a6", Psi: "\u03a8",
};

/** A name that is a space of some width: the glyph has no ink and is rightly a space. */
const SPACE_NAME = /space|^\.null$|^nonmarkingreturn$|^\.notdef$|^(uni|u)(0*(0020|00A0|1680|180E|2000|2001|2002|2003|2004|2005|2006|2007|2008|2009|200A|200B|202F|205F|3000))$/i;

/** Whether a glyph name names a space. */
export function isSpaceGlyphName(name: string): boolean {
  return SPACE_NAME.test(name.startsWith(".") ? name : (name.split(".")[0] ?? name));
}

/**
 * The text a standard glyph name stands for ("bar" -> "|", "infinity" -> "∞", "uni2223" -> "∣"), or null when the name
 * is not one this module knows. A suffix after a dot ("bar.alt") is a variant of the same glyph.
 */
export function textOfGlyphName(name: string): string | null {
  const base = name.split(".")[0] ?? "";
  if (base === "") return null;
  const known = Object.hasOwn(AGL, base) ? AGL[base] : undefined;
  if (known !== undefined) return known;
  const uni = /^uni((?:[0-9A-F]{4})+)$/.exec(base);
  if (uni && (uni[1] as string).length === 4) return String.fromCodePoint(Number.parseInt(uni[1] as string, 16));
  const u = /^u([0-9A-F]{4,6})$/.exec(base);
  if (u) {
    const cp = Number.parseInt(u[1] as string, 16);
    if (cp <= 0x10ffff && !(cp >= 0xd800 && cp <= 0xdfff)) return String.fromCodePoint(cp);
  }
  return null;
}
