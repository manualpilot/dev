import { Database } from "bun:sqlite";
import { afterAll, afterEach, beforeAll, beforeEach, describe, expect, test } from "bun:test";
import { mkdirSync, rmSync, writeFileSync } from "node:fs";
import { homedir } from "node:os";
import { join, relative } from "node:path";
import { treaty } from "@elysiajs/eden";
import { HocuspocusProvider } from "@hocuspocus/provider";
import type { Api } from "./api.ts";
import type { DataSource } from "./data-sources.ts";
import { openDatabase } from "./database.ts";
import { mysql } from "./databases/mysql.ts";
import { postgres } from "./databases/postgres.ts";
import { redis } from "./databases/redis.ts";
import type { SessionStatus } from "./documents.ts";
import { FILE_TEXT, FILLED_IN } from "./file-text.ts";
import { TABS } from "./tabs.ts";
import { createOpenApp } from "./test-app.ts";
import { createMysql, hasMysql, MYSQL_SERVERS } from "./test-mysql.ts";
import { createPostgres, hasPostgres } from "./test-postgres.ts";
import { createRedis, hasRedis } from "./test-redis.ts";
import { createTemporaryDirectory } from "./test-repository.ts";

const describePostgres = hasPostgres ? describe : describe.skip;
const describeMysql = hasMysql ? describe : describe.skip;
const describeRedis = hasRedis ? describe : describe.skip;

const ENDLESS = "WITH RECURSIVE n (i) AS (SELECT 1 UNION ALL SELECT i + 1 FROM n) SELECT max(i) FROM n";

let directory: string;
/** That of session 1. Session 2 is in the same workspace, and session 3 is in another. */
let worktree: string;
let otherWorktree: string;
let db: Database;
let app: ReturnType<typeof createOpenApp>;
let api: ReturnType<typeof treaty<Api>>["api"];
let providers: HocuspocusProvider[];

function start() {
  app = createOpenApp(db);
  app.listen(0);
  api = treaty<Api>(`http://localhost:${app.server?.port}`).api;
  providers = [];
}

async function stop() {
  for (const provider of providers) provider.destroy();
  await app.stop(true);
}

beforeEach(() => {
  directory = createTemporaryDirectory();
  worktree = join(directory, "worktree");
  otherWorktree = join(directory, "other-worktree");
  for (const path of [worktree, otherWorktree]) mkdirSync(join(path, "data"), { recursive: true });
  db = openDatabase(":memory:");
  for (const name of ["one", "two"])
    db.run("INSERT INTO workspaces (name, directory, last_opened_at, sandbox) VALUES (?, '/', 0, 0)", [name]);
  const sessions = [
    [1, worktree],
    [1, otherWorktree],
    [2, worktree],
  ] as const;
  for (const session of sessions)
    db.run("INSERT INTO sessions (workspace_id, name, worktree) VALUES (?, 'main', ?)", [...session]);
  createSqlite(join(worktree, "data", "app.db"), "Ada", "Grace");
  start();
});

afterEach(async () => {
  await stop();
  rmSync(directory, { recursive: true });
});

function createSqlite(file: string, ...names: string[]) {
  const created = new Database(file);
  created.run("CREATE TABLE users (id INTEGER PRIMARY KEY, name TEXT)");
  for (const name of names) created.run("INSERT INTO users (name) VALUES (?)", [name]);
  created.close();
}

function add(path: string, session = "session-1") {
  return api["data-sources"].post({ session, kind: "sqlite", path });
}

async function addApp() {
  const { data } = await add("data/app.db");
  if (!data) throw new Error("it was not added");
  return data;
}

function readSchema(id: number, session = "session-1") {
  return api["data-sources"]({ id }).schema.get({ query: { session } });
}

function query(id: number, text: string, session = "session-1") {
  return api["data-sources"]({ id }).query.post({ session, text });
}

