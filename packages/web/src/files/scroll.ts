import type { TextDocumentName } from "./open-files.ts";
import { getViewState, updateViewState } from "./view-states.ts";

/**
 * Scrolls a preview to where it was the last time that it showed, and remembers where it goes from there. Its images load
 * later, and it can be too short without them, so it goes to that place again with each one, until the user scrolls.
 * Returns a function that stops it.
 */
export function rememberScroll(element: HTMLElement, name: TextDocumentName) {
  let place = getViewState(name).scroll;
  /** How far it got, which can be less than that. */
  let reached = readScroll(element);

  const goBack = () => {
    if (!place) return;
    element.scrollTo({ ...place, behavior: "instant" });
    reached = readScroll(element);
  };
  const handleScroll = () => {
    const scroll = readScroll(element);
    // This is also called for what is done here.
    if (place && scroll.left === reached.left && scroll.top === reached.top) return;
    place = undefined;
    element.style.overflowAnchor = "";
    updateViewState(name, { scroll });
  };

  // The browser would also scroll when an image loads, which is not the user.
  if (place) element.style.overflowAnchor = "none";
  goBack();
  element.addEventListener("scroll", handleScroll);
  // This event does not bubble.
  element.addEventListener("load", goBack, { capture: true });
  return () => {
    element.removeEventListener("scroll", handleScroll);
    element.removeEventListener("load", goBack, { capture: true });
    element.style.overflowAnchor = "";
  };
}

function readScroll({ scrollLeft: left, scrollTop: top }: HTMLElement) {
  return { left, top };
}
