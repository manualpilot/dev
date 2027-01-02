import { HocuspocusProvider, type HocuspocusProviderConfiguration } from "@hocuspocus/provider";
import type { DocumentName } from "@manualpilot/mp-dev-server/documents";
import { useEffect, useEffectEvent, useState } from "react";
import { Doc, type Map as SharedMap } from "yjs";
import { WINDOW_ID } from "./api.ts";

const SERVER_URL = `${window.location.origin.replace(/^http/, "ws")}/api/documents?window=${encodeURIComponent(WINDOW_ID)}`;

/**
 * When to try to connect again, in milliseconds. The page cannot be used until then, so the time between two tries
 * stays short.
 */
const RETRY = { delay: 500, minDelay: 500, maxDelay: 2000 };

/** What the windows that have a document open tell each other about themselves. It ends with the window. */
export type Awareness = NonNullable<HocuspocusProvider["awareness"]>;

/** Connects to a document. That happens again each time that the server cannot be reached for a while. */
export function connect(name: DocumentName, options: Partial<HocuspocusProviderConfiguration>) {
  return new HocuspocusProvider({ ...RETRY, url: SERVER_URL, name, ...options });
}

interface SharedDocument<Name> {
  /** The one that it was opened with, which can be from before the name changed. */
  name: Name;
  doc: Doc;
  awareness: Awareness | null;
  /** What the server has sent to everyone that has the document open. A message has only the parts that are new. */
  status: Readonly<Record<string, unknown>>;
  /** False while this is still the document from before the name changed. Changes to that one go nowhere. */
  live: boolean;
  /** False while the server cannot be reached. */
  connected: boolean;
}

/**
 * Opens a document that all browsers share. It is undefined until the server has sent it. From then on changes go
 * both ways as they happen, or once the server can be reached again. When the name changes, the document stays
 * until the server has sent the next one, so that there is always something to show. `onMessage` is called
 * when the server has something to tell to everyone that has the document open.
 */
export function useSharedDocument<Name extends DocumentName>(name: Name, onMessage?: () => void) {
  const [shared, setShared] = useState<SharedDocument<Name>>();
  const handleMessage = useEffectEvent(() => onMessage?.());

  useEffect(() => {
    const doc = new Doc();
    // The first one can come before the document.
    let status = {};
    const setConnected = (connected: boolean) =>
      setShared((before) => (before && before.connected !== connected ? { ...before, connected } : before));
    const provider = connect(name, {
      document: doc,
      onSynced: () =>
        setShared({ name, doc, awareness: provider.awareness, status, live: true, connected: true }),
      onConnect: () => setConnected(true),
      onDisconnect: () => setConnected(false),
      onStateless: ({ payload }) => {
        status = { ...status, ...JSON.parse(payload) };
        setShared((before) => (before?.doc === doc ? { ...before, status } : before));
        handleMessage();
      },
    });
    return () => {
      provider.destroy();
      doc.destroy();
      setShared((before) => before && { ...before, live: false });
    };
  }, [name]);

  return shared;
}

/** Reads a map in a shared document, again on every change to it. */
export function useSharedMap<T>(map: SharedMap<T>): Readonly<Record<string, T>> {
  const [content, setContent] = useState(() => map.toJSON());
  useEffect(() => {
    const update = () => setContent(map.toJSON());
    // It may have changed since the first render.
    update();
    map.observe(update);
    return () => map.unobserve(update);
  }, [map]);
  return content;
}
