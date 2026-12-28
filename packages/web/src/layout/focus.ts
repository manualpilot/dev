import type { Area } from "./views.tsx";

/**
 * Moves the focus into the view that an area shows. If that does not take it, or if it is a side panel that is closed,
 * the focus goes to the tab or the icon of a view. That is the icon with this id, if there is one, or else the one of
 * what shows. Without any, it goes to the button for a new tab.
 */
export function focusView(area: Area, id = "") {
  const selectors = [
    "[data-autofocus]",
    `.edge-bar-item[data-view="${CSS.escape(id)}"] button`,
    '[role="tab"][aria-selected="true"], .edge-bar-item button[aria-pressed="true"]',
    ".view-tabs-rest button, .edge-bar-item button",
  ];
  // A side has two of these, the panel and the bar.
  const parts = [...document.querySelectorAll(`[data-view-area="${area}"]`)];
  const target = selectors
    .flatMap((selector) => parts.flatMap((part) => [...part.querySelectorAll<HTMLElement>(selector)]))
    .find((element) => element.checkVisibility({ visibilityProperty: true }));
  target?.focus({ preventScroll: true });
}