async function until(check: () => boolean) {
  const end = Date.now() + 3000;
  while (!check()) {
    if (Date.now() > end) throw new Error("it did not happen in time");
    await Bun.sleep(5);
  }
}

/** Opens a document as a browser would, and puts together what it gets to know about it. */
async function open(name: string, token = "") {
  let status: Partial<SessionStatus> = {};
  const provider = new HocuspocusProvider({
    url: `ws://localhost:${app.server?.port}/api/documents`,
    name,
    token,
    onStateless: ({ payload }) => {
      status = { ...status, ...JSON.parse(payload) };
    },
  });
  providers.push(provider);
  await until(() => provider.isSynced);
  return { provider, document: provider.document, sources: () => status.dataSources };
}

/** Whether the server lets a browser have a document. */
async function isAllowed(name: string, token = "") {
  const answer = Promise.withResolvers<boolean>();
  const provider = new HocuspocusProvider({
    url: `ws://localhost:${app.server?.port}/api/documents`,
    name,
    token,
    onSynced: () => answer.resolve(true),
    onAuthenticationFailed: () => answer.resolve(false),
  });
  providers.push(provider);
  return answer.promise;
}

test("a database in the worktree is added by its path from there, and only once", async () => {
  const { data } = await add(" data/app.db ");
  expect(data).toEqual({ id: 1, kind: "sqlite", name: "app.db", location: "data/app.db", revision: 0 });
  await api["data-sources"]({ id: 1 }).patch({ name: "Mine" });
  expect((await add("./data/../data/app.db")).data).toMatchObject({ id: 1, name: "Mine" });
  // Another workspace has its own.
  const { data: other } = await add("data/app.db", "session-3");
  expect(other).toMatchObject({ name: "app.db" });
  expect((other as DataSource).id).not.toBe(1);
});

test("a database with a full path is the same one for every session, wherever it is", async () => {
  const file = join(directory, "other.db");
  createSqlite(file, "Joan");
  expect((await add(file)).data).toMatchObject({ id: 1, name: "other.db", location: file });
  for (const path of [`~/${relative(homedir(), file)}`, "../other.db"]) {
    expect((await add(path, "session-2")).data).toMatchObject({ id: 1, location: file });
  }
  const inWorktree = join(worktree, "data", "app.db");
  const { data: added } = await add(inWorktree);
  expect(added).toMatchObject({ location: inWorktree });
  for (const session of ["session-1", "session-2"]) {
    const { data } = await query((added as DataSource).id, "SELECT name FROM users", session);
    expect(data?.results).toMatchObject([{ rows: [["Ada"], ["Grace"]] }]);
  }
});

test("the sessions of a workspace have the same data sources, each with the data in its own worktree", async () => {
  const { id } = await addApp();
  const { sources } = await open("session-2");
  expect(sources()).toMatchObject([{ id, name: "app.db", location: "data/app.db" }]);

  const file = join(otherWorktree, "data", "app.db");
  const missing = { status: 409, error: { value: { error: `There is no file '${file}'` } } };
  expect(await readSchema(id, "session-2")).toMatchObject(missing);
  createSqlite(file, "Joan");
  const names = async (session: string) => (await query(id, "SELECT name FROM users", session)).data?.results;
  expect(await names("session-2")).toMatchObject([{ rows: [["Joan"]] }]);
  expect(await names("session-1")).toMatchObject([{ rows: [["Ada"], ["Grace"]] }]);
  await query(id, "CREATE TABLE more (a)", "session-2");
  const tables = async (session: string) => (await readSchema(id, session)).data?.objects[0]?.children;
  expect(await tables("session-2")).toMatchObject([{ name: "more" }, { name: "users" }]);
  expect(await tables("session-1")).toMatchObject([{ name: "users" }]);
});

