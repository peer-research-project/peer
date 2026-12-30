// The figures a paper's own words name: "as Figure 3 shows", "(Figs. 2a and 4)", "Extended Data Fig. 1".
//
// The owner, 2026-12-29: every figure the text names can be pressed and opens enlarged, "不包括不在pdf里面的supply info的". So a mention is a link only when the paper
// on the page HAS that figure, with a picture: the numbering decides ("Fig. S3" is not "Fig. 3"), and a figure of another paper or of a supplement ("Fig. 3 in ref. 12",
// "Fig. 2 of the Supplementary Information") is none of this paper's whatever its number. In doubt it stays text: a link to the wrong picture is worse than none.
//
// Pure, over the whole text of one paragraph: a highlight may cut "Figure 12" after its 1, and half of it names another figure.

export interface FigureLink<T> {
  start: number;
  end: number;
  figure: T;
}

/** "3", "3.2", "S3", "A.1": a letter before the number is a numbering of its own. */
const NUMBER = String.raw`(?:[A-Z]\.?)?\d{1,3}(?:\.\d{1,3})*(?!\d)`;
/** The panels after it: "3a", "3a1", "3a,b", "3A–C", "3(a)", "3 (a, b)". */
const PANEL = String.raw`[A-Za-z]\d{0,2}(?![\p{L}\d])`;
const PANELS = String.raw`(?:(?:${PANEL}(?:[,–-]${PANEL})*)|\s?\([A-Za-z](?:\s?[,–-]\s?[A-Za-z])*\))?`;
const FIGURE = String.raw`(?<![\p{L}\d])[Ff][Ii][Gg](?:[Uu][Rr][Ee])?([Ss])?\s*\.?\s*`;

const FIRST = new RegExp(`${FIGURE}(${NUMBER})(${PANELS})(?![\\p{L}\\d])`, "gu");
/** The next of a list, "Figs. 2, 3 and 5" and "Figs. 2–4". */
const NEXT = new RegExp(`^(\\s*(?:,\\s*(?:(?:and|or)\\s+|&\\s*)?|(?:and|or|to|through)\\s+|[&–—-]\\s*))(${NUMBER})(${PANELS})(?![\\p{L}\\d])`, "u");
/** More panels of the figure before it: ", b" and " and c" in "Figs. 2a, b and 3". */
const MORE_PANELS = /^\s*(?:,|&|–|-|and|or)\s*[A-Za-z](?![\p{L}\d])/u;

