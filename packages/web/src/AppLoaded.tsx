import { useLayoutEffect } from "react";

/** Takes away the loader in index.html, which is there from before the scripts load until this renders. */
export function AppLoaded() {
  useLayoutEffect(() => document.getElementById("app-loading")?.remove(), []);
  return null;
}