test("a data source goes along when its file moves, or the directory of that", async () => {
  const { id } = await addApp();
  const { sources } = await open("session-1");
  const move = (from: string, to: string) =>
    api.files.move.post({ name: `session-1/${from}`, to: `session-1/${to}` });
  expect((await move("data", "files")).status).toBe(200);
  await until(() => sources()?.[0]?.location === "files/app.db");
  await move("files/app.db", "files/main.db");
  await until(() => sources()?.[0]?.name === "main.db");
  expect((await readSchema(id)).status).toBe(200);
  // A name that someone has picked stays.
  await api["data-sources"]({ id }).patch({ name: "Mine" });
  await move("files/main.db", "app.db");
  await until(() => sources()?.[0]?.location === "app.db");
  expect(sources()?.[0]?.name).toBe("Mine");

  await add(join(worktree, "app.db"));
  await move("app.db", "last.db");
  await until(() => sources()?.[1]?.location === join(worktree, "last.db"));
  expect(sources()?.[0]?.location).toBe("last.db");
});

test("a data source stays when its file moves in one session, while another still has its own there", async () => {
  await addApp();
  createSqlite(join(otherWorktree, "data", "app.db"), "Joan");
  const { sources } = await open("session-1");
  await api.files.move.post({ name: "session-1/data/app.db", to: "session-1/data/main.db" });
  await add("data/main.db");
  await until(() => sources()?.length === 2);
  expect(sources()).toMatchObject([{ location: "data/app.db" }, { location: "data/main.db" }]);
});

test("only a file with an SQLite database can be added, to a session that there is", async () => {
  writeFileSync(join(worktree, "notes.txt"), "SQLite format is not what this has");
  const errorOf = async (path: string, session?: string) => {
    const { error } = await add(path, session);
    return error?.status === 409 ? error.value.error : error?.status;
  };
  expect(await errorOf(" ")).toBe("Enter a path");
  expect(await errorOf("nope.db")).toBe(`There is no file '${worktree}/nope.db'`);
  expect(await errorOf("data")).toBe(`'${worktree}/data' is not a file`);
  expect(await errorOf("notes.txt")).toBe(`'${worktree}/notes.txt' is not an SQLite database`);
  for (const session of ["session-9", "session-1/data", "layout"]) {
    expect(await errorOf("data/app.db", session)).toBe(404);
  }
});

test("every window has the data sources of its workspace, now and when they change", async () => {
  const { id } = await addApp();
  const windows = [await open("session-1"), await open("session-2")];
  const outside = await open("session-3");
  const isEvery = (...names: string[]) =>
    until(() =>
      windows.every(
        ({ sources }) =>
          sources()
            ?.map(({ name }) => name)
            .join() === names.join(),
      ),
    );
  await isEvery("app.db");

  const other = join(directory, "other.db");
  writeFileSync(other, "");
  await add(other);
  await isEvery("app.db", "other.db");
  expect((await api["data-sources"]({ id }).patch({ name: " Main " })).data).toMatchObject({ name: "Main" });
  await isEvery("Main", "other.db");
  expect((await api["data-sources"]({ id }).patch({ name: " " })).status).toBe(400);
  await api["data-sources"]({ id }).delete();
  await isEvery("other.db");
  expect(outside.sources()).toEqual([]);
});

test("the schema and the rows of a database can be read", async () => {
  const { id } = await addApp();
  const { data: schema } = await readSchema(id);
  expect(schema?.objects).toMatchObject([{ name: "Tables", children: [{ name: "users" }] }]);
  const { data } = await query(id, "SELECT name FROM users");
  expect(data).toEqual({
    results: [{ columns: ["name"], rows: [["Ada"], ["Grace"]], hasMore: false }],
    duration: expect.any(Number),
  });
});

test("a query that changes the schema tells every window, and another one does not", async () => {
  const { id } = await addApp();
  const windows = [await open("session-1"), await open("session-2")];
  await query(id, "INSERT INTO users (name) VALUES ('Joan')");
  for (const { sources } of windows) expect(sources()).toMatchObject([{ revision: 0 }]);
  await query(id, "CREATE TABLE more (a); nope");
  await until(() => windows.every(({ sources }) => sources()?.[0]?.revision === 1));
});

