/**
 * Has the text view around an element pass the focus on, right away if it has that already. Returns a function that
 * stops it.
 */
export function passFocus(element: HTMLElement, focus: () => void) {
  const view = element.closest<HTMLElement>("[data-autofocus]");
  // This is only for the focus on the view itself, and not on what is in it.
  view?.addEventListener("focus", focus);
  if (view && document.activeElement === view) focus();
  return () => view?.removeEventListener("focus", focus);
}
