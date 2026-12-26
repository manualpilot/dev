import type { DocumentName } from "@develop/server/documents";
import { HocuspocusProvider } from "@hocuspocus/provider";
import { useEffect, useEffectEvent, useState } from "react";
import { Doc, type Map as SharedMap } from "yjs";
import { WINDOW_ID } from "./api.ts";

const SERVER_URL = `${window.location.origin.replace(/^http/, "ws")}/api/documents?window=${WINDOW_ID}`;

/**
 * When to try to connect again, in milliseconds. The page cannot be used until then, so the time between two tries
 * stays short.
 */
const RETRY = { delay: 500, minDelay: 500, maxDelay: 2000 };

interface SharedDocument {
  doc: Doc;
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
export function useSharedDocument(name: DocumentName, onMessage?: () => void) {
  const [shared, setShared] = useState<SharedDocument>();
  const handleMessage = useEffectEvent(() => onMessage?.());

  useEffect(() => {
    const doc = new Doc();
    const setConnected = (connected: boolean) =>
      setShared((before) => (before && before.connected !== connected ? { ...before, connected } : before));
    const provider = new HocuspocusProvider({
      ...RETRY,
      url: SERVER_URL,
      name,
      document: doc,
      onSynced: () => setShared({ doc, live: true, connected: true }),
      onConnect: () => setConnected(true),
      onDisconnect: () => setConnected(false),
      onStateless: () => handleMessage(),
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
