import type { Database } from "bun:sqlite";
import { lstat } from "node:fs/promises";
import { basename, dirname, join, parse } from "node:path";
import { Hocuspocus } from "@hocuspocus/server";
import { Elysia, t } from "elysia";
import { applyUpdate, Doc, encodeStateAsUpdate } from "yjs";
import { archivesIn } from "./archive/archive.ts";
import { watchCommitted } from "./committed.ts";
import type { DataSource, openDataSources } from "./data-sources.ts";
import { isDirectory } from "./directories.ts";
import { anyFile, filesIn } from "./file-access.ts";
import { actionsIn, directActions } from "./file-actions.ts";
import type { FileLanguage, openFileLanguages } from "./file-languages.ts";
import { FILE_TEXT, FILLED_IN } from "./file-text.ts";
import { type Files, watchFiles } from "./files.ts";
import type { Forward, openForwards } from "./forwards.ts";
import { toOffsetEdits } from "./language-servers/answers.ts";
import type { openLanguageServers } from "./language-servers/language-servers.ts";
import type { TextEdit } from "./language-servers/protocol.ts";
import type { LanguageServerStatus } from "./language-servers/types.ts";
import { OPEN_DIRECTORIES } from "./open-directories.ts";
import { createQueue } from "./queue.ts";
import { SandboxError } from "./sandbox/bubblewrap.ts";
import type { openSandboxes, SandboxStatus } from "./sandbox/sandboxes.ts";
import { type FileMessage, isWorktreePath, openFile, type StoredFile } from "./shared-file.ts";
import { BUFFER_VIEW_PREFIX, QUERY_VIEW_PREFIX, TABS, type TabName, toQueryTitle } from "./tabs.ts";
import type { openTerminals, TerminalStates } from "./terminals.ts";
import { decode, isText, MAX_SIZE } from "./text-format.ts";

/** In bytes. What shows an image has all of it in the page. */
const MAX_IMAGE_SIZE = 20 * 1024 * 1024;

/** The document of a session, with its id. */
export type SessionDocumentName = `session-${number}`;

/**
 * The Yjs documents that there are: the one for everything, one for each session, one for each file in the worktree of
 * a session, with its path as in FileNode, one for each buffer of a session, which is a text without a file, and one for
 * each query of a session, which is for one of the data sources of its workspace.
 */
export type DocumentName =
  "layout" | SessionDocumentName | FileDocumentName | BufferDocumentName | QueryDocumentName;
export type FileDocumentName = `${SessionDocumentName}/${string}`;
export type BufferDocumentName = `${SessionDocumentName}:${BufferId}`;
export type BufferId = `buffer-${string}`;
export type QueryDocumentName = `${SessionDocumentName}:${QueryId}`;
/** With the id of the data source. */
export type QueryId = `query-${number}-${string}`;

/** What those that have a session open get to know about it. A message has the JSON of the parts that are new. */
export interface SessionStatus {
  /** The files in its worktree. */
  files: Files;
  /** The paths of the files with text that is not on the disk yet. */
  unsaved: readonly string[];
  /** The ports that it makes public. */
  forwards: readonly Forward[];
  terminals: TerminalStates;
  /** The name of the shell that a terminal starts with. */
  shell: string;
  /** The databases that it can query, which are those of its workspace. */
  dataSources: readonly DataSource[];
  /** The languages that were picked for files, which are those of its workspace. */
  languages: readonly FileLanguage[];
  /** What there is to know about its sandbox, or null if it has none. */
  sandbox: SandboxStatus | null;
  /** Those that it has now. */
  languageServers: readonly LanguageServerStatus[];
}

/** What would be lost if a session closes. */
export interface SessionLosses {
  /** The terminals with a program that runs. The name is that of the tab, if the user gave it one. */
  terminals: { name?: string; program: string }[];
  /** The names of the buffers with a text. */
  buffers: string[];
  /** The names of the queries that someone wrote. */
  queries: string[];
}

/**
 * Keeps the documents that all browsers share: a change in one browser goes to all others that have the document
 * open, and into the database. Those that have a session open also get its SessionStatus, and again each time that
 * this changes.
 *
 * The document of a file has its text, which is saved in the file too, and goes along with changes to that. Those that
 * have it open get the JSON of FileMessage. The message "save" from one of them saves the text right away.
 *
 * The document of a buffer is only in the database, until it is saved to a file. Its FileStatus is always the same. So is
 * that of a query, which stays there.
 *
 * A terminal closes when its tab does, and a buffer or a query is deleted. The files, buffers and queries are given by
 * the names of their documents.
 */
