// Whether two uploaded PDFs are the same paper. No imports, so the server's upload route and the browser ask one rule.
//
// The bytes cannot say: a publisher stamps each download, a reference manager
// writes into the file, a highlight saved in a PDF reader changes it. So the
// paper's own facts do. All three must agree before Peer decides by itself —
// a supplement can carry its article's DOI, or its title, but not both and the
// same number of pages. Where only one says so, the reader is asked.

export interface DocumentFacts { title: string; doi?: string; pageCount?: number }

const doiOf = (doi: string | undefined) => doi?.toLowerCase().replace(/^https?:\/\/(?:dx\.)?doi\.org\//, "").trim() || null;
const titleOf = (title: string) => title.normalize("NFKD").toLowerCase().replace(/[^\p{L}\p{N}]+/gu, " ").trim();
/** Shorter titles ("Supporting Information", a file name) say too little about which paper it is. */
const TITLE_WORDS = 4;
/** What a supplement's first line or a journal's masthead says, on every one of them. */
const ANY_PAPER = /^(?:journal|proceedings|transactions) of |\b(?:supporting|supplementary|supplemental) (?:information|materials?|data|files?)\b/;

function agree(a: DocumentFacts, b: DocumentFacts): { doi: boolean; title: boolean; against: boolean } {
  const [da, db] = [doiOf(a.doi), doiOf(b.doi)];
  const title = titleOf(a.title);
  // A script written without spaces is one "word" however long it is.
  const says = (title.split(" ").length >= TITLE_WORDS || title.length >= 24) && !ANY_PAPER.test(title);
  return { doi: da !== null && da === db, title: says && title === titleOf(b.title), against: !!da && !!db && da !== db };
}

export function sameDocument(a: DocumentFacts, b: DocumentFacts): "same" | "maybe" | "no" {
  const { doi, title, against } = agree(a, b);
  if (against) return "no";
  if (doi && title && a.pageCount !== undefined && a.pageCount === b.pageCount) return "same";
  return doi || title ? "maybe" : "no";
}

/**
 * Whether notes written on `a`, whose PDF is gone from the server, belong on `b`. The page count went with the PDF, and an
 * early upload never read its DOI, so the title decides, unless the DOIs say otherwise. Looser than `sameDocument` on
 * purpose: left where they are, those notes stand on no page at all.
 */
export function sameArticle(a: DocumentFacts, b: DocumentFacts): boolean {
  const { title, against } = agree(a, b);
  return title && !against;
}
