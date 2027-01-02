import type { Database } from "bun:sqlite";
import { existsSync } from "node:fs";
import { basename, isAbsolute, relative, resolve } from "node:path";
import { Elysia, t } from "elysia";
import { findMysql, mysql } from "./databases/mysql.ts";
import { findPostgres, postgres } from "./databases/postgres.ts";
import { findRedis, redis } from "./databases/redis.ts";
import { findSqliteFile, type SqliteOptions, sqlite } from "./databases/sqlite.ts";
import { DatabaseError, type DatabaseKind, type Driver } from "./databases/types.ts";
import { toSessionId } from "./documents.ts";
import { SandboxError } from "./sandbox/bubblewrap.ts";
import type { openSandboxes } from "./sandbox/sandboxes.ts";

/** A database that the sessions of a workspace can query. */
export interface DataSource {
  /** No other has the same one, also not after this is gone. */
  id: number;
  kind: DatabaseKind;
  /** Any text. Two of them can have the same name. */
  name: string;
  /** Where the database is. For a file that each session has in its own worktree, this is the path from there. */
  location: string;
  /** Another number each time that a query has changed the schema. */
  revision: number;
  /** Whether it is MariaDB, if it is for MySQL. This is not known until something has read the schema. */
  isMariaDb?: true;
}

interface DataSourceRow {
  id: number;
  workspaceId: number;
  kind: DatabaseKind;
  name: string;
  options: string;
  isMariaDb: number;
}

/** What it takes to open a data source for one of the sessions. */
interface Connection {
  workspaceId: number;
  kind: DatabaseKind;
  options: string;
  worktree: string;
}

interface Watcher {
  workspaceId: number | undefined;
  onChange: (sources: readonly DataSource[]) => void;
}

// The options come from the database, where each kind only has its own.
// biome-ignore lint/suspicious/noExplicitAny: This is where they get their type.
const DRIVERS: Record<DatabaseKind, Driver<any>> = { sqlite, postgres, mysql, redis };

/** The kinds that are on a server, which a URL is for. */
type ServerKind = Exclude<DatabaseKind, "sqlite">;

const FINDERS = { postgres: findPostgres, mysql: findMysql, redis: findRedis };

const SELECT = `SELECT id, workspace_id AS workspaceId, kind, name, options, is_mariadb AS isMariaDb
  FROM data_sources`;

/**
 * Keeps the databases that were added to the workspaces, and asks them for what is in them. For a session with a sandbox,
 * that happens in there, so it only has the databases that its own programs have too.
 */
