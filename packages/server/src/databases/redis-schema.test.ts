import { expect, test } from "bun:test";
import { groupKeys, toCommands } from "./redis-schema.ts";

/** The names of the prefixes, and those of the other keys. */
function group(...names: string[]) {
  const objects = groupKeys(names);
  const list = (type: string) => objects.filter((object) => object.type === type).map(({ name }) => name);
  const [prefixes, keys] = [list("prefix"), list("key")];
  expect(objects.map(({ name }) => name)).toEqual([...prefixes, ...keys]);
  return [prefixes, keys];
}

test("the keys with the same start are one prefix, and the others come after those, all in order", () => {
  expect(group("b10", "b9", "user:1", "user:2:cart", "user", "a:x", "a:y", "config:site")).toEqual([
    ["a:", "user:"],
    ["b9", "b10", "config:site", "user"],
  ]);
});

test("a prefix is as long as it can be, up to a colon", () => {
  expect(group("a:b:c:10", "a:b:c:11")).toEqual([["a:b:c:"], []]);
  expect(group("a:b:1", "a:b:2", "a:c")).toEqual([["a:"], []]);
  expect(group("a:b:", "a:b:c")).toEqual([["a:b:"], []]);
  expect(group("a:", ":", "::b", "")).toEqual([[":"], ["", "a:"]]);
  const long = ":".repeat(50_000);
  expect(group(`${long}a`, `${long}b`)).toEqual([[long], []]);
});

test("a command has the words that can be in it, and says where it has keys", () => {
  const key = { type: "key" };
  const token = (token: string) => ({ type: "pure-token", token });
  const commands = toCommands({
    set: {
      arguments: [
        key,
        { type: "string" },
        { type: "oneof", arguments: [token("NX"), token("xx"), token("NX")] },
      ],
    },
    mget: { arguments: [{ ...key, flags: ["multiple"] }] },
    mset: { arguments: [{ type: "block", flags: ["multiple"], arguments: [key, { type: "string" }] }] },
    xread: {
      arguments: [
        { type: "integer", token: "COUNT" },
        { type: "block", token: "STREAMS", arguments: [{ ...key, flags: ["multiple"] }] },
      ],
    },
    xadd: { arguments: [key, token("*")] },
    config: { subcommands: { "config|get": { arguments: [{ type: "string" }] } } },
    ping: {},
    monitor: {},
    "_ft.safeadd": {},
  });
  expect(commands).toEqual([
    { name: "CONFIG GET", options: [] },
    { name: "MGET", options: [], hasKey: true, hasMoreKeys: true },
    { name: "MSET", options: [], hasKey: true },
    { name: "PING", options: [] },
    { name: "SET", options: ["NX", "XX"], hasKey: true },
    { name: "XADD", options: [], hasKey: true },
    { name: "XREAD", options: ["COUNT", "STREAMS"], hasMoreKeys: true },
  ]);
});
