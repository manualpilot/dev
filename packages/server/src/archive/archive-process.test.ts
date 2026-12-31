import { afterEach, beforeEach, expect, test } from "bun:test";
import { execFileSync } from "node:child_process";
import { chmodSync, mkdirSync, rmSync, symlinkSync, utimesSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import { createTemporaryDirectory } from "../test-repository.ts";
import { findUnreadable, listEntries } from "./archive-process.ts";
import { readZip } from "./test-zip.ts";
import { zip } from "./zip.ts";

let root: string;

beforeEach(() => {
  root = createTemporaryDirectory();
  for (const path of ["src/web/.git", "src/empty", "src/.git"])
    mkdirSync(join(root, path), { recursive: true });
  for (const path of ["src/.git/config", "src/web/.git/config", "src/web/ü 'b'\n"]) {
    writeFileSync(join(root, path), "text");
  }
  writeFileSync(join(root, "src/run"), "#!/bin/sh");
  chmodSync(join(root, "src/run"), 0o755);
});

afterEach(() => {
  chmodSync(join(root, "src/web"), 0o755);
  rmSync(root, { recursive: true });
});

function archive(path: string) {
  return readZip(Buffer.concat([...zip(listEntries(join(root, path)))]));
}

test("a directory is in its archive with all that is in it, but not what Git keeps there", () => {
  utimesSync(join(root, "src/run"), 1000, 1000);
  symlinkSync("../run", join(root, "src/web/link"));
  symlinkSync("web", join(root, "src/linked"));
  execFileSync("mkfifo", [join(root, "src/pipe")]);
  const entries = archive("src");
  expect([...entries.keys()]).toEqual([
    ...["src/", "src/empty/", "src/linked", "src/run"],
    ...["src/web/", "src/web/link", "src/web/ü 'b'\n"],
  ]);
  expect(entries.get("src/web/ü 'b'\n")?.content.toString()).toBe("text");
  expect(entries.get("src/run")).toMatchObject({ mode: 0o100755, seconds: 1000 });
  expect(entries.get("src/linked")).toMatchObject({ mode: 0o120777, content: Buffer.from("web") });
});

test("a link to a directory has what is in that, with the name of the link", () => {
  symlinkSync("src/web", join(root, "linked"));
  expect([...archive("linked").keys()]).toEqual(["linked/", "linked/ü 'b'\n"]);
});

test("what cannot be read stops the archive, and what is gone by then does not", () => {
  expect(findUnreadable(join(root, "src"))).toBeUndefined();
  const entries = listEntries(join(root, "src"));
  expect(entries.next().value?.path).toBe("src/");
  rmSync(join(root, "src/empty"), { recursive: true });
  expect([...entries].map(({ path }) => path)).toEqual(["src/run", "src/web/", "src/web/ü 'b'\n"]);

  expect(findUnreadable(join(root, "nope"))).toBe(join(root, "nope"));
  for (const path of ["src/run", "src/web"]) {
    chmodSync(join(root, path), 0);
    expect(findUnreadable(join(root, "src"))).toBe(join(root, path));
    expect(() => archive("src")).toThrow("EACCES");
    chmodSync(join(root, path), 0o755);
  }
});