test("a database that cannot be reached is not the same as one that is gone", async () => {
  const options = JSON.stringify({ host: "127.0.0.1", port: 1, user: "ada", database: "app" });
  db.run("INSERT INTO data_sources (workspace_id, kind, name, options) VALUES (1, 'postgres', 'app', ?)", [
    options,
  ]);
  const { status, error } = await readSchema(1);
  expect(status).toBe(409);
  expect(error?.value).toEqual({ error: "Failed to connect to 127.0.0.1:1", isUnavailable: true });
});

test("a database that is gone says so, and one that the session does not have is not found", async () => {
  const { id } = await addApp();
  const file = join(worktree, "data", "app.db");
  rmSync(file);
  for (const { status, error } of [await readSchema(id), await query(id, "SELECT 1")]) {
    expect(status).toBe(409);
    expect(error?.value).toEqual({ error: `There is no file '${file}'` });
  }
  for (const [other, session] of [
    [9, "session-1"],
    [id, "session-3"],
    [id, "session-9"],
    [id, "session-1/data"],
  ] as const) {
    expect((await readSchema(other, session)).status).toBe(404);
    expect((await query(other, "SELECT 1", session)).status).toBe(404);
  }
  const other = api["data-sources"]({ id: 9 });
  expect((await other.patch({ name: "a" })).status).toBe(404);
  expect((await other.delete()).status).toBe(200);
});

/** The processes that run queries of this test, by their working directory. */
function countProcesses() {
  const { stdout } = Bun.spawnSync(["sh", "-c", "ls -l /proc/[0-9]*/cwd 2>/dev/null"]);
  return stdout
    .toString()
    .split("\n")
    .filter((line) => line.endsWith(` -> ${join(worktree, "data")}`)).length;
}

test("a query does not keep the server from others, and ends when nobody waits for it", async () => {
  const { id } = await addApp();
  const waiting = new AbortController();
  const endless = api["data-sources"]({ id }).query.post(
    { session: "session-1", text: ENDLESS },
    { fetch: { signal: waiting.signal } },
  );
  await until(() => countProcesses() === 1);
  expect((await query(id, "SELECT 1")).status).toBe(200);
  waiting.abort();
  await Promise.allSettled([endless]);
  await until(() => countProcesses() === 0);
});

test("a query ends with the server", async () => {
  const { id } = await addApp();
  const endless = query(id, ENDLESS);
  await until(() => countProcesses() === 1);
  await stop();
  await Promise.allSettled([endless]);
  await until(() => countProcesses() === 0);
});

test("the text of a query is the same in every window, and is there after a restart, until its tab closes", async () => {
  const { id } = await addApp();
  const [query, other] = [`query-${id}-a`, `query-${id}-b`];
  const name = `session-1:${query}`;
  const session = await open("session-1");
  const tabs = session.document.getMap(TABS);
  for (const [position, id] of [query, other].entries()) tabs.set(id, { area: "main", position });
  const [one, two] = [await open(name), await open(name)];
  one.document.getText(FILE_TEXT).insert(0, "SELECT 1");
  await until(() => two.document.getText(FILE_TEXT).toString() === "SELECT 1");
  // Another one for the same data source has a text of its own, and so has another session.
  for (const otherName of [`session-1:${other}`, `session-2:${query}`]) {
    expect((await open(otherName)).document.getText(FILE_TEXT).toString()).toBe("");
  }
  await until(() => !one.provider.hasUnsyncedChanges && !session.provider.hasUnsyncedChanges);
  await stop();
  start();
  const again = await open(name);
  expect(again.document.getText(FILE_TEXT).toString()).toBe("SELECT 1");
  expect(await isAllowed(name, query)).toBe(true);

  (await open("session-1")).document.getMap(TABS).delete(query);
  const stored = () => db.query("SELECT session_id, id FROM queries ORDER BY session_id").values();
  await until(() => stored().length === 2);
  expect(stored()).toEqual([
    [1, other],
    [2, query],
  ]);
  // A window that still has it open does not bring it back.
  again.document.getText(FILE_TEXT).insert(0, "late");
  await until(() => !again.provider.hasUnsyncedChanges);
  again.provider.destroy();
  expect(await isAllowed(name, query)).toBe(false);
  expect(stored()).toHaveLength(2);
});

