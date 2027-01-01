import type { TextName } from "./open-files.ts";
import { updateViewState, useViewState } from "./view-states.ts";

/** Whether a file or a buffer shows as a preview in this window. */
export function usePreview(name: TextName, isOnAtFirst: boolean) {
  return useViewState(name, "isPreview") ?? isOnAtFirst;
}

export function setPreview(name: TextName, isOn: boolean) {
  updateViewState(name, { isPreview: isOn });
}
