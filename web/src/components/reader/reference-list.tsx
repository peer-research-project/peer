// The paper's reference list, set as the last part of the reading (ruling 32, round 7).
//
// It is the paper's own list and nothing of Peer's: small, calm text, one entry to an item, each as the print gave it
// (its number or bracket still in front). It is not a section of `reading.body`, so nothing that reads the body (the
// question routing, the keyword marks, the "not found" check, the word counts, the notes) reaches it, and the Contents
// row for it is added by `ReadingMapView` from the same `references` field, with no marks and no counts of words.

import type { ReadingReferences } from "@/lib/papers/reading";
import { REFERENCES } from "./copy";

/** The anchor of the list, and of each entry under it (`#paper-references-12`). */
export const REFERENCES_ANCHOR = "paper-references";

export function ReferenceList({ references }: { references: ReadingReferences }) {
  if (references.entries.length === 0) return null;
  return (
    <section id={REFERENCES_ANCHOR} data-references="" aria-label={REFERENCES.label(references.heading, references.entries.length)} className="mt-10 scroll-mt-20">
      <h3 className="font-reading font-medium text-heading text-title leading-[1.3] scroll-mt-20 mb-2">{references.heading}</h3>
      <ol className="font-reading text-body-sm leading-[1.5] text-text-muted measure-paper list-none space-y-2 p-0 wrap-anywhere">
        {references.entries.map((entry, index) => (
          <li key={index} id={`${REFERENCES_ANCHOR}-${index}`} data-reference="">
            {entry}
          </li>
        ))}
      </ol>
    </section>
  );
}
