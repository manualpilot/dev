import { expect, test } from "bun:test";
import { type Reply, toResults } from "./redis-replies.ts";
import type { Cell } from "./types.ts";

const bytes = (text: string) => Buffer.from(text);

/** The tables that show for a reply, each as the names of its columns and its rows. */
function toTables(command: string, reply: Reply) {
  return toResults(command.split(" "), reply).map((result) =>
    "rows" in result ? [result.columns, result.rows, ...(result.hasMore ? ["more"] : [])] : result,
  );
}

test("one value is a table of its own, unless it only says that the command worked", () => {
  expect(toTables("SET a 1", "OK")).toEqual([{}]);
  expect(toTables("GET a", bytes("OK"))).toEqual([[["value"], [["OK"]]]]);
  expect(toTables("GET a", null)).toEqual([[["value"], [[null]]]]);
  expect(toTables("GET a", bytes("42"))).toEqual([[["value"], [["42"]]]]);
  expect(toTables("GET a", Buffer.from([0, 255]))).toEqual([[["value"], [[{ binary: "00ff", size: 2 }]]]]);
  expect(toTables("PING", "PONG")).toEqual([[["value"], [["PONG"]]]]);
});

test("a number shows as it is, or says that it is not exact", () => {
  const toCell = (reply: Reply) => toTables("INCR a", reply)[0];
  const isShown = (cell: Cell) => [["value"], [[cell]]];
  expect(toCell(42)).toEqual(isShown(42));
  expect(toCell(0.1)).toEqual(isShown(0.1));
  expect(toCell(1e300)).toEqual(isShown(1e300));
  expect(toCell(Infinity)).toEqual(isShown({ number: "inf" }));
  expect(toCell(-Infinity)).toEqual(isShown({ number: "-inf" }));
  expect(toCell(12345678901234567890n)).toEqual(isShown({ number: "12345678901234567890" }));
  expect(toCell(2 ** 62)).toEqual(isShown({ number: "≈4611686018427388000" }));
});

test("a list has a row for each item, with a column for each part of it", () => {
  expect(toTables("lrange a 0 -1", [bytes("x"), bytes("y")])).toEqual([[["value"], [["x"], ["y"]]]]);
  expect(toTables("SMEMBERS a", [])).toEqual([[["member"], []]]);
  expect(toTables("ZRANGE a 0 -1 WITHSCORES", [[bytes("x"), 1.5]])).toEqual([
    [["member", "score"], [["x", 1.5]]],
  ]);
  expect(toTables("TS.RANGE a - +", [[1000, 1.5]])).toEqual([[["time", "value"], [[1000, 1.5]]]]);
  expect(
    toTables("GEOPOS a x y", [
      [1, 2],
      [3, 4],
    ]),
  ).toEqual([
    [
      ["1", "2"],
      [
        [1, 2],
        [3, 4],
      ],
    ],
  ]);
  expect(toTables("GEOPOS a x y", [[1, 2], null])).toEqual([[["value"], [["[1,2]"], [null]]]]);
  const nested = [1, [bytes("a"), [Buffer.from([255])], Infinity], { b: bytes("c") }];
  expect(toTables("EVAL script 0", nested)).toEqual([
    [["value"], [[1], [`["a",["x'ff'"],"inf"]`], ['{"b":"c"}']]],
  ]);
});

test("a map has a row for each name, also if that is not a text", () => {
  expect(toTables("HGETALL a", { x: bytes("1"), y: bytes("2") })).toEqual([
    [
      ["field", "value"],
      [
        ["x", "1"],
        ["y", "2"],
      ],
    ],
  ]);
  expect(toTables("HGETALL a", {})).toEqual([[["field", "value"], []]]);
  const error = Object.assign(new Error("not a text"), { reply: [[Buffer.from([255]), bytes("1")]] });
  expect(toTables("HGETALL a", error)).toEqual([[["field", "value"], [[{ binary: "ff", size: 1 }, "1"]]]]);
  expect(
    toTables("XINFO GROUPS a", [
      { name: bytes("one"), pending: 1 },
      { name: bytes("two"), lag: 2 },
    ]),
  ).toEqual([
    [
      ["name", "pending", "lag"],
      [
        ["one", 1, null],
        ["two", null, 2],
      ],
    ],
  ]);
});