const EXTENDED_BEFORE = /extended\s+data\s+$/iu;
/** The words that make it a figure of a supplement. "SI" is read as it is written: a paper on silicon says "on Si, Fig. 3". */
const SUPPLEMENT_BEFORE = /\b(?:supp(?:l?\.|l|lement|lementary|lemental|orting)?(?:\s+(?:information|materials?|data|text|notes?))?|additional\s+files?\s*\d*|appendix(?:\s+[a-z])?)[\s,:]+$|\b(?:online|web)\s+$/iu;
const SI_BEFORE = /\b[Ee]?SI(?:\s+[Aa]ppendix)?[\s,:]+$/u;
const SUPPLEMENT_AFTER = /^\s*,?\s*\(?(?:of|in|from)\s+(?:the\s+)?(?:online\s+)?(?:[Ss]uppl?(?:\.|ement|orting\s+[Ii]nfo)|E?SI(?![\p{L}\d]))/u;

const YEAR = String.raw`(?:18|19|20)\d\d`;
const NAMES = String.raw`\p{Lu}[\p{L}'’.-]+(?:\s+(?:and|&)\s+\p{Lu}[\p{L}'’.-]+)?`;
/** "Fig. 3 in ref. 12", "of [12]", "from Smith et al.", "in Smith and Wu (2020)". */
const OTHER_AFTER = new RegExp(`^\\s*,?\\s*\\(?(?:of|in|from|by)\\s+(?:the\\s+)?(?:their|his|her|\\[\\s*\\d|\\(?[Rr]ef(?:s?\\.|s?\\b|erences?\\b)|[(\\[]?${NAMES}\\s+et\\s+al|[(\\[]?${NAMES}['’]?s?,?\\s*[(\\[]?\\s*${YEAR})`, "u");
/** "their Fig. 3", "ref. 12, Fig. 3", "[12, Fig. 3]". */
const OTHER_BEFORE = /(?:\b(?:their|his|her)\s+|\b[Rr]efs?\.?\s*\[?\d+\]?\s*,?\s*|\[\s*\d+(?:\s*[,–-]\s*\d+)*\s*,\s*(?:see\s+)?)$/u;
/** "(Smith et al., 2020, Fig. 3)": a year and no more before it, in one bracket. "(Smith et al., 2020; Fig. 3)" is two things. */
const YEAR_BEFORE = new RegExp(`[(\\[][^()\\[\\]]*\\b${YEAR}[a-z]?\\s*[,:]\\s*(?:see\\s+)?$`, "u");

/** The numbering and the number as one word: "3", "S3", "A1", "ED3". */
const keyOf = (prefix: string, number: string) => `${prefix}${number.replace(/^([A-Z])\./, "$1")}`;

const LABEL = new RegExp(`^(extended\\s+data\\s+|supp(?:lementary|lemental|l)?\\.?\\s+(?:information\\s+)?)?fig(?:ure)?\\.?\\s*((?:[A-Z]\\.?)?\\d{1,3}(?:\\.\\d{1,3})*)([a-z]?)$`, "iu");

/** What the text would call this figure, or null where its label is no number: such a figure is never a link's. */
export function figureKey(label: string): string | null {
  const match = LABEL.exec(label.trim());
  if (!match) return null;
  const prefix = !match[1] ? "" : /^ext/i.test(match[1]) ? "ED" : /^[A-Z]/i.test(match[2]) ? "" : "S";
  return keyOf(prefix, match[2].toUpperCase()) + match[3].toLowerCase();
}

/** The figures by what the text calls them; of two with one number the first. */
export function figuresByKey<T>(figures: Iterable<T>, labelOf: (figure: T) => string): Map<string, T> {
  const byKey = new Map<string, T>();
  for (const figure of figures) {
    const key = figureKey(labelOf(figure));
    if (key !== null && !byKey.has(key)) byKey.set(key, figure);
  }
  return byKey;
}

/** Where `text` names one of the figures of `byKey`, in order. "Figs. 2 and 3" is two links: "Figs. 2" and "3". */
export function figureLinks<T>(text: string, byKey: ReadonlyMap<string, T>): FigureLink<T>[] {
  if (byKey.size === 0 || !/fig/i.test(text)) return [];
  const links: FigureLink<T>[] = [];
  const add = (start: number, end: number, prefix: string, number: string, panels: string) => {
    const key = keyOf(/^[A-Z]/.test(number) ? "" : prefix, number);
    // A paper drawn from HTML can hold "Figure 3a" as a figure of its own.
    const panel = /^[A-Za-z]/.exec(panels)?.[0].toLowerCase() ?? "";
    const figure = byKey.get(key + panel) ?? byKey.get(key);
    if (figure !== undefined) links.push({ start, end, figure });
  };
  for (const first of text.matchAll(FIRST)) {
    const [whole, plural, number, panels] = first;
    const before = text.slice(Math.max(0, first.index - 160), first.index);
    const extended = EXTENDED_BEFORE.exec(before);
    const supplement = !extended && (SI_BEFORE.test(before) || SUPPLEMENT_BEFORE.test(before));
    const letter = /^[A-Z]\.?/.exec(number)?.[0] ?? "";
    const prefix = extended ? "ED" : letter ? letter[0] : supplement ? "S" : "";
    const items = [{ start: first.index - (extended ? extended[0].length : 0), end: first.index + whole.length, number, panels }];

    // The rest of the list. After one "Fig." only a number with a panel, as the first has: "Fig. 2a, 3b", never "Fig. 2 and 3 samples".
    for (let at = items[0].end, last = panels, open = true; open; ) {
      const rest = text.slice(at);
      const next = NEXT.exec(rest);
      const sameCase = next && /^[a-z]/.test(next[3]) === /^[a-z]/.test(last) && /^[A-Z]/.test(next[3]) === /^[A-Z]/.test(last);
      if (next && (plural || (/^[A-Za-z]/.test(next[3]) && sameCase))) {
        items.push({ start: at + next[1].length, end: at + next[0].length, number: next[2], panels: next[3] });
        at += next[0].length;
        last = next[3];
        // "Figs. 2 and 3, 10 samples": the list ended with its "and".
        open = !/and|or|&/.test(next[1]);
        continue;
      }
      const more = /^[A-Za-z]/.test(last) ? MORE_PANELS.exec(rest) : null;
      if (!more) break;
      at += more[0].length;
    }

    const after = text.slice(items[items.length - 1].end, items[items.length - 1].end + 160);
    if (OTHER_BEFORE.test(before) || YEAR_BEFORE.test(before) || OTHER_AFTER.test(after) || SUPPLEMENT_AFTER.test(after)) continue;
    for (const item of items) add(item.start, item.end, prefix, item.number, item.panels);
  }
  return links;
}