test("there are only queries for a data source of the workspace, for as long as that is there", async () => {
  const { id } = await addApp();
  const query = `query-${id}-a`;
  const name = `session-1:${query}`;
  for (const other of [`session-3:${query}`, "session-1:query-9-a", `session-1:query-${id}`]) {
    expect(await isAllowed(other)).toBe(false);
  }
  const { provider } = await open(name);
  provider.document.getText(FILE_TEXT).insert(0, "early");
  await until(() => db.query("SELECT 1 FROM queries WHERE state IS NOT NULL").all().length === 1);
  await api["data-sources"]({ id }).delete();
  provider.document.getText(FILE_TEXT).insert(0, "late");
  await until(() => !provider.hasUnsyncedChanges);
  provider.destroy();
  expect(await isAllowed(name)).toBe(false);
  for (const table of ["data_sources", "queries"]) {
    expect(db.query(`SELECT * FROM ${table}`).all()).toEqual([]);
  }
});

test("a query that someone wrote keeps its session from closing, and one that was filled in does not", async () => {
  const { id } = await addApp();
  const isWritten = async (key: string) =>
    (await api.queries.written.get({ query: { name: `session-1:query-${id}-${key}` } })).data?.isWritten;
  const session = await open("session-1");
  const tabs = session.document.getMap(TABS);
  const write = async (key: string, text: string, filledIn?: string) => {
    const { provider, document } = await open(`session-1:query-${id}-${key}`);
    document.getText(FILE_TEXT).insert(0, text);
    if (filledIn !== undefined) document.getMap(FILLED_IN).set(FILE_TEXT, filledIn);
    await until(() => !provider.hasUnsyncedChanges);
  };
  tabs.set(`query-${id}-a`, { area: "main", position: 0, number: 1 });
  tabs.set(`query-${id}-b`, { area: "main", position: 1, number: 2 });
  await write("a", " \n");
  await write("b", "SELECT 1", "SELECT 1");
  for (const key of ["a", "b", "nope"]) expect(await isWritten(key)).toBe(false);
  await write("b", "-- ");
  tabs.set(`query-${id}-c`, { area: "bottom", position: 0, number: 3, name: "mine" });
  await write("c", "SELECT 3");
  for (const key of ["b", "c"]) expect(await isWritten(key)).toBe(true);
  await until(() => !session.provider.hasUnsyncedChanges);

  const close = (force?: boolean) =>
    api
      .workspaces({ name: "one" })
      .sessions({ id: 1 })
      .delete(null, { query: { window: "me", force } });
  const obstacles = { others: 1, terminals: [], buffers: [], queries: ["app.db 2", "mine"] };
  expect((await close()).error?.value).toEqual(obstacles);
  // Also when no window has them open.
  for (const provider of providers) provider.destroy();
  await Bun.sleep(300);
  expect(await isWritten("a")).toBe(false);
  expect((await close()).error?.value).toEqual({ ...obstacles, others: 0 });
  expect((await close(true)).status).toBe(200);
  expect(db.query("SELECT * FROM queries").all()).toEqual([]);
});

test("the data sources go with their workspace and not with a session, and their ids are not used again", async () => {
  const { id } = await addApp();
  createSqlite(join(otherWorktree, "data", "app.db"));
  db.run("DELETE FROM sessions WHERE id = 1");
  expect((await readSchema(id)).status).toBe(404);
  expect((await readSchema(id, "session-2")).status).toBe(200);
  db.run("DELETE FROM workspaces WHERE id = 1");
  expect(db.query("SELECT * FROM data_sources").all()).toEqual([]);
  const { data } = await add("data/app.db", "session-3");
  expect((data as DataSource).id).toBe(id + 1);
});

