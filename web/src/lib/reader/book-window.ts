/** Told on the window when a jump, or the book, has scrolled it. `keep-place.ts` holds the window through a re-flow, and would else take this scroll back in the same frame. */
export const WINDOW_MOVED = "peer-window-moved";

/** Scrolls the window by so much, on purpose. */
export function moveWindow(dy: number, behavior: ScrollBehavior = "instant"): void {
  window.scrollBy({ top: dy, behavior });
  window.dispatchEvent(new Event(WINDOW_MOVED));
}

/** Scrolls the window so that a line of the book's pages (`top` to `bottom`, in the window) is in view, if it is not: the book at its own place under the masthead, and where that is
 *  not enough (a low window), the line itself in the middle. */
export function bringIntoWindow(book: HTMLElement, pages: HTMLElement, top: number, bottom: number): void {
  const head = () => book.querySelector(".reader-book-toolbar")?.getBoundingClientRect().bottom ?? 0;
  if (top >= head() && bottom <= window.innerHeight) return;
  const line = top - pages.getBoundingClientRect().top;
  book.scrollIntoView({ block: "start", behavior: "instant" });
  const now = pages.getBoundingClientRect().top + line;
  moveWindow(now < head() || now + (bottom - top) > window.innerHeight ? now - window.innerHeight / 2 : 0);
}
