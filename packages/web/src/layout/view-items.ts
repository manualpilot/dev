/** Finds the tab or the icon of a view in a list. */
export function findItem(list: HTMLElement | null, id: string) {
  return list?.querySelector<HTMLElement>(`[data-view="${CSS.escape(id)}"]`);
}

/**
 * Scrolls a list to the tab or the icon of a view. Not scrollIntoView, which would also scroll the elements around the
 * list.
 */
export function showItem(list: HTMLElement | null, id: string) {
  const item = findItem(list, id);
  if (!list || !item) return;
  const [outer, inner] = [list.getBoundingClientRect(), item.getBoundingClientRect()];
  if (inner.left < outer.left) list.scrollLeft += inner.left - outer.left;
  else if (inner.right > outer.right) list.scrollLeft += inner.right - outer.right;
  if (inner.top < outer.top) list.scrollTop += inner.top - outer.top;
  else if (inner.bottom > outer.bottom) list.scrollTop += inner.bottom - outer.bottom;
}
