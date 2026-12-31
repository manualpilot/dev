import { expect, test } from "bun:test";
import { readZip } from "./test-zip.ts";
import { type ZipEntry, zip } from "./zip.ts";

const FILE = 0o100644;

function file(path: string, chunks: Uint8Array[], size = 0): ZipEntry {
  return { path, mode: FILE, modified: 0, content: { size, read: () => chunks } };
}

test("a file has all of its parts, and the archive has no part that is much larger than one", () => {
  const chunks = [100_000, 1, 70_000].map((length) => crypto.getRandomValues(new Uint8Array(length)));
  // With this many bytes, the format has other places for the numbers. There can also be less by now.
  for (const size of [170_001, 5e9]) {
    const parts = [...zip([file("a", chunks, size), file("empty", []), file("b", [Buffer.from("b")])])];
    expect(Math.max(...parts.map(({ length }) => length))).toBeLessThan(101_000);
    const entries = readZip(Buffer.concat(parts));
    expect([...entries.keys()]).toEqual(["a", "empty", "b"]);
    expect(entries.get("a")?.content.equals(Buffer.concat(chunks))).toBe(true);
    expect(entries.get("empty")?.content.length).toBe(0);
    expect(entries.get("b")?.content.toString()).toBe("b");
  }
});

test("a time that the format does not have is the next one that it has", () => {
  const times = [-1e12, 0, 1_000_999, Date.UTC(2100, 0), Date.UTC(3000, 0)];
  const entries = times.map((modified, index) => ({ ...file(`${index}`, []), modified }));
  const found = readZip(Buffer.concat([...zip(entries)])).values();
  expect([...found].map(({ seconds }) => seconds)).toEqual([0, 0, 1000, 0x7fffffff, 0x7fffffff]);
});

test("there can be nothing in an archive, or more than what the format had room for at first", () => {
  expect(readZip(Buffer.concat([...zip([])])).size).toBe(0);
  const entries = Array.from({ length: 70_000 }, (_, index) => ({
    ...{ path: `${index}/`, mode: 0o040755, modified: 0, content: new Uint8Array() },
  }));
  const found = readZip(Buffer.concat([...zip(entries)]));
  expect(found.size).toBe(70_000);
  expect(found.get("69999/")?.mode).toBe(0o040755);
});