test("a scan shows what it found, and its cursor if there is more", () => {
  const found = [bytes("x"), bytes("1"), bytes("y"), bytes("2")];
  const pairs = [
    ["x", "1"],
    ["y", "2"],
  ];
  expect(toTables("HSCAN a 0", [bytes("0"), found])).toEqual([[["field", "value"], pairs]]);
  expect(toTables("ZSCAN a 0", [bytes("7"), found])).toEqual([
    [["cursor"], [["7"]]],
    [["member", "score"], pairs, "more"],
  ]);
  expect(toTables("HSCAN a 0 novalues", [bytes("0"), found.slice(0, 2)])).toEqual([
    [["field"], [["x"], ["1"]]],
  ]);
  expect(toTables("SCAN 0", [bytes("0"), []])).toEqual([[["key"], []]]);
});

test("keys come in the order of their numbers", () => {
  const found = ["a:10", "a:9:b", "a:9", "a"].map(bytes);
  const table = [["key"], [["a"], ["a:9"], ["a:9:b"], ["a:10"]]];
  expect(toTables("KEYS *", found)).toEqual([table]);
  expect(toTables("scan 0", [bytes("0"), found])).toEqual([table]);
  expect(toResults(["KEYS", "*"], [bytes('a "b"'), Buffer.from([255])])).toMatchObject([
    { keys: [bytes('a "b"'), Buffer.from([255])] },
  ]);
  expect(toTables("SMEMBERS a", found)[0]).toMatchObject({ 1: [["a:10"], ["a:9:b"], ["a:9"], ["a"]] });
});

test("the entries of a stream have a column for each field, also one that is there twice", () => {
  const entries = [
    [bytes("1-0"), [bytes("a"), bytes("1"), bytes("b"), bytes("2"), bytes("a"), bytes("3")]],
    [bytes("2-0"), [bytes("c"), bytes("4")]],
    [bytes("3-0"), null],
  ];
  const rows = [
    ["1-0", "1", "2", "3", null],
    ["2-0", null, null, null, "4"],
    ["3-0", null, null, null, null],
  ];
  expect(toTables("XRANGE s - +", entries)).toEqual([[["id", "a", "b", "a", "c"], rows]]);
  expect(toTables("XREAD STREAMS s 0", { s: entries })).toEqual([
    [["key", "id", "a", "b", "a", "c"], rows.map((row) => ["s", ...row])],
  ]);
  expect(toTables("XCLAIM s g c 0 1-0 JUSTID", [bytes("1-0")])).toEqual([[["value"], [["1-0"]]]]);
  const many = Array.from({ length: 60 }, (_, index) => [
    bytes(`${index}-0`),
    [bytes(`f${index}`), bytes("x")],
  ]);
  expect(toTables("XRANGE s - +", many)[0]).toMatchObject([["id", "fields"], { 0: ["0-0", '["f0","x"]'] }]);
});

test("only so many rows show, and INFO has one for each line", () => {
  const [result] = toResults(
    ["LRANGE"],
    Array.from({ length: 1001 }, () => bytes("x")),
  );
  expect(result).toMatchObject({ rows: { length: 1000 }, hasMore: true });
  const [keys] = toResults(
    ["KEYS"],
    Array.from({ length: 10_001 }, (_, index) => bytes(`a:${index}`)),
  );
  expect(keys).toMatchObject({ rows: { length: 10_000, 9999: ["a:9999"] }, hasMore: true });
  const [entries] = toResults(
    ["XRANGE"],
    Array.from({ length: 1001 }, () => [bytes("1-0"), []]),
  );
  expect(entries).toMatchObject({ rows: { length: 1000 }, hasMore: true });
  expect(toTables("INFO", bytes("# Server\r\nredis_version:8.0.0\r\nexecutable:/a:b\r\n\r\n"))).toEqual([
    [
      ["field", "value"],
      [
        ["redis_version", "8.0.0"],
        ["executable", "/a:b"],
      ],
    ],
  ]);
});
