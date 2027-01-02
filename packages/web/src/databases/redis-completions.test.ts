import { expect, test } from "bun:test";
import type { DatabaseSchema } from "@manualpilot/mp-dev-server/databases";
import { suggestRedis } from "./redis-completions.ts";

const KEYS = ["user:1", "user:full name", "\\xff"];
const SCHEMA: DatabaseSchema = {
  objects: [
    { type: "prefix", name: "user:" },
    { type: "key", name: "\\xff", detail: "string" },
  ],
  keys: KEYS,
  functions: [],
  settings: ["maxmemory", "port"],
  commands: [
    { name: "CONFIG GET", options: [] },
    { name: "CONFIG SET", options: [] },
    { name: "ECHO", options: [] },
    { name: "MGET", options: [], hasKey: true, hasMoreKeys: true },
    { name: "OBJECT ENCODING", options: [], hasKey: true },
    { name: "SET", options: ["NX", "EX"], hasKey: true },
    { name: "XREAD", options: ["COUNT", "STREAMS"], hasMoreKeys: true },
  ],
};
const COMMANDS = SCHEMA.commands?.map(({ name }) => name) ?? [];

/** The suggestions for the place of the | in a text. */
function at(text: string, schema: DatabaseSchema | undefined = SCHEMA) {
  const whole = text.replace("|", "");
  const { items, start, end, isExpected } = suggestRedis(whole, text.indexOf("|"), schema);
  const labels = items.map(({ label }) => label);
  return { items, labels, isExpected, replaced: whole.slice(start, end) };
}

test.each(["|", "G|", "GET a\n|", "GET a\n  G|\nGET b", "# a\n|"])("a command comes first: %s", (text) => {
  expect(at(text)).toMatchObject({ labels: COMMANDS, isExpected: false });
});

test("the words are written like those that are there already, or else like what is typed", () => {
  expect(at("ec|").labels).toContain("echo");
  expect(at("config |")).toMatchObject({ labels: ["get", "set"], isExpected: true });
  expect(at("CONFIG g|")).toMatchObject({ labels: ["GET", "SET"], replaced: "g" });
  expect(at("set a b |").labels).toEqual(["nx", "ex"]);
});

test("a key comes where the command has one", () => {
  for (const text of ["SET |", "SET us|", "object encoding |", "MGET |", "GET a\nSET | b"]) {
    expect(at(text)).toMatchObject({ labels: KEYS, isExpected: true });
  }
  expect(at("SET user:|")).toMatchObject({ labels: KEYS, replaced: "user:" });
  expect(at("MGET a |")).toMatchObject({ labels: KEYS, isExpected: false });
  expect(at("XREAD COUNT 1 |").labels).toEqual(["STREAMS", ...KEYS]);
  expect(at("SET a |").labels).toEqual(["NX", "EX"]);
  expect(at("ECHO |").labels).toEqual([]);
  expect(at("NOPE |").labels).toEqual([]);
});

test("a key is in quotes if it has to be, or if it is typed in them", () => {
  const inserts = (text: string) => at(text).items.map(({ label, insert = label }) => insert);
  expect(inserts("SET |")).toEqual(["user:1", '"user:full name"', '"\\xff"']);
  expect(inserts('SET "us|"')).toEqual(['"user:1"', '"user:full name"', '"\\xff"']);
  expect(at('SET "us|"').replaced).toBe('"us"');
  expect(at('SET "user:full na|').replaced).toBe('"user:full na');
  expect(at('SET "a b"|').labels).toEqual([]);
});

test("a setting comes after CONFIG GET and CONFIG SET, but not in the place of its value", () => {
  expect(at("CONFIG GET |")).toMatchObject({ labels: ["maxmemory", "port"], isExpected: true });
  expect(at("config get port |").labels).toEqual(["maxmemory", "port"]);
  expect(at("CONFIG SET ma|").labels).toEqual(["maxmemory", "port"]);
  expect(at("CONFIG SET port |").labels).toEqual([]);
});

test("nothing comes in a comment or a text, or before the server has said what it knows", () => {
  for (const text of ["# S|", "SET a 'b |"]) expect(at(text).labels).toEqual([]);
  expect(suggestRedis("SET ", 4, undefined).items).toEqual([]);
});
