// The owner, 2026-12-29: "once a picture is enlarged to the right panel of the screen, its original small version … should disappear and leave more room for other texts".
// The figure's store (`figure-viewer.ts`) says which figure is open; whether a card shows it is the windows' to say: below the margin's width it is an overlay over the
// page, and the paper under it stays whole.

import { useSyncExternalStore } from "react";
import { openFigureKey, subscribeOpenFigure } from "./figure-viewer";
import { useWindows } from "./windows";

const inMargin = (key: string) => openFigureKey() === key && useWindows.getState().windows.some((one) => one.kind === "figure");

const subscribe = (listener: () => void) => {
  const stops = [subscribeOpenFigure(listener), useWindows.subscribe(listener)];
  return () => stops.forEach((stop) => stop());
};

/** Whether the margin's card shows the figure with this key; the component renders again only when that changes. */
export function useFigureInMargin(key: string): boolean {
  return useSyncExternalStore(subscribe, () => inMargin(key), () => inMargin(key));
}