export function openDocuments(
  db: Database,
  forwards: ReturnType<typeof openForwards>,
  terminals: ReturnType<typeof openTerminals>,
  dataSources: ReturnType<typeof openDataSources>,
  languages: ReturnType<typeof openFileLanguages>,
  sandboxes: ReturnType<typeof openSandboxes>,
  languageServers: ReturnType<typeof openLanguageServers>,
) {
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
  // Of a file, or of all files in a directory.
  const listFiles = db.query<{ path: string }, [{ id: number; path: string }]>(
    `SELECT path FROM files
     WHERE session_id = $id AND (path = $path OR substr(path, 1, length($path) + 1) = $path || '/')`,
  );
  const moveFile = db.query<null, [{ id: number; path: string; to: string }]>(
    "UPDATE files SET path = $to WHERE session_id = $id AND path = $path",
  );
  const removeFile = db.query<null, [{ id: number; path: string }]>(
    "DELETE FROM files WHERE session_id = $id AND path = $path",
  );

  const loadBuffer = db.query<{ state: Uint8Array | null }, [BufferKey]>(
    "SELECT state FROM buffers WHERE session_id = $id AND id = $buffer",
  );
  const addBuffer = db.query<null, [BufferKey]>(
    `INSERT INTO buffers (session_id, id) SELECT id, $buffer FROM sessions WHERE id = $id
     ON CONFLICT (session_id, id) DO NOTHING`,
  );
  // This does nothing for a buffer that was deleted while a browser still had it open.
  const updateBuffer = db.query<null, [BufferKey & { state: Uint8Array }]>(
    "UPDATE buffers SET state = $state WHERE session_id = $id AND id = $buffer",
  );
  const removeBuffer = db.query<null, [BufferKey]>(
    "DELETE FROM buffers WHERE session_id = $id AND id = $buffer",
  );

  const loadQuery = db.query<{ state: Uint8Array | null; source: string }, [QueryKey]>(
    `SELECT state, data_sources.name AS source FROM queries JOIN data_sources ON data_sources.id = data_source_id
     WHERE session_id = $id AND queries.id = $query`,
  );
  // The data source has to be one of the workspace that the session is in.
  const findQuerySource = db.query<{ id: number }, [{ id: number; source: number }]>(
    `SELECT data_sources.id FROM data_sources JOIN sessions USING (workspace_id)
     WHERE sessions.id = $id AND data_sources.id = $source`,
  );
  const addQuery = db.query<null, [QueryKey & { source: number }]>(
    `INSERT INTO queries (session_id, id, data_source_id)
     SELECT sessions.id, $query, data_sources.id FROM data_sources JOIN sessions USING (workspace_id)
     WHERE sessions.id = $id AND data_sources.id = $source
     ON CONFLICT (session_id, id) DO NOTHING`,
  );
  // This does nothing for a query that was deleted while a browser still had it open.
  const updateQuery = db.query<null, [QueryKey & { state: Uint8Array }]>(
    "UPDATE queries SET state = $state WHERE session_id = $id AND id = $query",
  );
  const removeQuery = db.query<null, [QueryKey]>(
    "DELETE FROM queries WHERE session_id = $id AND id = $query",
  );

  /** Finds the text that a document is for, if that is one that is only in the database. */
  const findText = (documentName: string): StoredText | undefined => {
    const buffer = parseBufferName(documentName);
    if (buffer) {
      return {
        session: buffer.id,
        id: buffer.buffer,
        canAdd: () => true,
        load: () => loadBuffer.get(buffer),
        add: () => void addBuffer.run(buffer),
        save: (state) => void updateBuffer.run({ ...buffer, state }),
      };
    }
    const query = parseQueryName(documentName);
    if (!query) return;
    const { source, ...key } = query;
    return {
      session: key.id,
      id: key.query,
      canAdd: () => findQuerySource.get({ id: key.id, source }) !== null,
      load: () => loadQuery.get(key),
      add: () => void addQuery.run(query),
      save: (state) => void updateQuery.run({ ...key, state }),
    };
  };

  /** For the documents of the sessions that are open. */
  const watchers = new WeakMap<Doc, ReturnType<typeof watchFiles>>();
  const forwardWatchers = new WeakMap<Doc, ReturnType<typeof forwards.watch>>();
  const terminalWatchers = new WeakMap<Doc, ReturnType<typeof terminals.watch>>();
  const dataSourceWatchers = new WeakMap<Doc, ReturnType<typeof dataSources.watch>>();
  const languageWatchers = new WeakMap<Doc, ReturnType<typeof languages.watch>>();
  const sandboxWatchers = new WeakMap<Doc, ReturnType<typeof sandboxes.watch>>();
  const serverWatchers = new WeakMap<Doc, ReturnType<typeof languageServers.watch>>();
  /** For the documents of the files that are open. */
  const openFiles = new WeakMap<Doc, Awaited<ReturnType<typeof openFile>>>();
  const committedWatchers = new WeakMap<Doc, ReturnType<typeof watchCommitted>>();
  /** What the language servers know about them. Only those that a window has open are there. */
  const checkedFiles = new WeakMap<Doc, ReturnType<typeof languageServers.openFile>>();
  const toMessage = (content: Partial<SessionStatus> | FileMessage) => JSON.stringify(content);

  /** The files with text that is not on the disk yet. One that could not be saved stays here when it closes. */
  const unsaved = new Set<string>();
  const listUnsaved = (session: string) =>
    [...unsaved].flatMap((name) => (name.startsWith(`${session}/`) ? [name.slice(session.length + 1)] : []));
  const setUnsaved = (name: string, isUnsaved: boolean) => {
    if (unsaved.has(name) === isUnsaved) return;
    if (isUnsaved) unsaved.add(name);
    else unsaved.delete(name);
    const session = name.slice(0, name.indexOf("/"));
    documents.documents.get(session)?.broadcastStateless(toMessage({ unsaved: listUnsaved(session) }));
  };

  /** Finds the file that a document is for, if there can be one. */
  const locate = (name: string) => {
    const { id, path } = parseSessionName(name) ?? {};
    const worktree = id === undefined ? undefined : loadSession.get({ id })?.worktree;
    if (id === undefined || path === undefined || worktree === undefined || !isWorktreePath(path)) return;
    const isSandboxed = sandboxes.has(id);
    const run = sandboxes.getRun(id);
    return {
      id,
      path,
      file: join(worktree, path),
      access: isSandboxed ? filesIn(worktree) : anyFile,
      actions: isSandboxed ? actionsIn(worktree, run) : directActions,
      archives: archivesIn(worktree, run, isSandboxed),
    };
  };

  const documents: Hocuspocus = new Hocuspocus({
    // In milliseconds. Changes are lost if the server stops before it saves them, so this is not long.
    debounce: 200,
    maxDebounce: 1000,
    onConnect: async ({ documentName }) => {
      if (documentName === "layout") return;
      const text = findText(documentName);
      const { id = text?.session, path } = parseSessionName(documentName) ?? {};
      if (
        id === undefined ||
        !loadSession.get({ id }) ||
        (path !== undefined && !isWorktreePath(path)) ||
        text?.canAdd() === false
      ) {
        throw new Error(`There is no document "${documentName}"`);
      }
    },
    // The token is the id of the document of a file or another text that the browser has already, if any. Yjs would put
    // it together with one that has another id, and the text would be there twice.
    onAuthenticate: async ({ documentName, token }) => {
      const text = findText(documentName);
      // Otherwise the browser would bring back one that was deleted.
      if (token && text && !text.load()) throw new Error(`"${documentName}" was deleted`);
      const { id, path } = parseSessionName(documentName) ?? {};
      if (!token || id === undefined || path === undefined) return;
      if (loadFile.get({ id, path })?.id !== token)
        throw new Error(`"${documentName}" is another document now`);
    },
    onLoadDocument: async ({ documentName, document }) => {
      const text = findText(documentName);
      if (text) {
        text.add();
        return text.load()?.state;
      }
      const { id, path } = parseSessionName(documentName) ?? {};
      if (id === undefined) return load.get({ name: documentName })?.state;
      const place = locate(documentName);
      if (path === undefined || !place) return loadSession.get({ id })?.state;
      const file = await openFile(place.file, {
        access: place.access,
        shared: document,
        stored: loadFile.get({ id, path }) ?? undefined,
        store: ({ id: documentId, ...stored }) => saveFile.run({ id, path, documentId, ...stored }),
        onStatus: (status) => document.broadcastStateless(toMessage(status)),
        onUnsaved: (isUnsaved) => setUnsaved(documentName, isUnsaved),
        onSaved: () => checkedFiles.get(document)?.save(),
      });
      openFiles.set(document, file);
      document.on("destroy", file.stop);
      const committedWatcher = watchCommitted(sandboxes.getRun(id), place.file, (committed) =>
        document.broadcastStateless(toMessage({ committed })),
      );
      committedWatchers.set(document, committedWatcher);
      document.on("destroy", committedWatcher.stop);
    },
    afterLoadDocument: async ({ documentName, document }) => {
      const { id, path } = parseSessionName(documentName) ?? {};
      const session = id === undefined ? undefined : loadSession.get({ id });
      if (id === undefined || !session || path !== undefined) return;
      const watcher = watchFiles(
        sandboxes.getRun(id),
        session.worktree,
        document.getMap(OPEN_DIRECTORIES),
        (files) => document.broadcastStateless(toMessage({ files })),
      );
      watchers.set(document, watcher);
      const forwardWatcher = forwards.watch(id, (forwards) =>
        document.broadcastStateless(toMessage({ forwards })),
      );
      forwardWatchers.set(document, forwardWatcher);
      const terminalWatcher = terminals.watch(id, (terminals) =>
        document.broadcastStateless(toMessage({ terminals })),
      );
      terminalWatchers.set(document, terminalWatcher);
      const dataSourceWatcher = dataSources.watch(id, (dataSources) =>
        document.broadcastStateless(toMessage({ dataSources })),
      );
      dataSourceWatchers.set(document, dataSourceWatcher);
      const languageWatcher = languages.watch(id, (languages) =>
        document.broadcastStateless(toMessage({ languages })),
      );
      languageWatchers.set(document, languageWatcher);
      const sandboxWatcher = sandboxes.watch(id, (sandbox) =>
        document.broadcastStateless(toMessage({ sandbox })),
      );
      sandboxWatchers.set(document, sandboxWatcher);
      const serverWatcher = languageServers.watch(id, (languageServers) =>
        document.broadcastStateless(toMessage({ languageServers })),
      );
      serverWatchers.set(document, serverWatcher);
      document.getMap(TABS).observe(({ changes }) => {
        for (const [viewId, { action }] of changes.keys) {
          if (action !== "delete") continue;
          if (viewId.startsWith(BUFFER_VIEW_PREFIX)) removeBuffer.run({ id, buffer: viewId });
          else if (viewId.startsWith(QUERY_VIEW_PREFIX)) removeQuery.run({ id, query: viewId });
          else terminals.close(`session-${id}/${viewId}`);
        }
      });
      // That is once no window has it open anymore.
      document.on("destroy", watcher.stop);
      document.on("destroy", forwardWatcher.stop);
      document.on("destroy", terminalWatcher.stop);
      document.on("destroy", dataSourceWatcher.stop);
      document.on("destroy", languageWatcher.stop);
      document.on("destroy", sandboxWatcher.stop);
      document.on("destroy", serverWatcher.stop);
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
      const text = findText(documentName);
      if (text) text.save(state);
      else if (id === undefined) save.run({ name: documentName, state });
      else saveSession.run({ id, state });
    },
    // A window that was offline for a while also gets to know this way that it may have missed something.
    connected: async ({ connection, documentName }) => {
      const text = findText(documentName);
      if (text) return connection.sendStateless(toMessage({ id: text.id }));
      const { id, path } = parseSessionName(documentName) ?? {};
      const isFile = path !== undefined;
      if (!isFile) announceChange(documents);
      const { document } = connection;
      if (id !== undefined && isFile && !checkedFiles.has(document)) {
        const checked = languageServers.openFile(id, path, document, (problems) =>
          document.broadcastStateless(toMessage(problems)),
        );
        checkedFiles.set(document, checked);
        if (checked) document.on("destroy", checked.stop);
      }
      const content = isFile
        ? openFiles.get(document)?.status()
        : {
            files: watchers.get(document)?.current(),
            unsaved: listUnsaved(documentName),
            forwards: forwardWatchers.get(document)?.current(),
            terminals: terminalWatchers.get(document)?.current(),
            shell: terminals.getShell(),
            dataSources: dataSourceWatchers.get(document)?.current(),
            languages: languageWatchers.get(document)?.current(),
            sandbox: sandboxWatchers.get(document)?.current(),
            languageServers: serverWatchers.get(document)?.current(),
          };
      // What is not there yet, it gets with the others.
      if (content !== undefined) connection.sendStateless(toMessage(content));
      const committed = committedWatchers.get(document)?.current();
      if (committed !== undefined) connection.sendStateless(toMessage({ committed }));
      const problems = checkedFiles.get(document)?.current();
      if (problems) connection.sendStateless(toMessage(problems));
    },
    onDisconnect: async ({ documentName }) => {
      if (findText(documentName) || parseSessionName(documentName)?.path !== undefined) return;
      announceChange(documents);
    },
  });

  /** Forgets the files that were in a place before. Someone can still have a document for one, which stays. */
  const forgetFiles = (id: number, path: string) => {
    for (const file of listFiles.all({ id, path })) {
      if (!documents.documents.has(`session-${id}/${file.path}`)) removeFile.run({ id, path: file.path });
    }
  };
  /** For when what was in one place is in another one now. */
  const relocateFiles = db.transaction((id: number, path: string, to: string) => {
    forgetFiles(id, to);
    for (const file of listFiles.all({ id, path })) {
      const newPath = to + file.path.slice(path.length);
      // Someone can still have a document for a file that was there before, which stays another one than this.
      if (documents.documents.has(`session-${id}/${newPath}`)) removeFile.run({ id, path: file.path });
      else moveFile.run({ id, path: file.path, to: newPath });
    }
  });

  /** The files that are open in a place, which is that of a file or a directory. */
  const findOpenFiles = (place: string) =>
    [...documents.documents].flatMap(([name, document]) => {
      const file = isInPlace(name, place) && openFiles.get(document);
      return file ? [file] : [];
    });

  // What changes the places of files waits until the one before is done, as two could go to the same place.
  const queues = new Map<number, ReturnType<typeof createQueue>>();
  const inTurn = <T>(id: number, task: () => Promise<T>) => {
    const queue = queues.get(id) ?? createQueue();
    queues.set(id, queue);
    return queue(task);
  };

  /** Where something is about to be, by the full path. A file that takes long to come in does not hold up the others. */
  const claimed = new Set<string>();
  const isTaken = async (file: string) => claimed.has(file) || (await exists(file));

  type Place = NonNullable<ReturnType<typeof locate>>;
  /**
   * Finds where something new can go: to a place in the worktree, or to one like it if that is taken. Returns undefined
   * if the directory that it goes in is not there.
   */
  const findFree = async ({ path, file }: Place, isForDirectory: boolean) => {
    if (!(await isDirectory(dirname(file)))) return;
    const parent = path.slice(0, path.lastIndexOf("/") + 1);
    for (const name of listCopyNames(basename(path), isForDirectory)) {
      const free = { path: parent + name, file: join(dirname(file), name) };
      if (!(await isTaken(free.file))) return free;
    }
  };
  /**
   * Makes something new in a place, or in one like it if that is taken. Returns the name that it has, or undefined if it
   * did not work.
   */
  const add = async (
    name: string,
    isForDirectory: boolean,
    make: (actions: Place["actions"], file: string) => Promise<void>,
  ): Promise<FileDocumentName | undefined> => {
    const target = locate(name);
    if (!target) return;
    const free = await inTurn(target.id, async () => {
      const found = await findFree(target, isForDirectory);
      if (found) claimed.add(found.file);
      return found;
    });
    if (!free) return;
    // It has nothing to do with one that was there before.
    forgetFiles(target.id, free.path);
    try {
      await make(target.actions, free.file);
      return `session-${target.id}/${free.path}`;
    } catch {
    } finally {
      claimed.delete(free.file);
    }
  };

  const files = {
    /** Saves the text right away. Returns whether all of it is in the file now. */
    save: async (name: string) => {
      const document = documents.documents.get(name);
      if (document) await openFiles.get(document)?.save();
      else if (unsaved.has(name) && locate(name)) {
        // It could not be saved when it was last open, and closing it tries that again.
        await (await documents.openDirectConnection(name)).disconnect();
      }
      return !unsaved.has(name);
    },
    /** Reads the text of a file, with what is not saved yet. Returns undefined if it has none that can show. */
    readText: async (name: string) => {
      const document = documents.documents.get(name);
      const status = document && openFiles.get(document)?.status();
      if (document && status && !("error" in status)) return document.getText(FILE_TEXT).toString();
      const { file, access } = locate(name) ?? {};
      if (file === undefined || !access) return;
      try {
        const stats = await access.stat(file);
        if (!stats.isFile() || stats.size > MAX_SIZE) return;
        const bytes = await access.read(file);
        return isText(bytes) ? decode(bytes).text : undefined;
      } catch {}
    },
    /**
     * Changes the texts of some files that no window has open, and saves them. The edits of each file are all for the text
     * that it has before them. Returns what went wrong, if anything.
     */
    edit: async (changes: ReadonlyMap<string, readonly TextEdit[]>): Promise<string | undefined> => {
      const describe = (name: string) =>
        `The server could not change '${parseSessionName(name)?.path ?? ""}'`;
      // Before any of them changes, as this can go wrong for only one.
      for (const name of changes.keys()) {
        const { file, access } = locate(name) ?? {};
        const isPossible =
          file !== undefined && !unsaved.has(name) && (await access?.isWritable(file).catch(() => false));
        if (!isPossible) return describe(name);
      }
      for (const [name, edits] of changes) {
        const connection = await documents.openDirectConnection(name);
        try {
          const status = connection.document && openFiles.get(connection.document)?.status();
          if (!status || "error" in status || status.readOnly) return describe(name);
          await connection.transact((document) => {
            const text = document.getText(FILE_TEXT);
            for (const { start, end, text: insert } of toOffsetEdits(edits, text.toString())) {
              text.delete(start, end - start);
              text.insert(start, insert);
            }
          });
          if (connection.document) await openFiles.get(connection.document)?.save();
        } catch {
          // Two of the edits are for the same part.
          return describe(name);
        } finally {
          await connection.disconnect();
        }
        if (unsaved.has(name)) return describe(name);
      }
    },
    /** Reads an image as a data URI. Returns undefined if the file is not one that can show. */
    readImage: async (name: string) => {
      const { file, access } = locate(name) ?? {};
      if (file === undefined || !access) return;
      try {
        const { type } = Bun.file(file);
        if (!type.startsWith("image/")) return;
        const stats = await access.stat(file);
        if (!stats.isFile() || stats.size > MAX_IMAGE_SIZE) return;
        return `data:${type};base64,${(await access.read(file)).toString("base64")}`;
      } catch {}
    },
    /**
     * Gives a file or directory another path in the same worktree, and the documents of the files go along. Returns
     * what went wrong, if anything.
     */
    move: async (name: string, to: string): Promise<string | undefined> => {
      const [from, target] = [locate(name), locate(to)];
      let error: string | undefined = "The server could not move this";
      if (!from || !target || from.id !== target.id) return error;
      const move = async () => {
        if (await isTaken(target.file)) {
          error = describeTaken(target.path);
          return false;
        }
        try {
          await from.actions.move(from.file, target.file);
        } catch {
          return false;
        }
        relocateFiles(from.id, from.path, target.path);
        dataSources.moveFiles(from.id, from.file, target.file);
        languages.moveFiles(from.id, from.path, target.path);
        for (const oldName of [...unsaved].filter((other) => isInPlace(other, name))) {
          const newName = to + oldName.slice(name.length);
          setUnsaved(oldName, false);
          if (!documents.documents.has(newName)) setUnsaved(newName, true);
        }
        error = undefined;
        return true;
      };
      await inTurn(from.id, () =>
        findOpenFiles(name).reduceRight((next, file) => () => file.move(next), move)(),
      );
      return error;
    },
    /**
     * Copies a file, or a directory with all that is in it, to another path in the same worktree. If there is something
     * already, the copy gets a name of its own. Returns the name that it has, or undefined if it did not work.
     */
    copy: async (name: string, to: string) => {
      const [from, target] = [locate(name), locate(to)];
      if (!from || !target || from.id !== target.id) return;
      const copy = async () => {
        const stats = await lstat(from.file).catch(() => undefined);
        const free = stats && (await findFree(target, stats.isDirectory()));
        if (!free) return;
        try {
          await from.actions.copy(from.file, free.file);
        } catch {
          return;
        }
        forgetFiles(from.id, free.path);
        return `session-${from.id}/${free.path}`;
      };
      return inTurn(from.id, () =>
        findOpenFiles(name).reduceRight((next, file) => () => file.hold(next), copy)(),
      );
    },
    /**
     * Makes a new file of what a browser sends, which has this size in bytes. If there is something already, the file
     * gets a name of its own. Returns the name that it has, or undefined if it did not work.
     */
    upload: (name: string, content: ReadableStream<Uint8Array>, size: number) =>
      add(name, false, (actions, file) => actions.receive(file, content, size)),
    /**
     * Makes a new directory, with others in it. Those have paths from there, and come after the ones that they are in.
     * If there is something already, the new one gets a name of its own. Returns the name that it has, or undefined if it
     * did not work.
     */
    addDirectory: async (name: string, inside: readonly string[]) => {
      if (!inside.every(isWorktreePath)) return;
      return add(name, true, (actions, directory) =>
        actions.makeDirectories([directory, ...inside.map((path) => join(directory, path))]),
      );
    },
    /** Finds out why a file, or a directory with all that is in it, cannot be downloaded, if there is a reason. */
    findDownloadError: async (name: string, signal: AbortSignal) => {
      const place = locate(name);
      const error = "The server could not read this";
      if (!place) return error;
      try {
        if ((await place.access.stat(place.file)).isDirectory()) {
          const unreadable = await place.archives.findUnreadable(place.path, signal);
          return unreadable && `The server could not read '${unreadable}'`;
        }
        await (await place.access.stream(place.file)).cancel();
      } catch (reason) {
        return reason instanceof SandboxError ? reason.message : error;
      }
    },
    /**
     * Reads a file, or makes an archive of a directory. Returns this with the name that it gets, or undefined if it did
     * not work. An archive can also break off with an error.
     */
    download: async (name: string, signal: AbortSignal) => {
      const place = locate(name);
      if (!place) return;
      const fileName = basename(place.path);
      // They come with what was just typed.
      await Promise.all(findOpenFiles(name).map((file) => file.save()));
      try {
        return (await place.access.stat(place.file)).isDirectory()
          ? { fileName: `${fileName}.zip`, content: await place.archives.open(place.path, signal) }
          : { fileName, content: await place.access.stream(place.file) };
      } catch {}
    },
    /** Deletes a file, or a directory with all that is in it. Returns whether it is gone. */
    remove: async (name: string) => {
      const place = locate(name);
      if (!place) return false;
      const remove = async () => {
        try {
          await place.actions.remove(place.file);
        } catch {
          return false;
        }
        const { id } = place;
        for (const { path } of listFiles.all({ id, path: place.path })) removeFile.run({ id, path });
        for (const other of [...unsaved].filter((other) => isInPlace(other, name))) setUnsaved(other, false);
        return true;
      };
      return inTurn(place.id, () =>
        findOpenFiles(name).reduceRight((next, file) => () => file.move(next), remove)(),
      );
    },
  };

  const buffers = {
    /**
     * Saves a buffer to a new file in the worktree of its session, with the directories that it goes in. The file goes
     * on with the document of the buffer, which itself stays until its tab closes. Returns what went wrong, if anything.
     */
    save: async (name: string, to: string): Promise<string | undefined> => {
      const buffer = parseBufferName(name);
      const error = "The server could not save this buffer";
      if (!buffer) return error;
      const target = locate(to);
      if (target?.id !== buffer.id) {
        return `'${parseSessionName(to)?.path ?? ""}' is not the path of a file in the worktree`;
      }
      return inTurn(buffer.id, async () => {
        const stored = loadBuffer.get(buffer);
        if (!stored) return error;
        if (await isTaken(target.file)) return describeTaken(target.path);
        const document = readDocument(documents, name, stored.state);
        // Both are from the same moment, as others can go on typing.
        const [text, state] = [document.getText(FILE_TEXT).toString(), encodeStateAsUpdate(document)];
        try {
          await target.actions.create(target.file, text);
        } catch {
          return error;
        }
        // It has nothing to do with one that was there before. Someone can still have the document of that one.
        forgetFiles(target.id, target.path);
        if (!documents.documents.has(to)) {
          const { id, path } = target;
          saveFile.run({ id, path, documentId: buffer.buffer, state, diskState: null });
        }
      });
    },
    /** Whether there is a buffer without any text. */
    isEmpty: (name: string) => {
      const buffer = parseBufferName(name);
      if (!buffer) return false;
      return readDocument(documents, name, loadBuffer.get(buffer)?.state).getText(FILE_TEXT).length === 0;
    },
  };

  const queries = {
    /** Whether there is a query with a text that is not only the one that was filled in. */
    isWritten: (name: string) => {
      const query = parseQueryName(name);
      const stored = query && loadQuery.get({ id: query.id, query: query.query });
      if (!stored) return false;
      const document = readDocument(documents, name, stored.state);
      const text = document.getText(FILE_TEXT).toString();
      return text.trim() !== "" && text !== document.getMap(FILLED_IN).get(FILE_TEXT);
    },
  };

  const findLosses = (id: number): SessionLosses => {
    const session = readDocument(documents, `session-${id}`, loadSession.get({ id })?.state);
    const tabs = session.getMap<TabName>(TABS);
    return {
      terminals: terminals
        .listBusy(id)
        .map(({ id: viewId, program }) => ({ name: tabs.get(viewId)?.name, program })),
      buffers: [...tabs]
        .filter(
          ([viewId]) => viewId.startsWith(BUFFER_VIEW_PREFIX) && !buffers.isEmpty(`session-${id}:${viewId}`),
        )
        .map(([, { name = "Buffer" }]) => name)
        .sort(),
      queries: [...tabs]
        .filter(([viewId]) => queries.isWritten(`session-${id}:${viewId}`))
        .map(([query, { name, number }]) => {
          return name ?? toQueryTitle(loadQuery.get({ id, query })?.source ?? "", number);
        })
        .sort(),
    };
  };
  return { documents, files, buffers, queries, findLosses };
}

