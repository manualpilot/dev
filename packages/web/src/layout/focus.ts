/**
 * Moves the focus into the view that an area with tabs shows. If the view does not take it, it goes to the active tab,
 * and without any tabs to the button for a new one.
 */
export function focusView(area: Element | null | undefined) {
  const target =
    area?.querySelector<HTMLElement>("[data-autofocus]") ??
    area?.querySelector<HTMLElement>('[role="tab"][aria-selected="true"]') ??
    area?.querySelector<HTMLElement>(".view-tabs-rest button");
  target?.focus({ preventScroll: true });
}