export function openDataSources(db: Database, sandboxes: ReturnType<typeof openSandboxes>) {
  const list = db.query<DataSourceRow, [{ workspaceId: number }]>(
    `${SELECT} WHERE workspace_id = $workspaceId ORDER BY id`,
  );
  const find = db.query<DataSourceRow, [{ id: number }]>(`${SELECT} WHERE id = $id`);
  const findConnection = db.query<Connection, [{ id: number; sessionId: number }]>(
    `SELECT workspace_id AS workspaceId, kind, options, worktree
     FROM data_sources JOIN sessions USING (workspace_id)
     WHERE data_sources.id = $id AND sessions.id = $sessionId`,
  );
  const findSession = db.query<{ workspaceId: number; worktree: string }, [{ sessionId: number }]>(
    "SELECT workspace_id AS workspaceId, worktree FROM sessions WHERE id = $sessionId",
  );
  const listWorktrees = db.query<{ worktree: string }, [{ workspaceId: number }]>(
    "SELECT worktree FROM sessions WHERE workspace_id = $workspaceId",
  );
  // One that is there already stays as it is, with its name.
  const insert = db.query<
    { id: number },
    [{ workspaceId: number; kind: DatabaseKind; name: string; options: string }]
  >(
    `INSERT INTO data_sources (workspace_id, kind, name, options) SELECT id, $kind, $name, $options
     FROM workspaces WHERE id = $workspaceId
     ON CONFLICT (workspace_id, kind, options) DO UPDATE SET name = name RETURNING id`,
  );
  const rename = db.query<null, [{ id: number; name: string }]>(
    "UPDATE data_sources SET name = $name WHERE id = $id",
  );
  // If there is one for the new place already, that one is right.
  const setOptions = db.query<null, [{ id: number; name: string; options: string }]>(
    "UPDATE OR IGNORE data_sources SET name = $name, options = $options WHERE id = $id",
  );
  const setMariaDb = db.query<null, [{ id: number; isMariaDb: number }]>(
    "UPDATE data_sources SET is_mariadb = $isMariaDb WHERE id = $id AND is_mariadb <> $isMariaDb",
  );
  const remove = db.query<null, [{ id: number }]>("DELETE FROM data_sources WHERE id = $id");

  const watchers = new Set<Watcher>();
  /** By the ids of the data sources. One without has 0. */
  const revisions = new Map<number, number>();
  const stopping = new AbortController();

  const toDataSource = ({ id, kind, name, options, isMariaDb }: DataSourceRow): DataSource => ({
    id,
    kind,
    name,
    location: DRIVERS[kind].describe(JSON.parse(options)),
    revision: revisions.get(id) ?? 0,
    ...(isMariaDb === 1 && { isMariaDb: true }),
  });
  const getPlace = (sessionId: number, worktree: string) => ({
    worktree,
    run: sandboxes.getRun(sessionId),
    isSandboxed: sandboxes.has(sessionId),
  });
  const listAll = (workspaceId: number) => list.all({ workspaceId }).map(toDataSource);
  const get = (id: number) => {
    const row = find.get({ id });
    return row ? toDataSource(row) : undefined;
  };
  const addRevision = (id: number) => void revisions.set(id, (revisions.get(id) ?? 0) + 1);
  const tellSessions = (workspaceId: number) => {
    const sources = listAll(workspaceId);
    for (const watcher of watchers) if (watcher.workspaceId === workspaceId) watcher.onChange(sources);
  };

  return {
    /** Calls back with the data sources that a session has each time that something about them changes. */
    watch: (sessionId: number, onChange: Watcher["onChange"]) => {
      const workspaceId = findSession.get({ sessionId })?.workspaceId;
      const watcher: Watcher = { workspaceId, onChange };
      watchers.add(watcher);
      return {
        current: () => (workspaceId === undefined ? [] : listAll(workspaceId)),
        stop: () => void watchers.delete(watcher),
      };
    },
    /**
     * Adds an SQLite database to the workspace of a session by the path of its file, or finds the one that has it. Returns
     * undefined if there is no such session. Throws a DatabaseError if there is no database.
     */
    addSqlite: async (sessionId: number, path: string) => {
      const session = findSession.get({ sessionId });
      if (!session) return;
      const options = await findSqliteFile(path, getPlace(sessionId, session.worktree));
      const { workspaceId } = session;
      const row = { workspaceId, kind: "sqlite", name: sqlite.name(options) } as const;
      const id = insert.get({ ...row, options: JSON.stringify(options) })?.id;
      if (id === undefined) return;
      tellSessions(workspaceId);
      return get(id);
    },
    /**
     * Does the same for a database on a server by its URL, which has the password. If there is one for the same user of the
     * same database, that gets what else is in the URL.
     */
    addServer: async (sessionId: number, kind: ServerKind, url: string) => {
      const session = findSession.get({ sessionId });
      if (!session) return;
      const options = await FINDERS[kind](url, getPlace(sessionId, session.worktree));
      const { workspaceId } = session;
      const row = { workspaceId, kind, name: DRIVERS[kind].name(options) };
      const json = JSON.stringify(options);
      const location = DRIVERS[kind].describe(options);
      const known = listAll(workspaceId).find(
        (source) => source.kind === kind && source.location === location,
      );
      if (known) {
        setOptions.run({ id: known.id, name: known.name, options: json });
        // It could be that nobody could read it before.
        addRevision(known.id);
      }
      const id = known?.id ?? insert.get({ ...row, options: json })?.id;
      if (id === undefined) return;
      tellSessions(workspaceId);
      return get(id);
    },
    rename: (id: number, name: string) => {
      const workspaceId = find.get({ id })?.workspaceId;
      if (workspaceId === undefined) return;
      rename.run({ id, name });
      tellSessions(workspaceId);
      return get(id);
    },
    /**
     * For when a file or directory in the worktree of a session has another path now, both as absolute ones. A data source
     * goes along with its file, and gets the new name of that if it has the old one. It stays while another session still
     * has a file of its own in the old place.
     */
    moveFiles: (sessionId: number, from: string, to: string) => {
      const session = findSession.get({ sessionId });
      if (!session) return;
      const { workspaceId, worktree } = session;
      const worktrees = listWorktrees.all({ workspaceId }).map((other) => other.worktree);
      const moved = list.all({ workspaceId }).filter(({ id, kind, name, options }) => {
        if (kind !== "sqlite") return false;
        const { file }: SqliteOptions = JSON.parse(options);
        const path = resolve(worktree, file);
        if (path !== from && !path.startsWith(`${from}/`)) return false;
        if (worktrees.some((other) => existsSync(resolve(other, file)))) return false;
        const newPath = to + path.slice(from.length);
        const newOptions: SqliteOptions = { file: isAbsolute(file) ? newPath : relative(worktree, newPath) };
        const newName = name === basename(file) ? basename(newPath) : name;
        setOptions.run({ id, name: newName, options: JSON.stringify(newOptions) });
        return true;
      });
      if (moved.length > 0) tellSessions(workspaceId);
    },
    /** The database itself is left alone. It does not matter if this is gone already. */
    remove: (id: number) => {
      const workspaceId = find.get({ id })?.workspaceId;
      remove.run({ id });
      revisions.delete(id);
      if (workspaceId !== undefined) tellSessions(workspaceId);
    },
    /** Reads it as a session has it. Returns undefined if the session has no such data source. */
    readSchema: async (id: number, sessionId: number, signal: AbortSignal) => {
      const found = findConnection.get({ id, sessionId });
      if (!found) return;
      const { workspaceId, kind, options, worktree } = found;
      const schema = await DRIVERS[kind].readSchema(
        JSON.parse(options),
        getPlace(sessionId, worktree),
        AbortSignal.any([signal, stopping.signal]),
      );
      const { changes } = setMariaDb.run({ id, isMariaDb: schema.isMariaDb ? 1 : 0 });
      if (changes > 0) tellSessions(workspaceId);
      return schema;
    },
    /** Does the same for a query. */
    query: async (id: number, sessionId: number, text: string, signal: AbortSignal) => {
      const found = findConnection.get({ id, sessionId });
      if (!found) return;
      const { workspaceId, kind, options, worktree } = found;
      const { isSchemaChanged, ...result } = await DRIVERS[kind].query(
        JSON.parse(options),
        getPlace(sessionId, worktree),
        text,
        AbortSignal.any([signal, stopping.signal]),
      );
      if (isSchemaChanged) {
        // Another session can have the same database.
        addRevision(id);
        tellSessions(workspaceId);
      }
      return result;
    },
    /** Ends what still runs. */
    stop: () => stopping.abort(),
  };
}

