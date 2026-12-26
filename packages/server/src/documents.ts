import type { Database } from "bun:sqlite";
import { join } from "node:path";
import { Hocuspocus } from "@hocuspocus/server";
import { Elysia } from "elysia";
import { type Doc, encodeStateAsUpdate } from "yjs";
import { type Files, watchFiles } from "./files.ts";
import { OPEN_DIRECTORIES } from "./open-directories.ts";
import { type FileStatus, isWorktreePath, openFile, type StoredFile } from "./shared-file.ts";

/** The document of a session, with its id. */
export type SessionDocumentName = `session-${number}`;

/**
 * The Yjs documents that there are: the one for everything, one for each session, and one for each file in the worktree
 * of a session, with its path as in FileNode.
 */
export type DocumentName = "layout" | SessionDocumentName | `${SessionDocumentName}/${string}`;

/**
 * Keeps the documents that all browsers share: a change in one browser goes to all others that have the document
 * open, and into the database. Those that have a session open also get the files in its worktree, as a message with the
 * JSON of Files, and again each time that these change.
 *
 * The document of a file has its text, which is saved in the file too, and goes along with changes to that. Those that
 * have it open get the JSON of FileStatus. The message "save" from one of them saves the text right away.
 */
export function openDocuments(db: Database) {
  const load = db.query<{ state: Uint8Array }, [{ name: string }]>(
    "SELECT state FROM documents WHERE name = $name",
  );
  const loadSession = db.query<{ state: Uint8Array | null; worktree: string }, [{ id: number }]>(
    "SELECT state, worktree FROM sessions WHERE id = $id",
  );
  // This does nothing for a session that was deleted while a browser still had it open.
  const saveSession = db.query<null, [{ id: number; state: Uint8Array }]>(
    "UPDATE sessions SET state = $state WHERE id = $id",
  );
  const save = db.query<null, [{ name: string; state: Uint8Array }]>(
    `INSERT INTO documents (name, state) VALUES ($name, $state)
     ON CONFLICT (name) DO UPDATE SET state = excluded.state`,
  );

  const loadFile = db.query<StoredFile, [{ id: number; path: string }]>(
    `SELECT document_id AS id, state, disk_state AS diskState FROM files
     WHERE session_id = $id AND path = $path`,
  );
  // This also does nothing for a session that was deleted.
  const saveFile = db.query<
    null,
    [{ id: number; path: string; documentId: string; state: Uint8Array; diskState: Uint8Array | null }]
  >(
    `INSERT INTO files (session_id, path, document_id, state, disk_state)
     SELECT id, $path, $documentId, $state, $diskState FROM sessions WHERE id = $id
     ON CONFLICT (session_id, path) DO UPDATE SET
       document_id = excluded.document_id, state = excluded.state, disk_state = excluded.disk_state`,
  );

  /** For the documents of the sessions that are open. */
  const watchers = new WeakMap<Doc, ReturnType<typeof watchFiles>>();
  /** For the documents of the files that are open. */
  const openFiles = new WeakMap<Doc, Awaited<ReturnType<typeof openFile>>>();
  const toMessage = (content: Files | FileStatus) => JSON.stringify(content);

  const documents: Hocuspocus = new Hocuspocus({
    // In milliseconds. Changes are lost if the server stops before it saves them, so this is not long.
    debounce: 200,
    maxDebounce: 1000,
    onConnect: async ({ documentName }) => {
      if (documentName === "layout") return;
      const { id, path } = parseSessionName(documentName) ?? {};
      if (id === undefined || !loadSession.get({ id }) || (path !== undefined && !isWorktreePath(path))) {
        throw new Error(`There is no document "${documentName}"`);
      }
    },
    // The token is the id of the document of a file that the browser has already, if any. Yjs would put it together
    // with one that has another id, and the text would be there twice.
    onAuthenticate: async ({ documentName, token }) => {
      const { id, path } = parseSessionName(documentName) ?? {};
      if (!token || id === undefined || path === undefined) return;
      if (loadFile.get({ id, path })?.id !== token)
        throw new Error(`"${documentName}" is another document now`);
    },
    onLoadDocument: async ({ documentName, document }) => {
      const { id, path } = parseSessionName(documentName) ?? {};
      if (id === undefined) return load.get({ name: documentName })?.state;
      const session = loadSession.get({ id });
      if (path === undefined || !session) return session?.state;
      const file = await openFile(join(session.worktree, path), {
        shared: document,
        stored: loadFile.get({ id, path }) ?? undefined,
        store: ({ id: documentId, ...stored }) => saveFile.run({ id, path, documentId, ...stored }),
        onStatus: (status) => document.broadcastStateless(toMessage(status)),
      });
      openFiles.set(document, file);
      document.on("destroy", file.stop);
    },
    afterLoadDocument: async ({ documentName, document }) => {
      const { id, path } = parseSessionName(documentName) ?? {};
      const session = id === undefined ? undefined : loadSession.get({ id });
      if (!session || path !== undefined) return;
      const watcher = watchFiles(session.worktree, document.getMap(OPEN_DIRECTORIES), (files) =>
        document.broadcastStateless(toMessage(files)),
      );
      watchers.set(document, watcher);
      // That is once no window has it open anymore.
      document.on("destroy", watcher.stop);
    },
    onStateless: async ({ document, payload }) => {
      if (payload === "save") await openFiles.get(document)?.save();
    },
    beforeUnloadDocument: async ({ document }) => {
      await openFiles.get(document)?.save();
    },
    onStoreDocument: async ({ documentName, document }) => {
      const { id, path } = parseSessionName(documentName) ?? {};
      if (path !== undefined) return;
      const state = encodeStateAsUpdate(document);
      if (id === undefined) save.run({ name: documentName, state });
      else saveSession.run({ id, state });
    },
    // A window that was offline for a while also gets to know this way that it may have missed something.
    connected: async ({ connection, documentName }) => {
      const isFile = parseSessionName(documentName)?.path !== undefined;
      if (!isFile) announceChange(documents);
      const { document } = connection;
      const content = isFile ? openFiles.get(document)?.status() : watchers.get(document)?.current();
      // Otherwise it gets this with the others, once it is there.
      if (content !== undefined) connection.sendStateless(toMessage(content));
    },
    onDisconnect: async ({ documentName }) => {
      if (parseSessionName(documentName)?.path === undefined) announceChange(documents);
    },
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
  const connections =
    documents.documents.get(`session-${id}` satisfies SessionDocumentName)?.getConnections() ?? [];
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

/** Finds which session a document is for, and the path of the file in its worktree, if it is for one. */
function parseSessionName(documentName: string) {
  const [, id, path] = /^session-([1-9]\d*)(?:\/(.+))?$/s.exec(documentName) ?? [];
  return id === undefined ? undefined : { id: Number(id), path };
}

/** Browsers let any site open a WebSocket to any server, and only tell the server which one it is. */
function isSameOrigin({ headers }: Request) {
  const origin = headers.get("origin");
  return origin === null || URL.parse(origin)?.host === headers.get("host");
}
