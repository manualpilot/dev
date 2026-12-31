import { afterEach, beforeEach, expect, mock, test } from "bun:test";
import { mkdirSync, rmSync, symlinkSync, writeFileSync } from "node:fs";
import os from "node:os";
import { join } from "node:path";
import { createTemporaryDirectory } from "../test-repository.ts";
import { EMPTY_CONFIG } from "./config.ts";
import {
  findMountChange,
  hasCredentials,
  listHomeLinks,
  listLinkedPaths,
  listProgramPaths,
  listProjectMounts,
  listUserMounts,
} from "./paths.ts";

const original = { ...os };

let root: string;
let home: string;
let config: string;
let places: { workspace: string; clone: string; configDirectory: string };

beforeEach(() => {
  root = createTemporaryDirectory();
  home = join(root, "home");
  config = join(home, ".config/mp-dev");
  places = {
    workspace: join(root, "code/app"),
    clone: join(root, "trees/app-main"),
    configDirectory: config,
  };
  for (const path of [
    "home/.config/mp-dev",
    "home/.ssh",
    "home/.cache/a",
    "code/app",
    "code/assets",
    "trees/app-main",
  ])
    mkdirSync(join(root, path), { recursive: true });
  mock.module("node:os", () => ({ ...original, homedir: () => home }));
});

afterEach(() => {
  mock.module("node:os", () => original);
  rmSync(root, { recursive: true });
});

const list = (parts: { read?: string[]; write?: string[]; devices?: string[] }) =>
  listProjectMounts({ ...EMPTY_CONFIG, ...parts }, places);

test("a path next to the workspace goes next to the clone", () => {
  expect(list({ read: ["../assets/"], write: ["~/.cache/a"] })).toEqual([
    { source: join(home, ".cache/a"), target: join(home, ".cache/a"), access: "write" },
    { source: join(root, "code/assets"), target: join(root, "trees/assets"), access: "read" },
  ]);
});

test("a sandbox never gets what leads out of it, also not through a link or in a directory", () => {
  symlinkSync(config, join(home, "link"));
  symlinkSync("/run/user", join(home, "sockets"));
  for (const path of [
    "~/.config/mp-dev",
    "~/.config",
    "~/link",
    "~/sockets",
    home,
    "/",
    "/run",
    "/proc/1",
    root,
  ])
    expect(() => list({ read: [path] })).toThrow(`A sandbox cannot have '${path}'`);
  expect(() => list({ read: ["~/nothing"] })).toThrow("There is no '~/nothing'");
  expect(() => listUserMounts(["~/.config"], config)).toThrow("A sandbox cannot have '~/.config'");
});

test("nothing can be where a sandbox can put a link", () => {
  mkdirSync(join(home, ".cache/a/b"));
  symlinkSync(join(home, ".cache/a/b"), join(home, "inside"));
  for (const path of ["~/.cache/a/b", "~/inside"])
    expect(() => list({ read: [path], write: ["~/.cache/a"] })).toThrow("the sandbox can write to");
  expect(() => list({ read: [join(places.clone, "../app-main")] })).toThrow("the sandbox can write to");
  expect(() => list({ write: [join(root, "trees")] })).toThrow("has the files of the session in it");
});

test("what the user lets a sandbox read cannot be there either", () => {
  mkdirSync(join(home, ".local/bin"), { recursive: true });
  const others = listUserMounts(["~/.local/bin"], config);
  const declare = (write: string[]) => () => listProjectMounts({ ...EMPTY_CONFIG, write }, places, others);
  expect(declare(["~/.cache/a"])).not.toThrow();
  // The next sandbox would get what a link in there leads to.
  expect(declare(["~/.local"])).toThrow(
    `'${home}/.local/bin' is in a directory that the sandbox can write to`,
  );
});

test("a device has to be one, and not something else with a path in /dev", () => {
  expect(list({ devices: ["/dev/null"] })).toEqual([
    { source: "/dev/null", target: "/dev/null", access: "device" },
  ]);
  for (const path of ["/dev/shm", "/dev/stdin", "/dev/nothing"])
    expect(() => list({ devices: [path] })).toThrow(`'${path}' is not a character device`);
});

