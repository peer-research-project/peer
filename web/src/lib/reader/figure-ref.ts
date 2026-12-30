// A figure of the paper as the enlarged view takes it (`openFigure`). The small figure in the text and every place that names it open the same one.

import type { ReadingFigure } from "@/lib/papers/reading";
import type { FigureRect, FigureRef } from "./figure-viewer";

/** The key a figure has in the body. */
export const figureRefKey = (figure: Pick<ReadingFigure, "label" | "ordinal">) => `${figure.label}:${figure.ordinal}`;

/** `picture`: the figure's own picture in the paper, where it is drawn. Null for a figure the reading has no picture of. */
export function figureRefOf(figure: ReadingFigure, picture: Pick<HTMLImageElement, "naturalWidth" | "naturalHeight"> | null, origin: FigureRect | null = null): FigureRef | null {
  if (!figure.imageUrl) return null;
  const { width, height } = figure;
  return {
    key: figureRefKey(figure),
    src: figure.imageUrl,
    label: figure.label,
    caption: figure.caption,
    // The picture's own size once it has loaded; before that, the extractor's record of it (P10-26); else not known.
    natural:
      picture && picture.naturalWidth > 0 && picture.naturalHeight > 0
        ? { width: picture.naturalWidth, height: picture.naturalHeight }
        : width && height && width > 0 && height > 0
          ? { width, height }
          : null,
    origin,
  };
}
