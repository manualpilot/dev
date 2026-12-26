import type { Database } from "bun:sqlite";
import { Hocuspocus } from "@hocuspocus/server";
import { Elysia } from "elysia";
import { encodeStateAsUpdate } from "yjs";

/** The Yjs documents that there are: the one for everything, and one for each session, with its id. */
export type DocumentName = "layout" | `session-${number}`;

/**
 * Keeps the documents that all browsers share: a change in one browser goes to all others that have the document
 * open, and into the database.
 */
export function openDocuments(db: Database) {
  const load = db.query<{ state: Uint8Array }, [{ name: string }]>(
    "SELECT state FROM documents WHERE name = $name",
  );
  const loadSession = db.query<{ state: Uint8Array | null }, [{ id: number }]>(
    "SELECT state FROM sessions WHERE id = $id",
  );
  // This does nothing for a session that was deleted while a browser still had it open.
  const saveSession = db.query<null, [{ id: number; state: Uint8Array }]>(
    "UPDATE sessions SET state = $state WHERE id = $id",
  );
  const save = db.query<null, [{ name: string; state: Uint8Array }]>(
    `INSERT INTO documents (name, state) VALUES ($name, $state)
     ON CONFLICT (name) DO UPDATE SET state = excluded.state`,
  );

  const documents: Hocuspocus = new Hocuspocus({
    // In milliseconds. Changes are lost if the server stops before it saves them, so this is not long.
    debounce: 200,
    maxDebounce: 1000,
    onConnect: async ({ documentName }) => {
      if (documentName === "layout") return;
      const id = toSessionId(documentName);
      if (id === undefined || !loadSession.get({ id })) {
        throw new Error(`There is no document "${documentName}"`);
      }
    },
    onLoadDocument: async ({ documentName }) => {
      const id = toSessionId(documentName);
      return (id === undefined ? load.get({ name: documentName }) : loadSession.get({ id }))?.state;
    },
    onStoreDocument: async ({ documentName, document }) => {
      const id = toSessionId(documentName);
      const state = encodeStateAsUpdate(document);
      if (id === undefined) save.run({ name: documentName, state });
      else saveSession.run({ id, state });
    },
    // A window that was offline for a while also gets to know this way that it may have missed something.
    connected: async () => announceChange(documents),
    onDisconnect: async () => announceChange(documents),
  });
  return documents;
}

/**
 * The API for the documents, under /documents. It is a WebSocket for a Hocuspocus provider. Each window of a browser
 * has a name of its own in the parameter "window", to tell it from the others.
 */
export function createDocumentsApi(documents: Hocuspocus) {
  // Elysia makes a new object for every event of a socket, but the one from Bun inside stays the same.
  const connections = new WeakMap<object, ReturnType<typeof documents.handleConnection>>();

  return new Elysia().ws("/documents", {
    beforeHandle: ({ request, status }) => {
      if (!isSameOrigin(request)) throw status(403, { error: "Not allowed from another site" });
    },
    open: ({ raw, data }) => {
      connections.set(raw, documents.handleConnection(raw, data.request));
    },
    message: ({ raw }, message) => {
      if (message instanceof Uint8Array) connections.get(raw)?.handleMessage(message);
    },
    close: ({ raw }, code, reason) => {
      connections.get(raw)?.handleClose({ code, reason });
    },
  });
}

/** Counts the windows that have a session open, other than the given one. */
export function countWindows(documents: Hocuspocus, id: number, except?: string) {
  const connections = documents.documents.get(`session-${id}` satisfies DocumentName)?.getConnections() ?? [];
  const windows = new Set(
    connections.map(
      ({ request, socketId }) => URL.parse(request.url)?.searchParams.get("window") ?? socketId,
    ),
  );
  if (except !== undefined) windows.delete(except);
  return windows.size;
}

/**
 * Tells every window that there is something new about the sessions: which ones there are, their names, or who has
 * them open. It goes through the document that all of them have open, and there are no other messages.
 */
export function announceChange(documents: Hocuspocus) {
  documents.documents.get("layout" satisfies DocumentName)?.broadcastStateless("changed");
}

/** Finds which session a document is for, if it is for one. */
function toSessionId(documentName: string) {
  const id = /^session-([1-9]\d*)$/.exec(documentName)?.[1];
  return id === undefined ? undefined : Number(id);
}

/** Browsers let any site open a WebSocket to any server, and only tell the server which one it is. */
function isSameOrigin({ headers }: Request) {
  const origin = headers.get("origin");
  return origin === null || URL.parse(origin)?.host === headers.get("host");
}