/**
 * The API for the data sources, under /data-sources. A session is given by the name of its document. Those that have a
 * session of the workspace open hear of every change.
 */
export function createDataSourcesApi(dataSources: ReturnType<typeof openDataSources>) {
  const params = t.Object({ id: t.Number() });
  const session = t.String();
  return (
    new Elysia({ prefix: "/data-sources" })
      .post(
        "/",
        async ({ body, request, server, status }) => {
          // Another computer can take a while to answer.
          server?.timeout(request, 0);
          const sessionId = toSessionId(body.session);
          if (!sessionId) return status(404, { error: "Not found" });
          try {
            const added = await (body.kind === "sqlite"
              ? dataSources.addSqlite(sessionId, body.path.trim())
              : dataSources.addServer(sessionId, body.kind, body.url.trim()));
            return added ?? status(404, { error: "Not found" });
          } catch (error) {
            return status(409, { error: toMessage(error) });
          }
        },
        {
          body: t.Union([
            t.Object({ session, kind: t.Literal("sqlite"), path: t.String() }),
            t.Object({
              session,
              kind: t.Union([t.Literal("postgres"), t.Literal("mysql"), t.Literal("redis")]),
              url: t.String(),
            }),
          ]),
        },
      )
      .patch(
        "/:id",
        ({ params: { id }, body, status }) => {
          const name = body.name.trim();
          if (!name) return status(400, { error: "Enter a name" });
          return dataSources.rename(id, name) ?? status(404, { error: "Not found" });
        },
        { params, body: t.Object({ name: t.String() }) },
      )
      .delete(
        "/:id",
        ({ params: { id } }) => {
          dataSources.remove(id);
          return { id };
        },
        { params },
      )
      .get(
        "/:id/schema",
        async ({ params: { id }, query: { session }, request, server, status }) => {
          server?.timeout(request, 0);
          const sessionId = toSessionId(session);
          try {
            const schema = sessionId && (await dataSources.readSchema(id, sessionId, request.signal));
            return schema || status(404, { error: "Not found" });
          } catch (error) {
            const isUnavailable = error instanceof DatabaseError && error.isUnavailable;
            return status(409, { error: toMessage(error), ...(isUnavailable && { isUnavailable }) });
          }
        },
        { params, query: t.Object({ session }) },
      )
      // It stops when the one that asked for it is gone.
      .post(
        "/:id/query",
        async ({ params: { id }, body, request, server, status }) => {
          // It can take longer than anything else that the server does.
          server?.timeout(request, 0);
          const sessionId = toSessionId(body.session);
          try {
            const result = sessionId && (await dataSources.query(id, sessionId, body.text, request.signal));
            return result || status(404, { error: "Not found" });
          } catch (error) {
            return status(409, { error: toMessage(error) });
          }
        },
        { params, body: t.Object({ session, text: t.String() }) },
      )
  );
}

function toMessage(error: unknown) {
  if (error instanceof DatabaseError || error instanceof SandboxError) return error.message;
  if (error instanceof Error && error.name === "AbortError") return "The query was stopped";
  console.error(error);
  return "The server could not use this database";
}
