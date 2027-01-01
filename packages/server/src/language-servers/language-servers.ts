import type { Database } from "bun:sqlite";
import { realpathSync } from "node:fs";
import { join, relative } from "node:path";
import { isDeepStrictEqual } from "node:util";
import type { Doc } from "yjs";
import { anyFile, filesIn } from "../file-access.ts";
import type { FileLanguage, openFileLanguages } from "../file-languages.ts";
import { getConfigDirectory } from "../preferences.ts";
import { getServerCommand, SandboxError } from "../sandbox/bubblewrap.ts";
import { isInside } from "../sandbox/paths.ts";
import type { openSandboxes } from "../sandbox/sandboxes.ts";
import { isWorktreePath } from "../shared-file.ts";
import { toFileProblem } from "./answers.ts";
import { type BundleName, getBundleDirectory, openBundle } from "./bundle.ts";
import { type FileChange, type LanguageClient, toPath } from "./client.ts";
import { findServerLanguage, isInFamily, toFamily } from "./languages.ts";
import { findCrate, findToolchain } from "./rust.ts";
import { LanguageServer, type Launch } from "./server.ts";
import { FollowedText } from "./shared-text.ts";
import { watchTree } from "./tree-watcher.ts";
import type { FileProblems, FileReference, LanguageServerId, LanguageServerStatus } from "./types.ts";
import { findTypeScript } from "./typescript.ts";

/** In milliseconds. A server stays for this long after its last file has closed. */
const IDLE_DELAY = 5 * 60 * 1000;
/** What there is to say about a file with more problems than this does not get better with the others. */
const MAX_PROBLEMS = 1000;
/** In milliseconds. A window can ask something about a file while it still opens that. */
const OPEN_TIMEOUT = 5000;
/** How many files outside of the worktree a server has open at most. */
const MAX_EXTERNAL = 8;

/** A file that a window has open, with the text that all of them share. */
export interface WatchedFile {
  /** From the worktree, and the whole one. */
  path: string;
  file: string;
  text: FollowedText;
  server: LanguageServer | undefined;
}

interface FileEntry extends WatchedFile {
  /** As the server calls it. */
  language: string | undefined;
  /** Changes each time that the server for it is looked up. */
  turn: number;
  /** Done once that is known. */
  assigned: Promise<void>;
  onProblems: (problems: FileProblems) => void;
  problems: FileProblems;
}

interface SessionEntry {
  id: number;
  worktree: string;
  /** The same without links, which is how a server can know it. */
  root: string;
  files: Map<string, FileEntry>;
  servers: Map<LanguageServerId, LanguageServer>;
  idleTimers: Map<LanguageServerId, Timer>;
  /** The files outside of the worktree that a server has open, the last one at the end. */
  external: Map<string, LanguageServer>;
  languages: readonly FileLanguage[];
  tree: ReturnType<typeof watchTree> | undefined;
  stopWatching: () => void;
}

interface Watcher {
  sessionId: number;
  onChange: (servers: readonly LanguageServerStatus[]) => void;
}

const NO_PROBLEMS: FileProblems = { languageServer: null, problems: [] };

/**
 * Keeps the language servers of the sessions. Each session has its own, as it has files of its own, and all windows that
 * have it open share them. A server starts with the first open file in one of its languages. If the session has a
 * sandbox, it runs in there. The directory is where the server keeps its files.
 */