describePostgres("a Postgres database", () => {
  let database: Awaited<ReturnType<typeof createPostgres>>;

  beforeAll(async () => {
    database = await createPostgres();
  });
  afterAll(() => database?.drop());

  const addPostgres = (url: string, session = "session-1") =>
    api["data-sources"].post({ session, kind: "postgres", url });

  test("is added by its URL, and nobody gets to know the password", async () => {
    const { sources } = await open("session-2");
    const { data } = await addPostgres(` ${database.url} `);
    const location = postgres.describe(database.options);
    expect(data).toEqual({ id: 1, kind: "postgres", name: database.name, location, revision: 0 });
    await until(() => sources()?.length === 1);
    expect(sources()).toEqual([data as DataSource]);

    await query(1, "CREATE TABLE IF NOT EXISTS users (id serial PRIMARY KEY, name text)");
    await until(() => sources()?.[0]?.revision === 1);
    // There is only one of it, also for another session.
    await query(1, "INSERT INTO users (name) VALUES ('Ada')", "session-2");
    expect((await query(1, "SELECT name FROM users")).data).toEqual({
      results: [{ columns: ["name"], rows: [["Ada"]], hasMore: false }],
      duration: expect.any(Number),
    });
    expect((await readSchema(1)).data?.objects).toMatchObject([
      { type: "schema", name: "public", children: [{ name: "Tables", children: [{ name: "users" }] }, {}] },
    ]);
  });

  test("is still the same one with something else in its URL, which counts from then on", async () => {
    const { data } = await addPostgres(database.url);
    await api["data-sources"]({ id: 1 }).patch({ name: "Mine" });
    // Not every server asks for the password.
    db.run(
      `UPDATE data_sources SET options = json_set(options, '$.password', 'old', '$.settings', '-c nope=1')`,
    );
    expect((await readSchema(1)).status).toBe(409);
    const { data: again } = await addPostgres(database.url);
    expect(again).toEqual({ ...(data as DataSource), name: "Mine", revision: 1 });
    const stored = db.query<{ options: string }, []>("SELECT options FROM data_sources").get();
    expect(JSON.parse(stored?.options ?? "")).toEqual(database.options);
    expect((await readSchema(1)).status).toBe(200);
    expect((await addPostgres(database.url, "session-3")).data).toMatchObject({ id: 2, name: database.name });
  });

  test("is not added if there is none, or without a session", async () => {
    expect((await addPostgres("app.db")).error?.value).toEqual({
      error: "Enter a URL like postgres://user:password@host:5432/database",
    });
    expect((await addPostgres("postgres://ada@127.0.0.1:1/app")).error?.value).toEqual({
      error: "Failed to connect to 127.0.0.1:1",
    });
    expect((await addPostgres(database.url, "session-9")).status).toBe(404);
    expect(db.query("SELECT * FROM data_sources").all()).toEqual([]);
  });

  test("does not go on with a query that nobody waits for, or when the server stops", async () => {
    const { data } = await addPostgres(database.url);
    const id = (data as DataSource).id;
    const isRunning = async () => {
      const [row] = await database.sql`SELECT count(*)::int AS count FROM pg_stat_activity
        WHERE datname = current_database() AND state = 'active' AND query LIKE '%pg_sleep(30)%' AND pid <> pg_backend_pid()`;
      return row.count > 0;
    };
    const untilRunning = async (expected: boolean) => {
      const end = Date.now() + 3000;
      while ((await isRunning()) !== expected) {
        if (Date.now() > end) throw new Error("it did not happen in time");
        await Bun.sleep(10);
      }
    };
    const waiting = new AbortController();
    const first = api["data-sources"]({ id }).query.post(
      { session: "session-1", text: "SELECT pg_sleep(30)" },
      { fetch: { signal: waiting.signal } },
    );
    await untilRunning(true);
    waiting.abort();
    await Promise.allSettled([first]);
    await untilRunning(false);

    const second = query(id, "SELECT pg_sleep(30)");
    await untilRunning(true);
    await stop();
    await Promise.allSettled([second]);
    await untilRunning(false);
  });
});

