import { expect, test } from "bun:test";
import { answerQuery } from "./dns.ts";

function createQuery(name: string, type = 1) {
  const labels = name.split(".").flatMap((label) => [label.length, ...Buffer.from(label)]);
  // The id, a query that wants recursion, one question, and one record for EDNS, which the answer leaves out.
  return Buffer.from([0x12, 0x34, 1, 0x20, 0, 1, 0, 0, 0, 0, 0, 1, ...labels, 0, 0, type, 0, 1, 0, 0, 41]);
}

const find = (name: string) => (name === "full.test" ? undefined : "198.18.0.7");

test("a name gets its address, whatever its case is", () => {
  const names: string[] = [];
  const answer = answerQuery(createQuery("Example.COM"), (name) => {
    names.push(name);
    return "198.18.1.2";
  });
  expect(names).toEqual(["example.com"]);
  expect(answer?.subarray(0, 12).toString("hex")).toBe("123481800001000100000000");
  expect(answer?.subarray(-16).toString("hex")).toBe("c00c000100010000003c0004c6120102");
});

test("there are no other records, and the answer says so without an error", () => {
  const answer = answerQuery(createQuery("example.com", 28), find);
  expect(answer?.subarray(2, 8).toString("hex")).toBe("818000010000");
});

test("what is wrong with a query is in the answer", () => {
  const code = (query: Buffer) => (answerQuery(query, find)?.readUInt8(3) ?? 0) & 0xf;
  expect(code(createQuery("full.test"))).toBe(2);
  expect(code(createQuery("a b.test"))).toBe(3);
  expect(code(createQuery("example.com").subarray(0, 20))).toBe(1);
  expect(answerQuery(Buffer.from("short"), find)).toBeUndefined();
  // It never answers an answer.
  expect(answerQuery(answerQuery(createQuery("a.test"), find) ?? Buffer.alloc(0), find)).toBeUndefined();
});
