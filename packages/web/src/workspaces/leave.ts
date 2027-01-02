import { closePopOut, POP_OUT } from "../layout/pop-out.ts";

/** Goes back to the page to pick a workspace. What runs in the sessions of this one goes on, as without any window. */
export function leaveWorkspace() {
  if (POP_OUT) return closePopOut();
  window.location.assign("/");
}