/** Reads a document as it is now, from its state in the database, which can be behind while a browser has it open. */
export function readDocument(documents: Hocuspocus, name: string, state: Uint8Array | null | undefined): Doc {
  const open = documents.documents.get(name);
  if (open) return open;
  const document = new Doc();
  if (state) applyUpdate(document, state);
  return document;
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

/**
 * The API for the files in the worktrees of the sessions, under /files. The names are those of their documents. What can
 * be done with a directory too takes the name that its document would have. The body of an upload is what goes in the
 * file.
 */
export function createFilesApi(files: ReturnType<typeof openDocuments>["files"]) {
  const name = t.String();
  return new Elysia({ prefix: "/files" })
    .get(
      "/image",
      async ({ query, status }) => {
        const uri = await files.readImage(query.name);
        return uri === undefined ? status(404, { error: "The server could not read this image" }) : { uri };
      },
      { query: t.Object({ name }) },
    )
    .post(
      "/save",
      async ({ body, status }) =>
        (await files.save(body.name)) ? body : status(409, { error: "The server could not save this file" }),
      { body: t.Object({ name }) },
    )
    .post(
      "/move",
      async ({ body, status }) => {
        const error = await files.move(body.name, body.to);
        return error === undefined ? body : status(409, { error });
      },
      { body: t.Object({ name, to: name }) },
    )
    .post(
      "/copy",
      async ({ body, status }) => {
        const to = await files.copy(body.name, body.to);
        return to === undefined ? status(409, { error: "The server could not copy this" }) : { ...body, to };
      },
      { body: t.Object({ name, to: name }) },
    )
    .post(
      "/upload",
      async ({ query, request, status }) => {
        // It is not read as a whole, as it can be larger than the memory. An empty file has no body.
        const content = request.body ?? new Blob().stream();
        const added = await files.upload(query.name, content, query.size);
        return added === undefined
          ? status(409, { error: "The server could not save this" })
          : { name: added };
      },
      { parse: "none", query: t.Object({ name, size: t.Integer({ minimum: 0 }) }) },
    )
    .get(
      "/download",
      async ({ query, request, server, status }) => {
        // It can take long, and the user can have the browser wait with the rest.
        server?.timeout(request, 0);
        const download = await files.download(query.name, request.signal);
        if (!download) return status(409, { error: "The server could not read this" });
        return new Response(download.content, { headers: toDownloadHeaders(download.fileName) });
      },
      { query: t.Object({ name }) },
    )
    .get(
      "/download-error",
      async ({ query, request, server }) => {
        // This is for before a download, as the browser does not tell the page how that goes.
        server?.timeout(request, 0);
        return { error: (await files.findDownloadError(query.name, request.signal)) ?? null };
      },
      { query: t.Object({ name }) },
    )
    .post(
      "/directory",
      async ({ body, status }) => {
        const added = await files.addDirectory(body.name, body.inside);
        return added === undefined
          ? status(409, { error: "The server could not save this" })
          : { name: added };
      },
      { body: t.Object({ name, inside: t.Array(t.String()) }) },
    )
    .delete(
      "/",
      async ({ body, status }) =>
        (await files.remove(body.name)) ? body : status(409, { error: "The server could not delete this" }),
      { body: t.Object({ name }) },
    );
}

/** Has a browser save what comes in, whatever that is. A page that is in a worktree must not open as one of this site. */
function toDownloadHeaders(fileName: string) {
  const encode = (character: string) => `%${character.charCodeAt(0).toString(16).toUpperCase()}`;
  return {
    "Content-Type": "application/octet-stream",
    "Content-Disposition": `attachment; filename*=UTF-8''${encodeURIComponent(fileName).replace(/['()*]/g, encode)}`,
    "X-Content-Type-Options": "nosniff",
    "Cross-Origin-Resource-Policy": "same-origin",
    "Cache-Control": "no-store",
  };
}

/** The API for the buffers of the sessions, under /buffers. The names are those of their documents. */
export function createBuffersApi(buffers: ReturnType<typeof openDocuments>["buffers"]) {
  const name = t.String();
  return (
    new Elysia({ prefix: "/buffers" })
      .post(
        "/save",
        async ({ body, status }) => {
          const error = await buffers.save(body.name, body.to);
          return error === undefined ? body : status(409, { error });
        },
        { body: t.Object({ name, to: name }) },
      )
      // For before its tab closes, which also deletes it.
      .get("/empty", ({ query }) => ({ isEmpty: buffers.isEmpty(query.name) }), {
        query: t.Object({ name }),
      })
  );
}

/** The API for the queries of the sessions, under /queries. The names are those of their documents. */
export function createQueriesApi(queries: ReturnType<typeof openDocuments>["queries"]) {
  // For before its tab closes, which also deletes it.
  return new Elysia({ prefix: "/queries" }).get(
    "/written",
    ({ query }) => ({ isWritten: queries.isWritten(query.name) }),
    { query: t.Object({ name: t.String() }) },
  );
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
  const message = JSON.stringify({ sessions: "changed" });
  documents.documents.get("layout" satisfies DocumentName)?.broadcastStateless(message);
}

/** Finds which session a document is for, and the path of the file in its worktree, if it is for one. */
export function parseSessionName(documentName: string) {
  const [, id, path] = /^session-([1-9]\d*)(?:\/(.+))?$/s.exec(documentName) ?? [];
  return id === undefined ? undefined : { id: Number(id), path };
}

/** The id of the session that has a document, which is not that of one of its files. */
export function toSessionId(documentName: string) {
  const { id, path } = parseSessionName(documentName) ?? {};
  return path === undefined ? id : undefined;
}

/** A buffer in the database. */
type BufferKey = { id: number; buffer: string };

/** A query in the database. */
type QueryKey = { id: number; query: string };

/** A text that has no file, but a place in the database. */
interface StoredText {
  session: number;
  /** Tells its document from another one with the same name. */
  id: string;
  /** Whether there can be a place for it, in a session that there is. */
  canAdd: () => boolean;
  /** Returns nothing if it is not there. */
  load: () => { state: Uint8Array | null } | null;
  /** Makes a place for it, if there is none. */
  add: () => void;
  save: (state: Uint8Array) => void;
}

/** Finds which session the document of a query is of, the id of the query, and that of the data source. */
function parseQueryName(documentName: string): (QueryKey & { source: number }) | undefined {
  const [, id, query, source] = /^session-([1-9]\d*):(query-([1-9]\d*)-\w+)$/.exec(documentName) ?? [];
  if (id === undefined || query === undefined) return;
  return { id: Number(id), query, source: Number(source) };
}

/** Finds which session the document of a buffer is of, and the id of the buffer. */
function parseBufferName(documentName: string): BufferKey | undefined {
  const [, id, buffer] = /^session-([1-9]\d*):(buffer-\w+)$/.exec(documentName) ?? [];
  return id === undefined || buffer === undefined ? undefined : { id: Number(id), buffer };
}

function describeTaken(path: string) {
  return `There is already something with the name '${basename(path)}'`;
}

/** Whether something is in a place, which is its own or that of a directory that it is in. Both are names or paths. */
function isInPlace(name: string, place: string) {
  return name === place || name.startsWith(`${place}/`);
}

/** Also for a link that leads nowhere. */
async function exists(path: string) {
  return lstat(path).then(
    () => true,
    () => false,
  );
}

/** The names that a copy can have, from the one that it should have: "a.ts", "a copy.ts", "a copy 2.ts" and so on. */
function* listCopyNames(name: string, isDirectory: boolean) {
  yield name;
  const { name: start, ext } = isDirectory ? { name, ext: "" } : parse(name);
  // A copy of a copy gets the next number.
  const copyName = `${start.replace(/ copy( \d+)?$/, "")} copy`;
  yield copyName + ext;
  for (let number = 2; ; number++) yield `${copyName} ${number}${ext}`;
}

/** Browsers let any site open a WebSocket to any server, and only tell the server which one it is. */
export function isSameOrigin({ headers }: Request) {
  const origin = headers.get("origin");
  if (origin === null) return true;
  const expected = getExpectedOrigin();
  return expected === undefined ? URL.parse(origin)?.host === headers.get("host") : origin === expected;
}

/**
 * The address that browsers have for the server, from ORIGIN. That is for a proxy that does not pass on the host.
 * Throws if it is not one, such as when it has no "https://".
 */
export function getExpectedOrigin() {
  const { ORIGIN } = process.env;
  if (!ORIGIN) return;
  const url = URL.parse(ORIGIN);
  if (url?.protocol !== "http:" && url?.protocol !== "https:")
    throw new Error(`ORIGIN has to be like https://example.com, not "${ORIGIN}"`);
  return url.origin;
}
