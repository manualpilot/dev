import type { SessionDocumentName } from "@manualpilot/mp-dev-server/documents";
import { useEffect, useState } from "react";
import { WINDOW_ID } from "../api.ts";
import type { Awareness } from "../useSharedDocument.ts";
import type { Hovering } from "./hovering.ts";
import type { Point } from "./view-landing.ts";

/** What the address of the window of a hovering tab has. */
export interface PopOutAddress {
  session: SessionDocumentName;
  /** That of the tab. */
  key: string;
}

/** What the window tells the others that have the session open. */
const FIELD = "popOut";

/** In milliseconds. How often to look whether a window was closed before it could tell anything. */
const CHECK_INTERVAL = 500;

type PopOutTab = Pick<Hovering, "key" | "width" | "height">;

/** Undefined in any other window. */
export const POP_OUT = parsePopOut(new URLSearchParams(window.location.search));

function parsePopOut(parameters: URLSearchParams): PopOutAddress | undefined {
  const key = parameters.get("tab");
  const id = /^[1-9]\d*$/.exec(parameters.get("session") ?? "")?.[0];
  return key && id ? { key, session: `session-${Number(id)}` } : undefined;
}

/**
 * Opens the window of a hovering tab, at a point on the screen if there is one, or goes to it if this browser has it
 * already. Returns it, unless the browser does not let the page do that, which is only for a while after a click or a key.
 */
function showPopOut(workspace: string, session: SessionDocumentName, tab: PopOutTab, at?: Point) {
  const { key, width, height } = tab;
  const place = at ? `,left=${Math.round(at.x)},top=${Math.round(at.y)}` : "";
  // Without an address, a window that is there stays as it is.
  const popOut = window.open("", `mp-dev-${key}`, `popup,width=${width},height=${height}${place}`);
  if (!popOut) return;
  if (popOut.location.href === "about:blank") {
    const parameters = new URLSearchParams({
      tab: key,
      session: session.replace("session-", ""),
      window: WINDOW_ID,
    });
    popOut.location.replace(new URL(`/${workspace}?${parameters}`, window.location.origin));
  }
  popOut.focus();
  return popOut;
}

/** Closes this window. The browser does not do that if the user has opened the address, which then goes to the workspace. */
export function closePopOut() {
  window.close();
  if (!window.closed) window.location.replace(window.location.pathname);
}

/** Tells all windows that this one has a hovering tab, until it closes. */
export function announcePopOut(awareness: Awareness, key: string) {
  awareness.setLocalStateField(FIELD, key);
}

/** Keeps track of the hovering tabs that have a window of their own, in any browser. */
export function usePopOuts(awareness: Awareness | null, workspace: string, session: SessionDocumentName) {
  const announced = useAnnounced(awareness);
  // The windows that this page has opened, by their keys, until they tell so themselves.
  const [opening, setOpening] = useState<ReadonlyMap<string, Window>>(new Map());

  useEffect(() => {
    if (opening.size === 0) return;
    const update = () => {
      const left = [...opening].filter(([key, popOut]) => !announced.includes(key) && !popOut.closed);
      if (left.length < opening.size) setOpening(new Map(left));
    };
    update();
    const interval = setInterval(update, CHECK_INTERVAL);
    return () => clearInterval(interval);
  }, [opening, announced]);

  return {
    /** Those of the tabs. */
    keys: [...announced, ...opening.keys()],
    /** Does the same as `showPopOut`, and returns whether it worked. */
    show: (tab: PopOutTab, at?: Point) => {
      const popOut = showPopOut(workspace, session, tab, at);
      if (popOut) setOpening((before) => new Map(before).set(tab.key, popOut));
      return popOut !== undefined;
    },
  };
}

/** Reads the keys of the tabs whose windows have told so. */
function useAnnounced(awareness: Awareness | null): readonly string[] {
  const [keys, setKeys] = useState(() => readPopOuts(awareness));
  useEffect(() => {
    if (!awareness) return;
    const update = () => {
      const next = readPopOuts(awareness);
      setKeys((before) => (before.join() === next.join() ? before : next));
    };
    // It may have changed since the first render.
    update();
    awareness.on("change", update);
    return () => awareness.off("change", update);
  }, [awareness]);
  return keys;
}

function readPopOuts(awareness: Awareness | null): string[] {
  const states = [...(awareness?.getStates().values() ?? [])];
  return states.flatMap(({ [FIELD]: key }) => (typeof key === "string" ? key : [])).sort();
}
