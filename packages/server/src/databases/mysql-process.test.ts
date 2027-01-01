import { afterAll, beforeAll, beforeEach, describe, expect, setDefaultTimeout, test } from "bun:test";
import type { SQL } from "bun";
import { createMysql, MYSQL_SERVERS } from "../test-mysql.ts";
import type { MysqlOptions } from "./mysql.ts";
import { respond } from "./mysql-process.ts";
import type { DatabaseObject, DatabaseSchema, QueryAnswer } from "./types.ts";

setDefaultTimeout(15_000);

const ROLLED_BACK = "The transaction was rolled back, as nothing commits it";

/** Makes 1,000,000 rows. */
const MANY = `WITH RECURSIVE n (i) AS (SELECT 1 UNION ALL SELECT i + 1 FROM n WHERE i < 1000)
  SELECT a.i FROM n AS a JOIN n AS b`;

test.each([
  [1040, "Too many connections", true],
  [1045, "Access denied for user 'ada'@'localhost'", false],
])("with the error %d, a server says whether it can be reached", async (code, message, isUnavailable) => {
  const content = Buffer.from(`\xff\0\0#08004${message}`, "latin1");
  content.writeUInt16LE(code, 1);
  using server = Bun.listen({
    hostname: "127.0.0.1",
    port: 0,
    socket: {
      data: () => {},
      open: (socket) => void socket.end(Buffer.concat([Buffer.from([content.length, 0, 0, 0]), content])),
    },
  });
  const options = { host: "127.0.0.1", port: server.port, user: "ada", sslMode: "disable" } as const;
  expect(await respond({ kind: "schema", options }, new AbortController().signal)).toEqual({
    error: message,
    ...(isUnavailable && { isUnavailable }),
  });
});

