/** Scrolls the window so that a line of the book's pages (`top` to `bottom`, in the window) is in view, if it is not: the book at its own place under the masthead, and where that is
 *  not enough (a low window), the line itself in the middle. */
export function bringIntoWindow(book: HTMLElement, pages: HTMLElement, top: number, bottom: number): void {
  const head = () => book.querySelector(".reader-book-toolbar")?.getBoundingClientRect().bottom ?? 0;
  if (top >= head() && bottom <= window.innerHeight) return;
  const line = top - pages.getBoundingClientRect().top;
  book.scrollIntoView({ block: "start", behavior: "instant" });
  const now = pages.getBoundingClientRect().top + line;
  if (now < head() || now + (bottom - top) > window.innerHeight) window.scrollBy({ top: now - window.innerHeight / 2, behavior: "instant" });
}
