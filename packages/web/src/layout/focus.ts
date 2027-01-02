import { findItem } from "./view-items.ts";
import type { Area } from "./views.tsx";

/**
 * Moves the focus into the view that an area shows, which is the one in front of the hovering tabs. If that does not take
 * it, or if it is a side panel that is closed, the focus goes to the tab or the icon of a view. That is the icon with this
 * id, if there is one, or else the one of what shows. Without any, it goes to the button for a new tab. With no hovering
 * tab left to take it, it goes to the main section.
 */
export function focusView(area: Area, id = "") {
  const selectors = [
    "[data-autofocus]",
    `:is(.edge-bar-item, .hovering-bar-item)[data-view="${CSS.escape(id)}"] button`,
    '[role="tab"][aria-selected="true"], .edge-bar-item button[aria-pressed="true"]',
    ".view-tabs-rest button, .edge-bar-item button",
  ];
  // A side has two of these, the panel and the bar. So have the hovering tabs, where each one that shows is another.
  const parts = [...document.querySelectorAll(`[data-view-area="${area}"]:not([data-behind])`)];
  const target = selectors
    .flatMap((selector) => parts.flatMap((part) => [...part.querySelectorAll<HTMLElement>(selector)]))
    .find((element) => element.checkVisibility({ visibilityProperty: true }));
  if (target) target.focus({ preventScroll: true });
  else if (area === "hovering") focusView("main");
}

/** Moves the focus to the name that a hovering tab has in the bottom bar. */
export function focusBarItem(id: string) {
  const bar = document.querySelector<HTMLElement>(".hovering-bar");
  findItem(bar, id)?.querySelector("button")?.focus();
}