export function openLanguageServers(
  db: Database,
  sandboxes: ReturnType<typeof openSandboxes>,
  languages: ReturnType<typeof openFileLanguages>,
  directory = getConfigDirectory(),
  idleDelay = IDLE_DELAY,
) {
  const findSession = db.query<{ worktree: string }, [{ id: number }]>(
    "SELECT worktree FROM sessions WHERE id = $id",
  );
  const findToolchainPath = db.query<{ path: string }, []>(
    "SELECT value AS path FROM preferences WHERE key = 'rust.toolchain'",
  );
  const bundle = openBundle(getBundleDirectory(directory));
  const sessions = new Map<number, SessionEntry>();
  const watchers = new Set<Watcher>();
  /** For those who wait until a window has opened some file. */
  const opening = new Set<() => void>();

  const listStatus = (id: number) =>
    [...(sessions.get(id)?.servers.values() ?? [])].map(({ status }) => status);
  const tell = (id: number) => {
    const servers = listStatus(id);
    for (const watcher of watchers) if (watcher.sessionId === id) watcher.onChange(servers);
  };

  const getAccess = ({ id, worktree }: Pick<SessionEntry, "id" | "worktree">) =>
    sandboxes.has(id) ? filesIn(worktree) : anyFile;

  /** Finds out how to start a server. The path is that of the file that it starts for. */
  const prepare = async (
    session: SessionEntry,
    id: LanguageServerId,
    path: string,
    signal: AbortSignal,
  ): Promise<Launch | undefined> => {
    // Its sandbox can stop, and the server with it, before the rest of the session does.
    if (!findSession.get({ id: session.id })) throw new SandboxError("This session is closed");
    const start = sandboxes.getServiceStart(session.id);
    // Not in the worktree, where some would load files that are for the project.
    const cwd = "/";
    const findProgram = async (name: BundleName, program: string) => join(await bundle.find(name), program);
    if (id === "typescript-7") {
      const command = [await findProgram(id, "lib/tsc"), "--lsp", "--stdio"];
      return { start: () => start(command, { cwd }) };
    }
    if (id === "ty") {
      const command = [await findProgram(id, "ty"), "server"];
      return { start: () => start(command, { cwd }) };
    }
    if (id === "rust-analyzer") {
      const program = await findProgram(id, "rust-analyzer");
      const crate = await findCrate(session.worktree, path, getAccess(session));
      const toolchain = await findToolchain(start, crate, findToolchainPath.get()?.path ?? "", signal);
      if (!toolchain) return;
      const { variables, hasSource } = toolchain;
      return {
        start: () => start([program], { cwd, variables }),
        initializationOptions: {},
        ...(!hasSource && { missing: "rust-src" as const }),
      };
    }
    const [script, tsserver] = await Promise.all([
      findProgram("typescript-language-server", "lib/cli.mjs"),
      findProgram(id, "lib/tsserver.js"),
    ]);
    const [executable = process.execPath] = getServerCommand(sandboxes.has(session.id));
    return {
      // The executable of the server runs scripts with this, and so does each process that the script starts.
      start: () => start([executable, script, "--stdio"], { cwd, variables: { BUN_BE_BUN: "1" } }),
      initializationOptions: {
        tsserver: { path: tsserver },
        disableAutomaticTypingAcquisition: true,
        preferences: { includeCompletionsForModuleExports: true },
      },
    };
  };

  /** Tells the windows what is wrong with a file, if they do not know that yet. */
  const tellProblems = (session: SessionEntry, entry: FileEntry) => {
    const { server, file, text } = entry;
    // Without what the setup command installs, every import would be an error.
    const isHeldBack = sandboxes.needsSetup(session.id);
    const findings = isHeldBack ? [] : (server?.client?.getFindings(file) ?? []);
    const toReference = (uri: string) => findReference(session, uri);
    // There can be two ways to ask a server, which both have the same to say.
    const found = new Map(
      findings
        .flatMap(({ version, items }) => items.map((item) => ({ version, item })))
        .slice(0, MAX_PROBLEMS)
        .flatMap(({ version, item }) => toFileProblem(item, text, version, toReference) ?? [])
        .map((problem) => [JSON.stringify(problem), problem]),
    );
    const now: FileProblems = { languageServer: server?.id ?? null, problems: [...found.values()] };
    if (isDeepStrictEqual(now, entry.problems)) return;
    entry.problems = now;
    entry.onProblems(now);
  };

  const addServer = (session: SessionEntry, id: LanguageServerId, path: string) => {
    const server = new LanguageServer(id, {
      root: session.worktree,
      prepare: (signal) => prepare(session, id, path, signal),
      onStatus: () => {
        tell(session.id);
        for (const entry of session.files.values()) if (entry.server?.id === id) tellProblems(session, entry);
      },
      onFindings: (file) => {
        const entry = session.files.get(relative(session.worktree, file));
        if (entry) tellProblems(session, entry);
      },
    });
    session.servers.set(id, server);
    tell(session.id);
    return server;
  };
  /** Gives a server some time without files, and then stops it. */
  const stopLater = (session: SessionEntry, server: LanguageServer) => {
    clearTimeout(session.idleTimers.get(server.id));
    if ([...session.files.values()].some((entry) => entry.server === server)) return;
    const timer = setTimeout(async () => {
      if (session.servers.get(server.id) === server) session.servers.delete(server.id);
      session.idleTimers.delete(server.id);
      for (const [file, owner] of session.external) if (owner === server) session.external.delete(file);
      if (session.servers.size === 0) {
        session.tree?.stop();
        session.tree = undefined;
      }
      tell(session.id);
      prune(session);
      await server.stop();
    }, idleDelay);
    timer.unref();
    session.idleTimers.set(server.id, timer);
  };
  /** Forgets a session that has nothing left. */
  const prune = (session: SessionEntry) => {
    if (session.files.size > 0 || session.servers.size > 0) return;
    if (sessions.get(session.id) === session) sessions.delete(session.id);
    session.stopWatching();
  };

  const findServerId = async (session: SessionEntry, language: string, path: string) => {
    const family = toFamily(language);
    if (family === "python") return "ty";
    if (family === "rust") return "rust-analyzer";
    return findTypeScript(session.worktree, path, getAccess(session));
  };
  /** Gives a file the server for its language, which can be another one now. */
  const assign = (session: SessionEntry, entry: FileEntry) => {
    entry.assigned = findServer(session, entry);
  };
  const findServer = async (session: SessionEntry, entry: FileEntry) => {
    const turn = ++entry.turn;
    const { path, file, text } = entry;
    const picked = session.languages.find((other) => other.path === path)?.language;
    const language = findServerLanguage(path, picked);
    const id = language === undefined ? undefined : await findServerId(session, language, path);
    if (entry.turn !== turn || session.files.get(path) !== entry) return;
    const before = entry.server;
    const isSame = before?.id === id && entry.language === language;
    if (isSame) return;
    before?.close(file);
    entry.language = language;
    entry.server = id && (session.servers.get(id) ?? addServer(session, id, path));
    if (before && before !== entry.server) stopLater(session, before);
    if (entry.server && language !== undefined) {
      clearTimeout(session.idleTimers.get(entry.server.id));
      session.external.delete(file);
      entry.server.open(file, { language, source: text, isChecked: true });
      session.tree ??= watchTree(session.worktree, (changes) => handleChanges(session, changes));
    }
    tellProblems(session, entry);
  };
  const assignAll = (session: SessionEntry) => {
    for (const entry of session.files.values()) assign(session, entry);
  };

  const handleChanges = (session: SessionEntry, changes: readonly FileChange[]) => {
    for (const server of session.servers.values()) server.reportChanges(changes);
    // There can be another version of TypeScript now.
    const isManifest = ({ path }: FileChange) =>
      path.endsWith("/package.json") &&
      (!path.includes("/node_modules/") || path.endsWith("/node_modules/typescript/package.json"));
    if (changes.some(isManifest)) assignAll(session);
  };

  const openSession = (id: number, worktree: string) => {
    const existing = sessions.get(id);
    if (existing) return existing;
    const languageWatcher = languages.watch(id, (now) => {
      session.languages = now;
      assignAll(session);
    });
    const sandboxWatcher = sandboxes.watch(id, (sandbox) => {
      if (sandbox?.error === undefined) {
        for (const server of session.servers.values()) if (server.needsSandbox) void server.restart();
      }
      // The setup can be done by now.
      for (const entry of session.files.values()) tellProblems(session, entry);
    });
    const session: SessionEntry = {
      id,
      worktree,
      root: resolveLinks(worktree),
      files: new Map(),
      servers: new Map(),
      idleTimers: new Map(),
      external: new Map(),
      languages: languageWatcher.current(),
      tree: undefined,
      stopWatching: () => {
        languageWatcher.stop();
        sandboxWatcher.stop();
        session.tree?.stop();
        for (const timer of session.idleTimers.values()) clearTimeout(timer);
      },
    };
    sessions.set(id, session);
    return session;
  };
  const stopSession = async (session: SessionEntry) => {
    sessions.delete(session.id);
    session.stopWatching();
    for (const { text } of session.files.values()) text.stop();
    session.files.clear();
    await Promise.all([...session.servers.values()].map((server) => server.stop()));
  };

  return {
    /**
     * Follows a file for as long as a window has it open, and calls back with what is wrong with it each time that this
     * changes. The path is from the worktree.
     */
    openFile: (id: number, path: string, doc: Doc, onProblems: FileEntry["onProblems"]) => {
      const worktree = findSession.get({ id })?.worktree;
      if (worktree === undefined) return;
      const session = openSession(id, worktree);
      const file = join(worktree, path);
      const entry: FileEntry = {
        path,
        file,
        text: new FollowedText(doc, (changes) => entry.server?.change(file, changes)),
        language: undefined,
        server: undefined,
        turn: 0,
        assigned: Promise.resolve(),
        onProblems,
        problems: NO_PROBLEMS,
      };
      // There can be another document for it, before the one that it had is gone.
      const before = session.files.get(path);
      before?.text.stop();
      before?.server?.close(file);
      session.files.set(path, entry);
      assign(session, entry);
      for (const check of opening) check();
      return {
        current: () => entry.problems,
        /** For when the text is in the file now. */
        save: () => entry.server?.save(file),
        stop: () => {
          entry.text.stop();
          // There can be another document for the file by now.
          if (session.files.get(path) !== entry) return;
          session.files.delete(path);
          const { server } = entry;
          server?.close(file);
          if (server) stopLater(session, server);
          else prune(session);
        },
      };
    },
    /** Calls back with the servers of a session each time that something about them changes. */
    watch: (sessionId: number, onChange: Watcher["onChange"]) => {
      const watcher: Watcher = { sessionId, onChange };
      watchers.add(watcher);
      return { current: () => listStatus(sessionId), stop: () => void watchers.delete(watcher) };
    },
    /** Finds a file that a window has open. */
    findFile: (id: number, path: string): WatchedFile | undefined => sessions.get(id)?.files.get(path),
    /** The same, but waits if it is about to open, and until it is known which server it has. */
    waitForFile: async (id: number, path: string, signal: AbortSignal): Promise<WatchedFile | undefined> => {
      const limit = AbortSignal.any([signal, AbortSignal.timeout(OPEN_TIMEOUT)]);
      const find = () => sessions.get(id)?.files.get(path);
      if (!find()) {
        const { promise, resolve } = Promise.withResolvers<void>();
        const check = () => {
          if (find() || limit.aborted) resolve();
        };
        opening.add(check);
        limit.addEventListener("abort", check);
        await promise;
        opening.delete(check);
        limit.removeEventListener("abort", check);
      }
      const entry = find();
      await entry?.assigned;
      return entry;
    },
    /** The files of a session that windows have open. */
    listFiles: (id: number): readonly WatchedFile[] => [...(sessions.get(id)?.files.values() ?? [])],
    /**
     * Has a server open a file outside of the worktree, which a window shows. Returns what talks with the server, or
     * undefined if there is none that has to do with it.
     */
    openExternal: (id: number, file: string, text: string): LanguageClient | undefined => {
      const session = sessions.get(id);
      const language = findServerLanguage(file);
      if (!session || language === undefined) return;
      const family = toFamily(language);
      const candidates = [...session.servers.values()].filter((server) => isInFamily(server.id, family));
      // Each version of TypeScript has files of its own.
      const server =
        session.external.get(file) ??
        candidates.find((server) => file.includes(`/${server.id}.`)) ??
        candidates[0];
      if (!server?.client) return;
      const isOpen = session.external.delete(file);
      session.external.set(file, server);
      if (!isOpen) server.open(file, { language, source: { text, version: 1 }, isChecked: false });
      for (const [other, owner] of session.external) {
        if (session.external.size <= MAX_EXTERNAL) break;
        session.external.delete(other);
        owner.close(other);
      }
      return server.client;
    },
    /** Finds the file that an address of a language server is for, as the windows know it. */
    toReference: (id: number, uri: string) => {
      const session = sessions.get(id);
      return session && findReference(session, uri);
    },
    hasSession: (id: number) => findSession.get({ id }) !== null,
    /** Starts a server again, such as after the user has installed what was missing. */
    restart: async (id: number, server: LanguageServerId) => {
      const found = sessions.get(id)?.servers.get(server);
      void found?.restart();
      return found !== undefined;
    },
    /** For when the user has picked another toolchain for Rust. */
    restartRust: () => {
      for (const { servers } of sessions.values()) void servers.get("rust-analyzer")?.restart();
    },
    /** Stops those of sessions that are gone. */
    prune: async () => {
      const gone = [...sessions.values()].filter(({ id }) => !findSession.get({ id }));
      await Promise.all(gone.map(stopSession));
    },
    /** For when the server stops. */
    stop: async () => {
      watchers.clear();
      await Promise.all([...sessions.values()].map(stopSession));
    },
  };
}

function findReference({ worktree, root }: SessionEntry, uri: string): FileReference | undefined {
  const file = toPath(uri);
  if (file === undefined) return;
  const base = [worktree, root].find((directory) => file !== directory && isInside(file, directory));
  const path = base === undefined ? undefined : relative(base, file);
  return path !== undefined && isWorktreePath(path) ? { path } : { external: file };
}

function resolveLinks(path: string) {
  try {
    return realpathSync(path);
  } catch {
    return path;
  }
}
