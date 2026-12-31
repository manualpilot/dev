import { afterEach, beforeEach, expect, test } from "bun:test";
import { execFileSync } from "node:child_process";
import {
  appendFileSync,
  mkdirSync,
  readdirSync,
  readFileSync,
  rmSync,
  symlinkSync,
  writeFileSync,
} from "node:fs";
import { join } from "node:path";
import { anyFile, filesIn } from "./file-access.ts";
import { createTemporaryDirectory } from "./test-repository.ts";

let root: string;
let clone: string;
let files: ReturnType<typeof filesIn>;

beforeEach(() => {
  root = createTemporaryDirectory();
  clone = join(root, "clone");
  for (const path of ["clone/src", "clone-other", "home"]) mkdirSync(join(root, path), { recursive: true });
  writeFileSync(join(clone, "a"), "inside");
  writeFileSync(join(root, "home/secret"), "outside");
  files = filesIn(clone);
});

afterEach(() => rmSync(root, { recursive: true }));

test("the files of the clone can be read and changed, also through a link", async () => {
  symlinkSync("../a", join(clone, "src/link"));
  expect((await files.read(join(clone, "src/link"))).toString()).toBe("inside");
  await files.write(join(clone, "src/link"), "new");
  expect(readFileSync(join(clone, "a"), "utf8")).toBe("new");
  expect(await files.isWritable(join(clone, "a"))).toBe(true);
  expect((await files.stat(join(clone, "a"))).size).toBe(3n);
});

test("a link that leads out of the clone is as good as gone, and what it leads to stays as it is", async () => {
  symlinkSync(join(root, "home/secret"), join(clone, "file"));
  symlinkSync(join(root, "home"), join(clone, "directory"));
  symlinkSync("../clone-other", join(clone, "similar"));
  writeFileSync(join(root, "clone-other/secret"), "outside");
  for (const path of ["file", "directory/secret", "similar/secret"].map((name) => join(clone, name))) {
    expect(files.stat(path)).rejects.toThrow("leads out of");
    expect(files.read(path)).rejects.toThrow("leads out of");
    expect(files.stream(path)).rejects.toThrow("leads out of");
    expect(files.isWritable(path)).rejects.toThrow("leads out of");
    expect(files.write(path, "changed")).rejects.toThrow("leads out of");
  }
  await Bun.sleep(20);
  expect(readFileSync(join(root, "home/secret"), "utf8")).toBe("outside");
  expect(readFileSync(join(root, "clone-other/secret"), "utf8")).toBe("outside");
});

test("a pipe does not keep the server waiting", async () => {
  execFileSync("mkfifo", [join(clone, "pipe")]);
  expect((await files.stat(join(clone, "pipe"))).isFile()).toBe(false);
  await expect(files.read(join(clone, "pipe"))).rejects.toThrow("is not a file");
  for (const access of [files, anyFile]) {
    await expect(access.stream(join(clone, "pipe"))).rejects.toThrow("is not a file");
  }
  await expect(files.write(join(clone, "pipe"), "")).rejects.toThrow();
});

test("a file comes bit by bit, up to where it ended at first", async () => {
  const countOpen = () => readdirSync("/proc/self/fd").length;
  const bytes = crypto.getRandomValues(new Uint8Array(600_000));
  writeFileSync(join(clone, "a"), bytes);
  writeFileSync(join(clone, "empty"), "");
  const before = countOpen();
  for (const access of [files, anyFile]) {
    const reader = (await access.stream(join(clone, "a"))).getReader();
    const chunks = [(await reader.read()).value ?? new Uint8Array()];
    expect(chunks[0]?.length).toBeLessThan(bytes.length);
    appendFileSync(join(clone, "a"), "more");
    for (let next = await reader.read(); !next.done; next = await reader.read()) chunks.push(next.value);
    expect(Buffer.concat(chunks).equals(bytes)).toBe(true);
    writeFileSync(join(clone, "a"), bytes);

    expect((await new Response(await access.stream(join(clone, "empty"))).bytes()).length).toBe(0);
    await (await access.stream(join(clone, "a"))).cancel();
    await expect(access.stream(join(clone, "src"))).rejects.toThrow("is not a file");
  }
  // None of them stays open.
  expect(countOpen()).toBe(before);
});
