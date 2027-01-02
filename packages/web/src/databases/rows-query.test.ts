import { expect, test } from "bun:test";
import type { DatabaseObject } from "@manualpilot/mp-dev-server/databases";
import { toRowsQuery } from "./rows-query.ts";

const SOURCE = { id: 3, name: "app", location: "app", revision: 0 };
const sqlite = { ...SOURCE, kind: "sqlite" } as const;
const redis = { ...SOURCE, kind: "redis" } as const;

test("only what has rows has a query for them", () => {
  const toQuery = (type: DatabaseObject["type"]) =>
    toRowsQuery({ source: sqlite, object: { type, name: "a" } });
  expect(toQuery("table")).toBe("SELECT * FROM a LIMIT 100");
  expect(toQuery("view")).toBe("SELECT * FROM a LIMIT 100");
  expect(toQuery("index")).toBeUndefined();
  expect(toRowsQuery({ source: redis, object: { type: "group", name: "…" } })).toBeUndefined();
});

test("a prefix has the command that finds its keys, whatever is in its name", () => {
  const toPattern = (name: string) =>
    /^SCAN 0 MATCH (.*) COUNT 1000000$/.exec(
      toRowsQuery({ source: redis, object: { type: "prefix", name } }) ?? "",
    )?.[1];
  expect(toPattern("user:")).toBe("user:*");
  expect(toPattern("a b:")).toBe('"a b:*"');
  expect(toPattern("a*?[b]:")).toBe(String.raw`"a\\*\\?\\[b]:*"`);
  // Between double quotes, this is one backslash, one quote and one byte.
  expect(toPattern(String.raw`\\\"\xff:`)).toBe(String.raw`"\\\\\"\xff:*"`);
});

test("a key has the command for its type", () => {
  const toQuery = (name: string, detail: string) =>
    toRowsQuery({ source: redis, object: { type: "key", name, detail } });
  expect(toQuery("a", "string")).toBe("GET a");
  expect(toQuery("user:1", "hash")).toBe("HSCAN user:1 0 COUNT 100");
  expect(toQuery("a", "set")).toBe("SSCAN a 0 COUNT 100");
  expect(toQuery("a", "list")).toBe("LRANGE a 0 99");
  expect(toQuery("a", "zset")).toBe("ZRANGE a 0 99 WITHSCORES");
  expect(toQuery("a", "stream")).toBe("XRANGE a - + COUNT 100");
  expect(toQuery("a", "json")).toBe("JSON.GET a");
  expect(toQuery("a", "MBbloom--")).toBe("TYPE a");
  expect(toQuery("a:b c", "string")).toBe('GET "a:b c"');
  expect(toQuery("\\xff", "string")).toBe('GET "\\xff"');
  expect(toQuery("", "string")).toBe('GET ""');
});
