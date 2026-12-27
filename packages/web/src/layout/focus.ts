/** Moves the focus into the view that an area with tabs shows. Returns false if the view does not take it. */
export function focusView(area: Element | null | undefined) {
  const view = area?.querySelector<HTMLElement>("[data-autofocus]");
  view?.focus({ preventScroll: true });
  return Boolean(view);
}

/** Moves the focus to a tab of an area by its id, or else to the active one, or else to the button for a new one. */
export function focusTab(area: Element | null | undefined, id?: string) {
  const wanted = id === undefined ? undefined : area?.querySelector(`[data-view="${CSS.escape(id)}"]`);
  const tabs = [...(area?.querySelectorAll<HTMLElement>('[role="tab"]') ?? [])];
  const target =
    wanted?.querySelector<HTMLElement>('[role="tab"]') ??
    tabs.find((tab) => tab.ariaSelected === "true") ??
    tabs[0] ??
    area?.querySelector<HTMLElement>(".view-tabs-rest button");
  target?.focus({ preventScroll: true });
}
