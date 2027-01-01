import { afterEach, beforeEach, expect, test } from "bun:test";
import { mkdirSync, readdirSync, rmSync, statSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import servers from "@manualpilot/mp-dev-language-servers/servers.json";
import { createTemporaryDirectory } from "../test-repository.ts";
import { type BundleName, cleanBundle, openBundle } from "./bundle.ts";

let directory: string;
beforeEach(() => {
  directory = createTemporaryDirectory();
});
afterEach(() => rmSync(directory, { recursive: true }));

test.each([
  ["typescript-7", "lib/tsc", "lib/lib.dom.d.ts"],
  ["typescript-6", "lib/tsserver.js", "lib/lib.dom.d.ts"],
  ["typescript-5", "lib/tsserver.js", "lib/lib.dom.d.ts"],
  ["typescript-language-server", "lib/cli.mjs", "package.json"],
  ["ty", "ty", "ty"],
  ["rust-analyzer", "rust-analyzer", "rust-analyzer"],
] as const)("%s is unpacked with the version in its name", async (name, program, other) => {
  const path = await openBundle(directory).find(name);
  expect(path).toBe(join(directory, servers[name].directory));
  expect(servers[name].directory).toEndWith(`-${servers[name].version}`);
  for (const file of [program, other]) expect(statSync(join(path, file)).size).toBeGreaterThan(100);
  // Nothing else is left.
  expect(readdirSync(directory)).toEqual([servers[name].directory]);
});

test("those that are programs can run", async () => {
  const bundle = openBundle(directory);
  for (const [name, program] of [
    ["typescript-7", "lib/tsc"],
    ["ty", "ty"],
    ["rust-analyzer", "rust-analyzer"],
  ] as const) {
    const { stdout } = Bun.spawnSync([join(await bundle.find(name), program), "--version"]);
    expect(stdout.toString()).toMatch(/\d/);
  }
});

test("each is unpacked only once, also for many at the same time", async () => {
  const bundle = openBundle(join(directory, "new"));
  const name: BundleName = "typescript-language-server";
  const paths = await Promise.all([
    bundle.find(name),
    bundle.find(name),
    openBundle(join(directory, "new")).find(name),
  ]);
  expect(new Set(paths).size).toBe(1);
  const before = statSync(paths[0]).ino;
  expect(statSync(await openBundle(join(directory, "new")).find(name)).ino).toBe(before);
  expect(readdirSync(join(directory, "new"))).toHaveLength(1);
});

test("one that does not fit on the disk fails, and can be tried again", async () => {
  const path = join(directory, "file");
  writeFileSync(path, "");
  const bundle = openBundle(path);
  expect(bundle.find("typescript-language-server")).rejects.toThrow();
  await bundle.find("typescript-language-server").catch(() => {});
  rmSync(path);
  expect(await bundle.find("typescript-language-server")).toStartWith(path);
});

test("only what belongs to these versions stays after an update", async () => {
  for (const name of ["ty-1.0.0", "ty-1.5.0", ".partial-1", "typescript-7.1.2"])
    mkdirSync(join(directory, name, "lib"), { recursive: true });
  await cleanBundle(directory);
  expect(readdirSync(directory).sort()).toEqual(["ty-1.5.0", "typescript-7.1.2"]);
  await cleanBundle(join(directory, "none"));
});