test("credentials are known, whether a path is them or has them", () => {
  for (const path of ["~/.ssh", "~/.ssh/id_rsa", "~/.config/gh/", "~/.config"])
    expect(hasCredentials(path)).toBe(true);
  for (const path of ["~/.cache", "/usr", "../a"]) expect(hasCredentials(path)).toBe(false);
});

test("by default there are the programs of the user, with what they need", () => {
  const write = (path: string) => {
    mkdirSync(join(home, path, ".."), { recursive: true });
    writeFileSync(join(home, path), "");
  };
  const link = (target: string, path: string) => symlinkSync(join(home, target), join(home, path));
  mkdirSync(join(home, ".local/bin"), { recursive: true });
  write(".local/share/agent/versions/1");
  link(".local/share/agent/versions/1", ".local/bin/agent");
  write(".local/share/tools/lint/bin/lint");
  link(".local/share/tools/lint/bin/lint", ".local/bin/lint");
  write(".node/lib/node_modules/npm/bin/npm.js");
  mkdirSync(join(home, ".node/bin"));
  link(".node/lib/node_modules/npm/bin/npm.js", ".node/bin/npm");
  // This one has the keyrings of the user next to it.
  write(".local/other/tool");
  mkdirSync(join(home, "brew/Cellar"), { recursive: true });
  mkdirSync(join(home, "brew/bin"));
  link("gone", ".local/bin/broken");

  const path = [".local/bin", ".node/bin", "brew/bin", "missing", "app/node_modules/.bin"]
    .map((entry) => join(home, entry))
    .concat("/usr/bin", "/bin", "relative")
    .join(":");
  const toPaths = (entries: string[]) => entries.map((entry) => join(home, entry));
  expect(listProgramPaths(path, config)).toEqual(toPaths([".local/bin", ".node/bin", "brew"]));
  const linked = [".local/share/agent/versions/1", ".local/share/tools/lint", ".node/lib/node_modules"];
  expect(listLinkedPaths(["~/.local/bin", "~/.node/bin/"], path, config)).toEqual(toPaths(linked));
  // What the user leaves out has no links either, and an update only changes where they lead to.
  rmSync(join(home, ".local/bin/agent"));
  write(".local/share/agent/versions/2");
  link(".local/share/agent/versions/2", ".local/bin/agent");
  expect(listLinkedPaths(["~/.local/bin", "~/.local/share/tools"], path, config)).toEqual(
    toPaths([".local/share/agent/versions/2"]),
  );
});

test("a sandbox that runs only gets other mounts where they are safe and hide nothing", () => {
  const mount = (target: string, access: "read" | "write" | "device" = "read", source = target) => {
    return { source, target, access };
  };
  const [a, b] = [mount("/srv/a"), mount("/srv/b")];
  const find = (next: ReturnType<typeof mount>[]) => findMountChange([a, b], next, ["/home/me/trees/app"]);
  expect(find([a, b])).toEqual({ remove: [], add: [] });
  expect(find([b, mount("/srv/c", "write")])).toEqual({ remove: [a], add: [mount("/srv/c", "write")] });
  // The same place with something else in it.
  const other = mount("/srv/a", "read", "/srv/other");
  expect(find([other, b])).toEqual({ remove: [a], add: [other] });
  // A program could have put a link at the first two. The others have something in them that the sandbox has already.
  for (const target of ["/tmp/x", "/var/tmp/x", "/var", "/srv", "/home/me/trees"])
    expect(find([a, b, mount(target)])).toBeUndefined();
  expect(find([a, b, mount("/dev/kvm", "device")])).toBeUndefined();
});

test("what is in the home directory gets a link in that of the sandbox", () => {
  const mounts = listUserMounts(["~/.cache/a", "/usr/share"], config);
  expect(listHomeLinks(mounts, "/sandbox-home")).toEqual([
    { link: "/sandbox-home/.cache/a", target: join(home, ".cache/a") },
  ]);
});
