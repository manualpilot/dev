import { afterAll, afterEach, beforeAll, describe, expect, test } from "bun:test";
import { createRedis, REDIS_SERVERS } from "../test-redis.ts";
import type { RedisOptions } from "./redis.ts";
import { respond } from "./redis-process.ts";
import type { Cell, DatabaseSchema, QueryAnswer } from "./types.ts";

const NEVER = new AbortController().signal;

describe.each(REDIS_SERVERS.filter(([, server]) => server))("%s", (_, server) => {
  let database: Awaited<ReturnType<typeof createRedis>>;

  beforeAll(async () => {
    database = await createRedis(server);
  });
  afterEach(() => database.client.send("FLUSHDB", []));
  afterAll(() => database?.drop());

  async function run(query: string, options = database.options) {
    const response = await respond({ kind: "query", options, query }, NEVER);
    if ("error" in response) throw new Error(response.error);
    return response.answer as QueryAnswer;
  }

  async function readSchema(options = database.options) {
    const response = await respond({ kind: "schema", options }, NEVER);
    if ("error" in response) throw new Error(response.error);
    return response.answer as DatabaseSchema;
  }

  /** The rows of each command that has some. */
  async function readRows(query: string) {
    const { results, error } = await run(query);
    expect(error).toBeUndefined();
    return results.flatMap((result) => ("rows" in result ? [result.rows] : []));
  }

  /** What the keys have that a command lists, by their names. */
  async function readValues(query: string) {
    const [result] = (await run(query)).results;
    if (!result || !("rows" in result)) throw new Error("There are no rows");
    return new Map(result.rows.map(([key], index) => [key, result.values?.[index]]));
  }

  test("the commands of a query run one after the other, up to the first that does not work", async () => {
    const { results, error, duration } = await run("SET a 1\nINCR a\n# DEL a\nHGETALL a\nDEL a");
    expect(results).toEqual([{}, { columns: ["value"], rows: [[2]], hasMore: false }]);
    expect(error).toStartWith("WRONGTYPE ");
    expect(duration).toBeGreaterThan(0);
    expect(await readRows("GET a")).toEqual([[["2"]]]);
  });

  test("every type of value shows as the server has it", async () => {
    await run(String.raw`
      HSET hash name "Ada \"L\"" "\xff" "\x00\xff"
      RPUSH list a b
      SADD set a
      ZADD zset 1.5 a inf b
      XADD stream 1-0 kind view page /a
    `);
    expect(
      await readRows("HGETALL hash\nLRANGE list 0 -1\nSMEMBERS set\nZRANGE zset 0 -1 WITHSCORES"),
    ).toEqual([
      [
        ["name", 'Ada "L"'],
        [
          { binary: "ff", size: 1 },
          { binary: "00ff", size: 2 },
        ],
      ],
      [["a"], ["b"]],
      [["a"]],
      [
        ["a", 1.5],
        ["b", { number: "inf" }],
      ],
    ]);
    expect((await run("XRANGE stream - +")).results).toEqual([
      { columns: ["id", "kind", "page"], rows: [["1-0", "view", "/a"]], hasMore: false },
    ]);
    expect(await readRows("XREAD STREAMS stream 0")).toEqual([[["stream", "1-0", "view", "/a"]]]);
  });

  test("a transaction shows what came of each command, and is discarded if nothing executes it", async () => {
    await run("SET a 1\nHSET b c d");
    expect(await readRows("MULTI\nINCR b\nHGETALL b\nINCR a\nEXEC")).toEqual([
      [["WRONGTYPE Operation against a key holding the wrong kind of value"]],
      [["c", "d"]],
      [[2]],
    ]);
    expect(await run("MULTI\nINCR a")).toMatchObject({
      results: [{}, {}],
      error: "The transaction was discarded, as nothing executes it",
    });
    expect((await run("MULTI\nINCR a\nNOPE\nEXEC")).error).toContain("unknown command");
    expect((await run("MULTI\nINCR a\nDISCARD")).error).toBeUndefined();
    expect(await readRows("GET a")).toEqual([[["2"]]]);
  });

  test("nothing runs if something is not written well, or would not end", async () => {
    expect(await run('SET a 1\nSET b {"c":1}')).toMatchObject({
      results: [],
      error: 'The quotes do not fit together in {"c":1}',
    });
    for (const command of ["MONITOR", "subscribe a", "client reply off"]) {
      const { results, error } = await run(`SET a 1\n${command}`);
      expect([results, error]).toEqual([
        [],
        `A query cannot use ${command.replace(/ (a|off)$/, "").toUpperCase()}`,
      ]);
    }
    expect(await readRows("EXISTS a")).toEqual([[[0]]]);
  });

  test("only a query that can change the keys has the schema read again", async () => {
    const isChanged = async (query: string) => (await run(query)).isSchemaChanged;
    expect(await isChanged("SET a 1")).toBe(true);
    expect(await isChanged("MULTI\nDEL a\nEXEC")).toBe(true);
    expect(await isChanged("EVAL \"return redis.call('SET', KEYS[1], 1)\" 1 a")).toBe(true);
    expect(await isChanged("GET a\nSELECT 0\nCONFIG GET port\nNOPE")).toBe(false);
    expect(await isChanged("# nothing")).toBe(false);
  });

  test("a list of keys has what is in each, whatever type it is", async () => {
    await run(String.raw`
      SET a:1 "one\ntwo"
      SET a:2 "\x00\xff"
      HSET a:3 10 x 9 "\xff"
      RPUSH a:4 b a b
      SADD a:5 b
      ZADD a:6 -inf z 1.5 10 2 9
      XADD a:7 1-0 kind view kind "b\"c"
      XADD a:7 2-0 page /
      SET a:8 '{"json": ["as it is"]}'
      SET "a:\xff" last
      SET b 1
    `);
    const { results } = await run("KEYS a:*\nSCAN 0 MATCH b COUNT 1000\nGET b");
    const toTable = (columns: string[], ...rows: Cell[][]) => ({ columns, rows, hasMore: false });
    expect(results).toEqual([
      {
        ...toTable(["key"], ...["a:1", "a:2", "a:3", "a:4", "a:5", "a:6", "a:7", "a:8"].map((key) => [key]), [
          { binary: "613aff", size: 3 },
        ]),
        values: [
          "one\ntwo",
          { binary: "00ff", size: 2 },
          toTable(["field", "value"], ["10", "x"], ["9", { binary: "ff", size: 1 }]),
          toTable(["value"], ["b"], ["a"], ["b"]),
          toTable(["member"], ["b"]),
          toTable(["member", "score"], ["z", { number: "-inf" }], ["10", 1.5], ["9", 2]),
          toTable(["id", "kind", "kind", "page"], ["1-0", "view", 'b"c', null], ["2-0", null, null, "/"]),
          '{"json": ["as it is"]}',
          "last",
        ],
      },
      { ...toTable(["key"], ["b"]), values: ["1"] },
      toTable(["value"], ["1"]),
    ]);
  });

  test("the keys are read in the database that they are in, and not in a transaction", async () => {
    await run("SET a here");
    const { options } = database;
    const main = { ...options, database: 0 };
    const query = `SELECT ${options.database}\nKEYS a\nSELECT 0\nKEYS mp_dev_test:${options.database}`;
    const { results } = await run(query, main);
    expect(results.flatMap((result) => ("rows" in result ? [result.values] : []))).toEqual([["here"], ["1"]]);
    expect((await run("MULTI\nKEYS a\nEXEC")).results.at(-1)).toEqual({
      columns: ["key"],
      rows: [["a"]],
      hasMore: false,
    });
  });

  test("only so much of a value shows, and less if there are more keys", async () => {
    await database.client.send("SET", ["text", "ä".repeat(20_000)]);
    await database.client.send("SET", ["binary", "\0".repeat(20_000)]);
    await run(
      `EVAL "for i = 1, 3000 do redis.call('RPUSH', 'list', i) redis.call('SADD', 'set', 'm' .. i) end" 0`,
    );
    await database.client.send("HSET", ["hash", ...[1, 2, 3].flatMap((i) => [`${i}`, "x".repeat(8000)])]);
    const values = await readValues("KEYS *");
    expect(values.get("text")).toBe(`${"ä".repeat(5000)}…`);
    expect(values.get("binary")).toEqual({ binary: "00".repeat(32), size: 20_000 });
    expect(values.get("list")).toMatchObject({ rows: { length: 100, 99: ["100"] }, hasMore: true });
    expect(values.get("set")).toMatchObject({ rows: { length: 100 }, hasMore: true });
    expect(values.get("hash")).toMatchObject({ rows: { length: 2 }, hasMore: true });

    await run(`EVAL "for i = 1, 5000 do redis.call('SET', 'many:' .. i, ('x'):rep(3000)) end" 0`);
    const many = await readValues("KEYS many:*");
    expect(many.size).toBe(5000);
    expect([...many.values()].every((value) => value === `${"x".repeat(2000)}…`)).toBe(true);
  });

  test("the schema has the keys by their prefixes, and what the server can do", async () => {
    await run(String.raw`
      SET user:1 a
      HSET user:2 a b
      RPUSH "with \"quotes\" and \xff" a
      ZADD scores 1 a
    `);
    const { objects, settings, keys, commands } = await readSchema();
    expect(objects).toEqual([
      { type: "prefix", name: "user:" },
      { type: "key", name: "scores", detail: "zset" },
      { type: "key", name: String.raw`with \"quotes\" and \xff`, detail: "list" },
    ]);
    expect(keys).toEqual(["scores", "user:1", "user:2", String.raw`with \"quotes\" and \xff`]);
    expect(settings).toContain("maxmemory");
    const names = commands?.map(({ name }) => name);
    expect(names).toEqual(expect.arrayContaining(["CONFIG GET", "GET", "XRANGE"]));
    expect(names).not.toContain("SUBSCRIBE");
    expect(commands?.find(({ name }) => name === "ZRANGE")).toMatchObject({
      options: expect.arrayContaining(["BYSCORE", "WITHSCORES"]),
      hasKey: true,
    });
  });

  test("the schema says how many keys there are if that is more than it has", async () => {
    await run(`EVAL "for i = 1, 7000 do redis.call('SET', 'n:' .. i, i) end" 0`);
    const { objects, keys } = await readSchema();
    expect(keys).toHaveLength(5000);
    expect(objects).toEqual([
      { type: "prefix", name: "n:" },
      { type: "group", name: "…", detail: "5,000 of 7,000 keys" },
    ]);
  });

  test("a user who is only allowed to read keys still gets to see them", async () => {
    const user = `mp_dev_test_${crypto.randomUUID().slice(0, 8)}`;
    const reader: RedisOptions = { ...database.options, user, password: "p@s:s/w?o#r%d" };
    await database.client.send("ACL", [
      ...["SETUSER", user, "on", `>${reader.password}`, "~*"],
      ...["+scan", "+type", "+get", "+select"],
    ]);
    try {
      await run("SET a 1");
      expect(await readSchema(reader)).toEqual({
        objects: [{ type: "key", name: "a", detail: "string" }],
        functions: [],
        settings: [],
        keys: ["a"],
        commands: [],
      });
      expect(await run("GET a", reader)).toMatchObject({ results: [{ rows: [["1"]] }] });
      expect((await run("DEL a", reader)).error).toContain("no permissions");
      // It can find them, but not read all of them.
      const [table] = (await run("SCAN 0", reader)).results;
      expect(table).toMatchObject({ rows: [["a"]], values: [expect.stringContaining("no permissions")] });
      const wrong = { ...reader, password: "nope" };
      expect(await respond({ kind: "check", options: wrong }, NEVER)).toEqual({
        error: expect.stringContaining("WRONGPASS"),
      });
    } finally {
      await database.client.send("ACL", ["DELUSER", user]);
    }
  });

  test("a server that is not there is something else than a database that is not", async () => {
    const check = (options: Partial<RedisOptions>) =>
      respond({ kind: "check", options: { ...database.options, ...options } }, NEVER);
    expect(await check({})).toEqual({ answer: null });
    expect(await check({ database: 999_999 })).toEqual({ error: "ERR DB index is out of range" });
    expect(await check({ host: "127.0.0.1", port: 1 })).toEqual({
      error: "connect ECONNREFUSED 127.0.0.1:1",
      isUnavailable: true,
    });
    expect(await check({ host: "/nope/redis.sock" })).toMatchObject({ isUnavailable: true });
  });

  test("a command that waits stops with its connection", async () => {
    const stopping = new AbortController();
    const { options } = database;
    const waiting = respond({ kind: "query", options, query: "SET a 1\nBLPOP nothing 0" }, stopping.signal);
    while ((await database.countRunning("BLPOP")) === 0) await Bun.sleep(5);
    stopping.abort();
    expect(await waiting).toMatchObject({ answer: { results: [{}], error: "Connection closed" } });
    while ((await database.countRunning("BLPOP")) > 0) await Bun.sleep(5);
  });
});
