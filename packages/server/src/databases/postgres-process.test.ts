import { afterAll, beforeAll, beforeEach, describe, expect, setDefaultTimeout, test } from "bun:test";
import type { SQL } from "bun";
import { createPostgres, hasPostgres } from "../test-postgres.ts";
import type { PostgresOptions } from "./postgres.ts";
import { respond } from "./postgres-process.ts";
import type { DatabaseObject, DatabaseSchema, QueryAnswer } from "./types.ts";

const describePostgres = hasPostgres ? describe : describe.skip;

setDefaultTimeout(15_000);

test.each([
  ["57P03", "the database system is starting up", true],
  ["53300", "sorry, too many clients already", true],
  ["28P01", 'password authentication failed for user "ada"', false],
])("with the error %s, a server says whether it can be reached", async (code, message, isUnavailable) => {
  const fields = Buffer.from(`SFATAL\0VFATAL\0C${code}\0M${message}\0\0`);
  const header = Buffer.from("E\0\0\0\0");
  header.writeInt32BE(fields.length + 4, 1);
  using server = Bun.listen({
    hostname: "127.0.0.1",
    port: 0,
    socket: { data: (socket) => void socket.end(Buffer.concat([header, fields])) },
  });
  const options = {
    host: "127.0.0.1",
    port: server.port,
    user: "ada",
    database: "app",
    sslMode: "disable",
  } as const;
  expect(await respond({ kind: "schema", options }, new AbortController().signal)).toEqual({
    error: message,
    ...(isUnavailable && { isUnavailable }),
  });
});