describe.each(MYSQL_SERVERS.map(([name, url]) => ({ name, url })))("a $name database", ({ name, url }) => {
  if (!url) return test.skip("there is no URL for one", () => {});

  const isMariaDb = name === "MariaDB";
  let database: Awaited<ReturnType<typeof createMysql>>;
  let sql: SQL;

  beforeAll(async () => {
    database = await createMysql(url);
    sql = database.sql;
  });

  afterAll(() => database?.drop());

  beforeEach(async () => {
    await prepare(`DROP DATABASE ${database.name}; CREATE DATABASE ${database.name}; USE ${database.name}`);
  });

  const prepare = async (text: string) => void (await sql.unsafe(text).simple());

  async function query(text: string, signal = new AbortController().signal) {
    const response = await respond({ kind: "query", options: database.options, query: text }, signal);
    if ("error" in response) throw new Error(response.error);
    return response.answer as QueryAnswer;
  }

  async function readSchema(options = database.options) {
    const response = await respond({ kind: "schema", options }, new AbortController().signal);
    if ("error" in response) throw new Error(response.error);
    return response.answer as DatabaseSchema;
  }

  /** The names in a tree, with what else there is to know about them, and what is in them. */
  const toNames = (objects: readonly DatabaseObject[] = []): unknown[] =>
    objects.map(({ type, name, detail, isKey, children }) => {
      const text = [name, ...(detail ? [`: ${detail}`] : []), ...(isKey ? [" (key)"] : [])].join("");
      return type === "column" || !children ? text : [text, toNames(children)];
    });

  const prepareSchema = () =>
    prepare(`
      CREATE TABLE users (
        id bigint unsigned AUTO_INCREMENT PRIMARY KEY, \`Full Name\` varchar(80), kind enum('a', 'b'), score decimal(10, 2),
        KEY by_name (\`Full Name\`, kind)
      );
      CREATE TABLE Members (a char(2), b datetime(3), PRIMARY KEY (b, a), KEY by_name (a));
      CREATE VIEW names AS SELECT \`Full Name\` FROM users;
      CREATE TRIGGER touched BEFORE UPDATE ON users FOR EACH ROW SET NEW.score = 1;
      CREATE FUNCTION add_one(i int) RETURNS int DETERMINISTIC RETURN i + 1;
      CREATE PROCEDURE nothing() SELECT 1;
    `);
  const TREE = [
    [
      "Tables",
      [
        ["Members", ["a: char(2) (key)", "b: datetime(3) (key)"]],
        [
          "users",
          [
            `id: bigint${isMariaDb ? "(20)" : ""} unsigned (key)`,
            ...["Full Name: varchar(80)", "kind: enum('a','b')", "score: decimal(10,2)"],
          ],
        ],
      ],
    ],
    ["Views", [["names", ["Full Name: varchar(80)"]]]],
    ["Indexes", ["by_name: Members", "by_name: users"]],
    ["Triggers", ["touched: users"]],
  ];

  test("the schema has what is in the database", async () => {
    await prepareSchema();
    const { objects, functions, settings, isMariaDb: isFoundMariaDb = false } = await readSchema();
    expect(isFoundMariaDb).toBe(isMariaDb);
    expect(toNames(objects)).toEqual(TREE);
    expect(functions).toEqual(expect.arrayContaining(["add_one", "count", "date_format", "json_extract"]));
    expect(functions).not.toContain("nothing");
    expect(functions.includes("nvl2")).toBe(isMariaDb);
    expect(settings).toEqual(expect.arrayContaining(["sql_mode", "wait_timeout"]));
  });

  test("without a database, the schema has all of them, but not those that the server has for itself", async () => {
    await prepareSchema();
    const { database: _, ...options } = database.options;
    const { objects, functions } = await readSchema(options);
    const names = objects.map(({ name }) => name);
    for (const name of ["mysql", "information_schema", "performance_schema", "sys"]) {
      expect(names).not.toContain(name);
    }
    const own = objects.find(({ name }) => name === database.name);
    expect(own).toMatchObject({ type: "schema" });
    expect(toNames(own?.children)).toEqual(TREE);
    expect(functions).not.toContain("add_one");
  });

  test("the server has all of the functions", async () => {
    const { functions } = await readSchema();
    const missing: string[] = [];
    for (const name of functions) {
      await sql
        .unsafe(`SELECT ${name}()`)
        .simple()
        .catch(({ errno }) => {
          // It says something else about those that need an argument.
          if (errno === 1305 || errno === 1630) missing.push(name);
        });
    }
    expect(missing).toEqual([]);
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

  test("every value comes as MySQL writes it", async () => {
    const values: [type: string, value: string, cell: unknown][] = [
      ["bigint", "9007199254740991", 9007199254740991],
      ["bigint unsigned", "18446744073709551615", { number: "18446744073709551615" }],
      ["decimal(5, 2)", "1.5", { number: "1.50" }],
      ["double", "-1.5", -1.5],
      ["int(5) zerofill", "42", { number: "00042" }],
      ["boolean", "TRUE", 1],
      ["bit(3)", "5", 5],
      ["bit(64)", "18446744073709551615", { number: "18446744073709551615" }],
      ["year", "2026", 2026],
      ["varbinary(9)", "x'00ff'", { binary: "00ff", size: 2 }],
      ["blob", "REPEAT(x'00', 100)", { binary: "00".repeat(32), size: 100 }],
      ["point", "POINT(0, 0)", { binary: `${"00".repeat(4)}0101${"00".repeat(19)}`, size: 25 }],
      // These have the same flag as binary data.
      ["varchar(9) COLLATE utf8mb4_bin", "'größe 🙂'", "größe 🙂"],
      ["blob", "'a\\tb'", "a\tb"],
      ["text", "''", ""],
      ["text", "REPEAT('x', 10001)", `${"x".repeat(10_000)}…`],
      ["datetime(6)", "'2026-01-02 03:04:05.123456'", "2026-01-02 03:04:05.123456"],
      ["date", "'2026-01-02'", "2026-01-02"],
      ["time", "'-26:00:00'", "-26:00:00"],
      ["enum('x', 'y')", "'y'", "y"],
      ["set('x', 'y')", "'x,y'", "x,y"],
      ["json", "'{\"a\": [2]}'", '{"a": [2]}'],
    ];
    await prepare(`CREATE TABLE v (${values.map(([type], index) => `c${index} ${type}`).join(", ")})`);
    await prepare(`INSERT INTO v VALUES (${values.map(([, value]) => value).join(", ")})`);
    const { results, error } = await query("SELECT * FROM v");
    expect(error).toBeUndefined();
    expect(results).toMatchObject([{ rows: [values.map(([, , cell]) => cell)] }]);
  });

  test("all values of a column with binary data show in the same way", async () => {
    expect((await query("SELECT x'6162' AS a, x'6162' AS b UNION ALL SELECT x'ff', x'63'")).results).toEqual([
      {
        columns: ["a", "b"],
        rows: [
          [{ binary: "6162", size: 2 }, "ab"],
          [{ binary: "ff", size: 1 }, "c"],
        ],
        hasMore: false,
      },
    ]);
  });

  test("every statement has a result of its own, and only those that change rows say how many", async () => {
    const { results, error, isSchemaChanged } = await query(`
      CREATE TABLE t (a int);
      INSERT INTO t VALUES (1), (2), (3); -- three; of them
      # one; of them
      DELETE FROM t WHERE a > 2;
      UPDATE t SET a = 5 WHERE a > 100;
      /*!40101 SET @a = 7 */;
      SELECT @a;
      REPLACE INTO t VALUES (4);
      (SELECT COUNT(*) AS n FROM t);
      SHOW TABLES;
    `);
    expect(error).toBeUndefined();
    expect(results).toEqual([
      {},
      { changes: 3 },
      { changes: 1 },
      { changes: 0 },
      {},
      { columns: ["@a"], rows: [[7]], hasMore: false },
      { changes: 1 },
      { columns: ["n"], rows: [[3]], hasMore: false },
      { columns: [`Tables_in_${database.name}`], rows: [["t"]], hasMore: false },
    ]);
    expect(isSchemaChanged).toBe(true);
  });

  test.each([
    ["CREATE TABLE a (b int)", true],
    ["DROP TABLE t", true],
    ["RENAME TABLE t TO u", true],
    ["/*!40000 ALTER TABLE t DISABLE KEYS */", true],
    ["SELECT 1", false],
    ["INSERT INTO t VALUES (1)", false],
    ["DROP TABLE nope", false],
  ])("whether the schema can be another one after %s: %p", async (text, isSchemaChanged) => {
    await prepare("CREATE TABLE t (a int)");
    expect(await query(text)).toMatchObject({ isSchemaChanged });
  });

  test("a statement returns at most 1000 rows, and still makes all of its changes", async () => {
    for (const text of [MANY, `${MANY} LIMIT 1500`]) {
      const [result] = (await query(text)).results;
      if (!result || !("rows" in result)) throw new Error("there are no rows");
      expect([result.rows.length, result.hasMore]).toEqual([1000, true]);
    }
    const [all] = (await query(`${MANY} LIMIT 1000`)).results;
    expect(all).toMatchObject({ hasMore: false });

    const { results, error } = await query(`
      CREATE TABLE t AS ${MANY};
      CREATE TABLE u (a int);
      INSERT INTO u SELECT * FROM t;
      SELECT COUNT(*) FROM u;
      SELECT COUNT(*) FROM (SELECT * FROM u) AS v;
    `);
    expect(error).toBeUndefined();
    const count = { rows: [[1_000_000]] };
    expect(results).toMatchObject([{}, {}, { changes: 1_000_000 }, count, count]);
  });

  test("the limit for the rows does not change a plan, or what a query says about the setting itself", async () => {
    await prepare("CREATE TABLE t (a int); INSERT INTO t VALUES (1), (2)");
    const text = isMariaDb ? "ANALYZE FORMAT=JSON SELECT * FROM t" : "EXPLAIN ANALYZE SELECT * FROM t";
    expect(JSON.stringify((await query(text)).results)).not.toMatch(/limit/i);
    expect((await query("EXPLAIN SELECT 1; SELECT 1 AS a")).error).toBeUndefined();
    expect((await query("SET sql_select_limit = 1; SELECT a FROM t")).results).toMatchObject([
      {},
      { rows: [[1]] },
    ]);
  });

  test("large rows end a result earlier", async () => {
    const [result] = (await query(`SELECT REPEAT('x', 100000) FROM (${MANY} LIMIT 500) AS n`)).results;
    if (!result || !("rows" in result)) throw new Error("there are no rows");
    // A cell has less than that, so this is about all of them.
    expect(result.rows).toHaveLength(500);
    const wide = Array.from({ length: 10 }, () => "REPEAT('x', 10000)").join(", ");
    const [other] = (await query(`SELECT ${wide} FROM (${MANY} LIMIT 500) AS n`)).results;
    if (!other || !("rows" in other)) throw new Error("there are no rows");
    expect(other.hasMore).toBe(true);
    expect(other.rows.length).toBeLessThan(150);
  });

  test("a statement that fails keeps the results of those before it, and those after it do not run", async () => {
    const { results, error } = await query("SELECT 1 AS a; SELECT * FROM nope; CREATE TABLE t (a int)");
    expect(results).toEqual([{ columns: ["a"], rows: [[1]], hasMore: false }]);
    expect(error).toBe(`Table '${database.name}.nope' doesn't exist`);
    expect((await readSchema()).objects).toEqual([]);
  });

  test("a transaction that nothing commits is rolled back, and says so", async () => {
    await prepare("CREATE TABLE t (a int)");
    expect(await query("BEGIN; INSERT INTO t VALUES (1); SELECT a FROM t")).toMatchObject({
      results: [{}, { changes: 1 }, { rows: [[1]] }],
      error: ROLLED_BACK,
    });
    expect((await query("BEGIN; INSERT INTO t VALUES (2); SELECT nope")).error).toStartWith("Unknown column");
    const steps = "INSERT INTO t VALUES (3); SAVEPOINT s; INSERT INTO t VALUES (4); ROLLBACK TO s";
    expect((await query(`START TRANSACTION; ${steps}; SELECT 1; COMMIT; SELECT 1`)).error).toBeUndefined();
    expect((await query(`BEGIN; ${steps}`)).error).toBe(ROLLED_BACK);
    expect((await query("BEGIN; COMMIT AND CHAIN")).error).toBe(ROLLED_BACK);
    expect((await query("SET autocommit = 0; INSERT INTO t VALUES (5)")).error).toBe(ROLLED_BACK);
    expect((await query("SELECT a FROM t")).results).toMatchObject([{ rows: [[3]] }]);
  });

  test("nothing is said about a transaction that is over", async () => {
    await prepare("CREATE TABLE t (a int)");
    // Dumps end like this.
    const text =
      "SET autocommit = 0; START TRANSACTION; INSERT INTO t VALUES (1); COMMIT; /*!40101 SET @a = 1 */;";
    expect((await query(text)).error).toBeUndefined();
    // This commits by itself.
    expect((await query("BEGIN; INSERT INTO t VALUES (2); CREATE TABLE u (a int)")).error).toBeUndefined();
    expect((await query("SELECT COUNT(*) FROM t")).results).toMatchObject([{ rows: [[2]] }]);
  });

  test("a routine can have statements in it, and return rows more than once", async () => {
    const { results, error } = await query(`
      CREATE TABLE t (a int);
      CREATE PROCEDURE fill(n int)
      BEGIN
        DECLARE i int DEFAULT 0;
        WHILE i < n DO
          IF i = 1 THEN INSERT INTO t VALUES (10); ELSE INSERT INTO t VALUES (i); END IF;
          SET i = i + 1;
        END WHILE;
        SELECT CASE WHEN n > 2 THEN 'many' ELSE 'few' END AS size;
        SELECT a FROM t;
      END;
      CALL fill(3);
      DELIMITER $$
      CREATE TRIGGER bigger BEFORE INSERT ON t FOR EACH ROW
        IF NEW.a < 5 THEN SET NEW.a = 5; END IF$$
      DELIMITER ;
      INSERT INTO t VALUES (1);
      SELECT MIN(a), MAX(a) FROM t WHERE a > 2
    `);
    expect(error).toBeUndefined();
    expect(results).toEqual([
      ...[{}, {}],
      { columns: ["size"], rows: [["many"]], hasMore: false },
      { columns: ["a"], rows: [[0], [10], [2]], hasMore: false },
      ...[{}, { changes: 1 }],
      { columns: ["MIN(a)", "MAX(a)"], rows: [[5, 10]], hasMore: false },
    ]);
  });

  test("a query that is stopped does not go on in the database", async () => {
    for (const text of ["SELECT SLEEP(60)", "SELECT BENCHMARK(1000000000000, SHA2('a', 256))"]) {
      const stopping = new AbortController();
      const running = query(`${text}; SELECT 1`, stopping.signal);
      while ((await database.countRunning(text.slice(0, 15))) === 0) await Bun.sleep(10);
      stopping.abort();
      expect(await running).toMatchObject({ results: [], error: expect.any(String) });
      const end = Date.now() + 1000;
      while ((await database.countRunning(text.slice(0, 15))) > 0 && Date.now() < end) await Bun.sleep(10);
      expect(await database.countRunning(text.slice(0, 15))).toBe(0);
    }
  });

  test.each<[string, Partial<MysqlOptions>, RegExp, boolean]>([
    ["another database", { database: "mp_dev_nope" }, /^Unknown database 'mp_dev_nope'$/, false],
    ["another port", { port: 1 }, /^Failed to connect to /, true],
    [
      "another password",
      { user: "mp_dev_nope", password: "x" },
      /^Access denied for user 'mp_dev_nope'/,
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