for (const [name, server] of MYSQL_SERVERS) {
  test.skipIf(!server)(
    `reading the schema shows that a server is ${name}, also after a restart`,
    async () => {
      const isMariaDb = name === "MariaDB";
      const database = await createMysql(server);
      try {
        // It can have been the other one before.
        db.run(
          "INSERT INTO data_sources (workspace_id, kind, name, options, is_mariadb) VALUES (1, 'mysql', 'app', ?, ?)",
          [JSON.stringify(database.options), isMariaDb ? 0 : 1],
        );
        const { sources } = await open("session-2");
        const isFound = (found: boolean) => sources()?.[0]?.isMariaDb === (found || undefined);
        expect(isFound(!isMariaDb)).toBe(true);
        await readSchema(1);
        await until(() => isFound(isMariaDb));
        expect(sources()).toMatchObject([{ revision: 0 }]);
        await stop();
        start();
        const again = await open("session-2");
        expect(again.sources()?.[0]?.isMariaDb).toBe(isMariaDb || undefined);
      } finally {
        await database.drop();
      }
    },
  );
}

describeMysql("a MySQL database", () => {
  let database: Awaited<ReturnType<typeof createMysql>>;

  beforeAll(async () => {
    database = await createMysql();
  });
  afterAll(() => database?.drop());

  const addMysql = (url: string, session = "session-1") =>
    api["data-sources"].post({ session, kind: "mysql", url });

  test("is added by its URL, and nobody gets to know the password", async () => {
    const { sources } = await open("session-2");
    const { data } = await addMysql(` ${database.url} `);
    const location = mysql.describe(database.options);
    expect(data).toEqual({ id: 1, kind: "mysql", name: database.name, location, revision: 0 });
    await until(() => sources()?.length === 1);
    await query(1, "CREATE TABLE users (id int PRIMARY KEY, name text)");
    await until(() => sources()?.[0]?.revision === 1);
    await query(1, "INSERT INTO users VALUES (1, 'Ada')", "session-2");
    expect((await query(1, "SELECT name FROM users")).data).toEqual({
      results: [{ columns: ["name"], rows: [["Ada"]], hasMore: false }],
      duration: expect.any(Number),
    });
    expect((await readSchema(1)).data?.objects).toMatchObject([
      { name: "Tables", children: [{ name: "users" }] },
    ]);
    // It is still the same one with something else in its URL.
    const { data: again } = await addMysql(`${database.url}?ssl-mode=preferred`);
    expect(again).toEqual({ ...(data as DataSource), revision: 2 });
  });

  test("can be all of those on a server, also if the environment names one", async () => {
    const url = new URL(database.url);
    url.pathname = "/";
    process.env.MARIADB_DATABASE = "mp_dev_nope";
    try {
      const { data } = await addMysql(url.href);
      const { host, port, user } = database.options;
      expect(data).toMatchObject({ id: 1, name: host, location: `${user}@${host}:${port}` });
      const names = (await readSchema(1)).data?.objects.map(({ name }) => name);
      expect(names).toContain(database.name);
      expect((await query(1, "SELECT DATABASE() AS a")).data?.results).toMatchObject([{ rows: [[null]] }]);
    } finally {
      delete process.env.MARIADB_DATABASE;
    }
  });

  test("is not added if there is none", async () => {
    expect((await addMysql("postgres://localhost/app")).error?.value).toEqual({
      error: "Enter a URL like mysql://user:password@host:3306/database",
    });
    expect((await addMysql("mysql://ada@127.0.0.1:1/app")).error?.value).toEqual({
      error: "Failed to connect to 127.0.0.1:1",
    });
    expect(db.query("SELECT * FROM data_sources").all()).toEqual([]);
  });

  test("does not go on with a query that nobody waits for, or when the server stops", async () => {
    const { data } = await addMysql(database.url);
    const id = (data as DataSource).id;
    const text = "SELECT SLEEP(30)";
    const untilRunning = async (expected: boolean) => {
      const end = Date.now() + 3000;
      while ((await database.countRunning(text)) > 0 !== expected) {
        if (Date.now() > end) throw new Error("it did not happen in time");
        await Bun.sleep(10);
      }
    };
    const waiting = new AbortController();
    const first = api["data-sources"]({ id }).query.post(
      { session: "session-1", text },
      { fetch: { signal: waiting.signal } },
    );
    await untilRunning(true);
    waiting.abort();
    await Promise.allSettled([first]);
    await untilRunning(false);

    const second = query(id, text);
    await untilRunning(true);
    await stop();
    await Promise.allSettled([second]);
    await untilRunning(false);
  });
});

