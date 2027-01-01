import type { TextName } from "./open-files.ts";
import { getViewState, updateViewState, watchViewStates } from "./view-states.ts";

/** The room above an anchor in pixels, which is the same as above the text. */
const MARGIN = 16;

/** How much of a preview can be below the bar for the search, from the top, in pixels. */
const COVERED = 40;

/** Has a preview go to an anchor in its text, right away if it shows, or else once it does. */
export function goToAnchor(name: TextName, anchor: string) {
  // It can be the one that it went to the last time.
  updateViewState(name, { anchor: undefined });
  updateViewState(name, { anchor });
}

/**
 * Scrolls a preview to the anchor that a link led to, or else to where it was the last time that it showed, and remembers
 * where it goes from there. Its images load later, and it can be too short without them, so it goes to that place again
 * with each one, until the user scrolls. An anchor that is the preview itself is its start. Returns a function that stops
 * it.
 */
export function rememberScroll(
  element: HTMLElement,
  name: TextName,
  findAnchor: (anchor: string) => Element | undefined,
) {
  let { anchor, scroll: place } = getViewState(name);
  /** How far it got, which can be less than that. */
  let reached = readScroll(element);

  const goBack = () => {
    const target = anchor === undefined ? undefined : findAnchor(anchor);
    const next = target ? findPlace(element, target) : place;
    if (!next) return;
    // The browser would also scroll when an image loads, which is not the user.
    element.style.overflowAnchor = "none";
    element.scrollTo({ ...next, behavior: "instant" });
    reached = readScroll(element);
  };
  const handleScroll = () => {
    const scroll = readScroll(element);
    const isHeld = anchor !== undefined || place !== undefined;
    // This is also called for what is done here.
    if (isHeld && scroll.left === reached.left && scroll.top === reached.top) return;
    anchor = undefined;
    place = undefined;
    element.style.overflowAnchor = "";
    updateViewState(name, { scroll, anchor });
  };
  const handleChange = () => {
    const { anchor: next } = getViewState(name);
    if (next === anchor) return;
    anchor = next;
    if (anchor !== undefined) goBack();
  };

  goBack();
  const stopWatching = watchViewStates(handleChange);
  element.addEventListener("scroll", handleScroll);
  // This event does not bubble.
  element.addEventListener("load", goBack, { capture: true });
  return () => {
    stopWatching();
    element.removeEventListener("scroll", handleScroll);
    element.removeEventListener("load", goBack, { capture: true });
    element.style.overflowAnchor = "";
  };
}

function readScroll({ scrollLeft: left, scrollTop: top }: HTMLElement) {
  return { left, top };
}

/** Finds how far to scroll for something in an element. That does not scroll what is around it, as the browser would. */
function findPlace(element: HTMLElement, target: Element) {
  if (target === element) return { left: 0, top: 0 };
  unfold(element, target);
  const distance = target.getBoundingClientRect().top - element.getBoundingClientRect().top;
  return { left: 0, top: element.scrollTop + distance - MARGIN };
}

/** Shows something that is folded in an element, as it has no place until then. */
function unfold(element: HTMLElement, target: Node) {
  for (let parent = target.parentElement; parent && parent !== element; parent = parent.parentElement) {
    if (parent instanceof HTMLDetailsElement) parent.open = true;
  }
}

/** Scrolls a preview to a part of its text, which goes in the middle if it is not in view. */
export function revealRange(element: HTMLElement, range: Range) {
  unfold(element, range.startContainer);
  // A block of code scrolls by itself. What cannot scroll stays as it is.
  for (let parent = range.startContainer.parentElement; parent; parent = parent.parentElement) {
    const [view, { left, right, width }] = [parent.getBoundingClientRect(), range.getBoundingClientRect()];
    if (left < view.left || right > view.right) {
      parent.scrollLeft += left + width / 2 - view.left - view.width / 2;
    }
    if (parent === element) break;
  }
  const [view, { top, bottom, height }] = [element.getBoundingClientRect(), range.getBoundingClientRect()];
  if (top >= view.top + COVERED && bottom <= view.top + element.clientHeight) return;
  const distance = top + height / 2 - view.top - element.clientHeight / 2;
  element.scrollTo({ top: element.scrollTop + distance, behavior: "instant" });
}