describePostgres("a Postgres database", () => {
  let database: Awaited<ReturnType<typeof createPostgres>>;
  let sql: SQL;

  beforeAll(async () => {
    database = await createPostgres();
    sql = database.sql;
  });

  afterAll(() => database?.drop());

  beforeEach(async () => {
    const schemas = await sql`SELECT nspname FROM pg_namespace WHERE nspname !~ '^pg_|^information_schema$'`;
    for (const { nspname } of schemas) await sql.unsafe(`DROP SCHEMA "${nspname}" CASCADE`);
    await prepare("CREATE SCHEMA public");
  });

  const prepare = (text: string) => sql.unsafe(text).simple();

  async function query(text: string, signal = new AbortController().signal) {
    const response = await respond({ kind: "query", options: database.options, query: text }, signal);
    if ("error" in response) throw new Error(response.error);
    return response.answer as QueryAnswer;
  }

  async function readSchema(settings?: string) {
    const response = await respond(
      { kind: "schema", options: { ...database.options, ...(settings && { settings }) } },
      new AbortController().signal,
    );
    if ("error" in response) throw new Error(response.error);
    return response.answer as DatabaseSchema;
  }

  /** The names in a tree, with what else there is to know about them, and what is in them. */
  const toNames = (objects: readonly DatabaseObject[] = []): unknown[] =>
    objects.map(({ type, name, detail, isKey, children }) => {
      const text = [name, ...(detail ? [`: ${detail}`] : []), ...(isKey ? [" (key)"] : [])].join("");
      return type === "column" || !children ? text : [text, toNames(children)];
    });

  test("the schema has what is in each schema, but not what Postgres keeps for itself", async () => {
    await prepare(`
      CREATE TABLE users (
        id serial PRIMARY KEY, "fullName" varchar(80), joined timestamptz(3), seen timestamp, tags text[], gone int,
        score numeric(10, 2)
      );
      ALTER TABLE users DROP COLUMN gone;
      CREATE TABLE "Members" (a int, b time with time zone, PRIMARY KEY (b, a));
      CREATE VIEW names AS SELECT "fullName" FROM users;
      CREATE MATERIALIZED VIEW counts AS SELECT count(*) AS n FROM users;
      CREATE INDEX by_name ON users ("fullName");
      CREATE FUNCTION touch() RETURNS trigger LANGUAGE plpgsql AS $$ BEGIN RETURN new; END $$;
      CREATE FUNCTION add_one(i int) RETURNS int LANGUAGE sql AS 'SELECT i + 1';
      CREATE TRIGGER touched BEFORE UPDATE ON users FOR EACH ROW EXECUTE FUNCTION touch();
      CREATE SCHEMA sales;
      CREATE TABLE sales.orders (id bigint, user_id int REFERENCES users) PARTITION BY RANGE (id);
      CREATE SCHEMA empty;
    `);
    const { objects, functions, settings } = await readSchema();
    expect(objects.map(({ type, name, isDefault }) => [type, name, isDefault])).toEqual([
      ["schema", "empty", undefined],
      ["schema", "public", true],
      ["schema", "sales", undefined],
    ]);
    expect(toNames(objects)).toEqual([
      ["empty", []],
      [
        "public",
        [
          [
            "Tables",
            [
              ["Members", ["a: integer (key)", "b: timetz (key)"]],
              [
                "users",
                [
                  ...["id: integer (key)", "fullName: varchar(80)", "joined: timestamptz(3)"],
                  ...["seen: timestamp", "tags: text[]", "score: numeric(10,2)"],
                ],
              ],
            ],
          ],
          [
            "Views",
            [
              ["counts: materialized", ["n: bigint"]],
              ["names", ["fullName: varchar(80)"]],
            ],
          ],
          ["Indexes", ["by_name: users", "Members_pkey: Members", "users_pkey: users"]],
          ["Triggers", ["touched: users"]],
        ],
      ],
      ["sales", [["Tables", [["orders", ["id: bigint", "user_id: integer"]]]]]],
    ]);
    expect(functions).toEqual(
      expect.arrayContaining([
        "add_one",
        "count",
        "date_trunc",
        "jsonb_build_object",
        "row_number",
        "unnest",
      ]),
    );
    for (const internal of ["touch", "int4pl", "btint4cmp", "array_in", "bool_accum"]) {
      expect(functions).not.toContain(internal);
    }
    expect(settings).toEqual(expect.arrayContaining(["search_path", "statement_timeout"]));
  });

  test("the schemas in the search path are those that can be left out", async () => {
    await prepare("CREATE SCHEMA sales");
    const { objects } = await readSchema("-c search_path=sales");
    expect(objects.map(({ name, isDefault }) => [name, isDefault])).toEqual([
      ["public", undefined],
      ["sales", true],
    ]);
  });

  test("a query returns its rows, with every column also if two have the same name", async () => {
    const { results, error, duration, isSchemaChanged } = await query("SELECT 1 AS a, 'x' AS a, NULL AS b");
    expect(results).toEqual([{ columns: ["a", "a", "b"], rows: [[1, "x", null]], hasMore: false }]);
    expect(error).toBeUndefined();
    expect(duration).toBeGreaterThanOrEqual(0);
    expect(isSchemaChanged).toBe(false);
    await prepare("CREATE TABLE t (a int, b int)");
    expect((await query("SELECT * FROM t")).results).toEqual([
      { columns: ["a", "b"], rows: [], hasMore: false },
    ]);
  });

  test("every value comes as Postgres writes it", async () => {
    const values = {
      "9007199254740991": 9007199254740991,
      "9223372036854775807": { number: "9223372036854775807" },
      "1.50": { number: "1.50" },
      "'-1.5'::float8": -1.5,
      "'NaN'::float8": { number: "NaN" },
      "'-Infinity'::float4": { number: "-Infinity" },
      true: "true",
      "1 > 2": "false",
      "'\\x00ff'::bytea": { binary: "00ff", size: 2 },
      "decode(repeat('00', 100), 'hex')": { binary: "00".repeat(32), size: 100 },
      "''": "",
      "'größe 🙂'": "größe 🙂",
      "repeat('x', 10001)": `${"x".repeat(10_000)}…`,
      "'2026-01-02 03:04:05.123456+00'::timestamptz AT TIME ZONE 'UTC'": "2026-01-02 03:04:05.123456",
      "'2026-01-02'::date": "2026-01-02",
      "'1 day 2 hours'::interval": "1 day 02:00:00",
      "ARRAY[1, NULL, 3]": "{1,NULL,3}",
      '\'{"b": 1, "a": [2]}\'::jsonb': '{"a": [2], "b": 1}',
      "ROW(1, 'a')": "(1,a)",
    };
    const { results, error } = await query(`SELECT ${Object.keys(values).join(", ")}`);
    expect(error).toBeUndefined();
    expect(results).toMatchObject([{ rows: [Object.values(values)] }]);
  });

  test("every statement has a result of its own, and only those that change rows say how many", async () => {
    const { results, error, isSchemaChanged } = await query(`
      CREATE TABLE t (a int);
      INSERT INTO t VALUES (1), (2), (3); -- three; of them
      WITH big AS (SELECT 2 AS a) DELETE FROM t WHERE a > (SELECT a FROM big);
      UPDATE t SET a = 5 WHERE a > 100;
      SET work_mem = '8MB';
      SHOW work_mem;
      INSERT INTO t VALUES (4) RETURNING a;
      WITH added AS (INSERT INTO t VALUES (6) RETURNING a) SELECT a + 1 AS b FROM added;
      MERGE INTO t USING (VALUES (4)) AS n (a) ON t.a = n.a WHEN MATCHED THEN DELETE;
      (SELECT count(*) AS n FROM t);
      TABLE t;
    `);
    expect(error).toBeUndefined();
    expect(results).toEqual([
      {},
      { changes: 3 },
      { changes: 1 },
      { changes: 0 },
      {},
      { columns: ["work_mem"], rows: [["8MB"]], hasMore: false },
      { columns: ["a"], rows: [[4]], hasMore: false },
      { columns: ["b"], rows: [[7]], hasMore: false },
      { changes: 1 },
      { columns: ["n"], rows: [[3]], hasMore: false },
      { columns: ["a"], rows: [[1], [2], [6]], hasMore: false },
    ]);
    expect(isSchemaChanged).toBe(true);
  });

  test.each([
    ["CREATE TABLE a (b int)", true],
    ["SELECT 1 AS b INTO a", true],
    ["DO $$ BEGIN CREATE TABLE a (b int); END $$", true],
    ["DROP TABLE t", true],
    ["SELECT 1", false],
    ["INSERT INTO t VALUES (1)", false],
    ["DROP TABLE nope", false],
  ])("whether the schema can be another one after %s: %p", async (text, isSchemaChanged) => {
    await prepare("CREATE TABLE t (a int)");
    expect(await query(text)).toMatchObject({ isSchemaChanged });
  });

  test("a statement returns at most 1000 rows, and still makes all of its changes", async () => {
    // Postgres makes these one after the other, so all of them would take hours.
    const [result] = (await query("SELECT generate_series(1, 1000000000000) AS i")).results;
    if (!result || !("rows" in result)) throw new Error("there are no rows");
    expect(result.rows).toHaveLength(1000);
    expect(result.rows.at(-1)).toEqual([1000]);
    expect(result.hasMore).toBe(true);
    for (const count of [200, 400, 1000]) {
      const [other] = (await query(`SELECT i FROM generate_series(1, ${count}) AS i`)).results;
      if (!other || !("rows" in other)) throw new Error("there are no rows");
      expect([other.rows.length, other.hasMore]).toEqual([count, false]);
    }

    await prepare("CREATE TABLE t (a int)");
    const insert = "INSERT INTO t SELECT * FROM generate_series(1, 1500) RETURNING a";
    expect((await query(insert)).results).toMatchObject([{ hasMore: true }]);
    expect((await query("SELECT count(*) FROM t")).results).toMatchObject([{ rows: [[1500]] }]);
  });

  test("large rows end a result earlier", async () => {
    const [result] = (
      await query("SELECT repeat('x', 100000), repeat('y', 100000) FROM generate_series(1, 5000)")
    ).results;
    if (!result || !("rows" in result)) throw new Error("there are no rows");
    expect(result.hasMore).toBe(true);
    expect(result.rows.length).toBeLessThan(600);
  });

  test("a statement that fails keeps the results of those before it, and those after it do not run", async () => {
    const { results, error } = await query("SELECT 1 AS a; SELECT * FROM nope; CREATE TABLE t (a int)");
    expect(results).toEqual([{ columns: ["a"], rows: [[1]], hasMore: false }]);
    expect(error).toBe('relation "nope" does not exist');
    expect(toNames((await readSchema()).objects)).toEqual([["public", []]]);
  });

  test("an error has what else Postgres says about it", async () => {
    await prepare("CREATE TABLE t (name int PRIMARY KEY); INSERT INTO t VALUES (1)");
    expect((await query("INSERT INTO t VALUES (1)")).error).toBe(
      'duplicate key value violates unique constraint "t_pkey"\nKey (name)=(1) already exists.',
    );
    expect((await query("SELECT nam FROM t")).error).toBe(
      'column "nam" does not exist\nPerhaps you meant to reference the column "t.name".',
    );
    expect((await query("COPY t TO STDOUT")).error).toBe("COPY only works with files here");
  });

  test("a transaction that nothing commits is rolled back, and says so", async () => {
    await prepare("CREATE TABLE t (a int)");
    expect(await query("BEGIN; INSERT INTO t VALUES (1); SELECT a FROM t")).toMatchObject({
      results: [{}, { changes: 1 }, { rows: [[1]] }],
      error: "The transaction was rolled back, as nothing commits it",
    });
    expect((await query("BEGIN; INSERT INTO t VALUES (2); SELECT nope")).error).toBe(
      'column "nope" does not exist',
    );
    const steps = "INSERT INTO t VALUES (3); SAVEPOINT s; INSERT INTO t VALUES (4); ROLLBACK TO s";
    expect((await query(`START TRANSACTION; ${steps}; SELECT 1; COMMIT; SELECT 1`)).error).toBeUndefined();
    expect((await query(`BEGIN; ${steps}`)).error).toBe(
      "The transaction was rolled back, as nothing commits it",
    );
    expect((await query("BEGIN; COMMIT AND CHAIN")).error).toBe(
      "The transaction was rolled back, as nothing commits it",
    );
    expect((await query("SELECT a FROM t")).results).toMatchObject([{ rows: [[3]] }]);
  });

  test("a function that changes something keeps that, and what one statement sets counts for the next", async () => {
    await prepare(`
      CREATE TABLE t (a int);
      CREATE FUNCTION add(i int) RETURNS int LANGUAGE sql AS 'INSERT INTO t VALUES (i) RETURNING a';
    `);
    expect((await query("SELECT add(5)")).results).toMatchObject([{ rows: [[5]] }]);
    expect(
      (
        await query(
          "CREATE TEMP TABLE own AS TABLE t; SET bytea_output = 'escape'; SELECT a, 'x'::bytea FROM own",
        )
      ).results,
    ).toMatchObject([{}, {}, { rows: [[5, "x"]] }]);
  });

  test("what cannot be in a transaction works, and so does what has other statements in it", async () => {
    await prepare("CREATE TABLE t (a int)");
    const { results, error } = await query(`
      VACUUM t;
      CREATE FUNCTION twice(i int) RETURNS int LANGUAGE plpgsql AS $$ BEGIN RETURN i * 2; END; $$;
      CREATE FUNCTION three() RETURNS int BEGIN ATOMIC SELECT 1; SELECT 3; END;
      CREATE RULE also AS ON INSERT TO t DO ALSO (SELECT 1 AS x; SELECT 2 AS x);
      SELECT twice(2), three()
    `);
    expect(error).toBeUndefined();
    expect(results.at(-1)).toMatchObject({ rows: [[4, 3]] });
    expect((await query("INSERT INTO t VALUES (1)")).error).toBeUndefined();
    expect((await query("SELECT * FROM t")).results).toMatchObject([{ rows: [[1]] }]);
  });

  test("a query that is stopped does not go on in the database", async () => {
    const countRunning = async () =>
      (
        await sql`SELECT count(*)::int AS n FROM pg_stat_activity WHERE datname = current_database() AND query LIKE '%pg_sleep(60)%' AND pid <> pg_backend_pid()`
      )[0].n;
    for (const text of ["SELECT pg_sleep(60)", "DO $$ BEGIN PERFORM pg_sleep(60); END $$"]) {
      const stopping = new AbortController();
      const running = query(text, stopping.signal);
      while ((await countRunning()) === 0) await Bun.sleep(10);
      stopping.abort();
      expect((await running).error).toBeDefined();
      const end = Date.now() + 1000;
      while ((await countRunning()) > 0 && Date.now() < end) await Bun.sleep(10);
      expect(await countRunning()).toBe(0);
    }
  });

  test.each<[string, Partial<PostgresOptions>, RegExp, boolean]>([
    ["another database", { database: "mp_dev_nope" }, /^database "mp_dev_nope" does not exist$/, false],
    ["another port", { port: 1 }, /^Failed to connect to /, true],
    [
      "a setting that there is not",
      { settings: "-c nope=1" },
      /^unrecognized configuration parameter "nope"$/,
      false,
    ],
  ])("with %s, it says what is wrong", async (_, change, error, isUnavailable) => {
    const options = { ...database.options, ...change };
    expect(await respond({ kind: "check", options }, new AbortController().signal)).toEqual({
      error: expect.stringMatching(error),
      ...(isUnavailable && { isUnavailable }),
    });
  });
});