describeRedis("a Redis database", () => {
  let database: Awaited<ReturnType<typeof createRedis>>;

  beforeAll(async () => {
    database = await createRedis();
  });
  afterAll(() => database?.drop());

  const addRedis = (url: string, session = "session-1") =>
    api["data-sources"].post({ session, kind: "redis", url });

  test("is added by its URL, and every session hears of a new key", async () => {
    const { sources } = await open("session-2");
    const { data } = await addRedis(` ${database.url} `);
    const [name, location] = [redis.name(database.options), redis.describe(database.options)];
    expect(data).toEqual({ id: 1, kind: "redis", name, location, revision: 0 });
    await until(() => sources()?.length === 1);
    await query(1, "HSET user:1 name Ada");
    await until(() => sources()?.[0]?.revision === 1);
    expect((await query(1, "HGETALL user:1", "session-2")).data).toEqual({
      results: [{ columns: ["field", "value"], rows: [["name", "Ada"]], hasMore: false }],
      duration: expect.any(Number),
    });
    expect((await readSchema(1)).data?.objects).toEqual([{ type: "key", name: "user:1", detail: "hash" }]);
    expect(sources()?.[0]?.revision).toBe(1);
    // It is still the same one with something else in its URL.
    const { data: again } = await addRedis(`${database.url}?protocol=3`);
    expect(again).toEqual({ ...(data as DataSource), revision: 2 });
  });

  test("is not added if there is none", async () => {
    expect((await addRedis("mysql://localhost/app")).error?.value).toEqual({
      error: "Enter a URL like redis://user:password@host:6379/0",
    });
    expect((await addRedis("redis://127.0.0.1:1")).error?.value).toEqual({
      error: "connect ECONNREFUSED 127.0.0.1:1",
    });
    expect(db.query("SELECT * FROM data_sources").all()).toEqual([]);
  });

  test("does not go on with a command that nobody waits for, or when the server stops", async () => {
    const { data } = await addRedis(database.url);
    const id = (data as DataSource).id;
    const text = "BLPOP nothing 30";
    const untilRunning = async (expected: boolean) => {
      const end = Date.now() + 3000;
      while ((await database.countRunning(text)) > 0 !== expected) {
        if (Date.now() > end) throw new Error("it did not happen in time");
        await Bun.sleep(10);
      }
    };
    const waiting = new AbortController();
    const first = api["data-sources"]({ id }).query.post(
      { session: "session-1", text },
      { fetch: { signal: waiting.signal } },
    );
    await untilRunning(true);
    waiting.abort();
    await Promise.allSettled([first]);
    await untilRunning(false);

    const second = query(id, text);
    await untilRunning(true);
    await stop();
    await Promise.allSettled([second]);
    await untilRunning(false);
  });
});
