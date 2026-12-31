import { dlopen, read } from "bun:ffi";
import { existsSync } from "node:fs";
import { dirname } from "node:path";

/** A path of this computer to make a copy of the mount for. */
export interface Tree {
  source: string;
  isReadOnly: boolean;
}

export interface MountRequest {
  /** The paths in the sandbox that go, the deepest one first. */
  remove: readonly string[];
  /** The paths that come, each with the place of its tree among the open files. */
  add: readonly { target: string; isDirectory: boolean; file: number }[];
}

// From linux/fcntl.h and linux/mount.h.
const AT_FDCWD = -100;
const AT_REMOVEDIR = 0x200;
const AT_EMPTY_PATH = 0x1000;
const AT_RECURSIVE = 0x8000;
const OPEN_TREE_CLONE = 1;
const OPEN_TREE_CLOEXEC = 0o2000000;
const MOVE_MOUNT_F_EMPTY_PATH = 4;
const MOUNT_ATTR_RDONLY = 1n;
const MOUNT_ATTR_NOSUID = 2n;
const MOUNT_ATTR_NODEV = 4n;
const MS_PRIVATE = 1n << 18n;
const MNT_DETACH = 2;
const UMOUNT_NOFOLLOW = 8;
const S_IFREG = 0o100000;
const EEXIST = 17;

const NOTHING = new Uint8Array(1);

function openLibrary() {
  return dlopen("libc.so.6", {
    open_tree: { args: ["int", "ptr", "u32"], returns: "int" },
    mount_setattr: { args: ["int", "ptr", "u32", "ptr", "u64"], returns: "int" },
    move_mount: { args: ["int", "ptr", "int", "ptr", "u32"], returns: "int" },
    umount2: { args: ["ptr", "int"], returns: "int" },
    mkdirat: { args: ["int", "ptr", "u32"], returns: "int" },
    mknodat: { args: ["int", "ptr", "u32", "u64"], returns: "int" },
    unlinkat: { args: ["int", "ptr", "int"], returns: "int" },
    __errno_location: { args: [], returns: "ptr" },
  }).symbols;
}

/**
 * Does one half of adding a path to a sandbox that runs. No process can do both: the first half needs a namespace that
 * has the files of this computer, and the second one that of the sandbox, with all rights in it.
 *
 * With "clone", it makes copies of mounts that are nowhere yet, prints their numbers among its open files, and keeps them
 * until its input ends. With "change", it puts those that it gets in their places, and takes others away.
 */
export async function runMountProcess([role, content = ""]: readonly string[]) {
  if (role === "change") return changeMounts(JSON.parse(content));
  const trees: Tree[] = JSON.parse(content);
  const files = trees.map(({ source, isReadOnly }) =>
    cloneMount(source, {
      set: MOUNT_ATTR_NOSUID | MOUNT_ATTR_NODEV | (isReadOnly ? MOUNT_ATTR_RDONLY : 0n),
      flags: AT_RECURSIVE,
    }),
  );
  await Bun.write(Bun.stdout, `${JSON.stringify(files)}\n`);
  await Bun.stdin.text();
}

function changeMounts({ remove, add }: MountRequest) {
  const library = openLibrary();
  // The root of the sandbox is read-only. This is a copy of its mount which is not, and which no program can see.
  const root = cloneMount("/", { clear: MOUNT_ATTR_RDONLY });
  for (const target of remove) {
    // What has a file in there open can go on with that.
    check(library.umount2(toText(target), MNT_DETACH | UMOUNT_NOFOLLOW), `umount ${target}`);
    // The empty file or directory that it was on. In another mount there is none in the root, or it is not empty.
    for (const flags of [AT_REMOVEDIR, 0]) library.unlinkat(root, toText(target.slice(1)), flags);
  }
  for (const { target, isDirectory, file } of add) {
    if (!existsSync(target)) createMountPoint(root, target, isDirectory);
    const result = library.move_mount(file, NOTHING, AT_FDCWD, toText(target), MOVE_MOUNT_F_EMPTY_PATH);
    check(result, `mount ${target}`);
  }
}

/** Makes an empty file or directory below the root, with the directories that it goes in. */
function createMountPoint(root: number, target: string, isDirectory: boolean) {
  const library = openLibrary();
  const create = (path: string, isParent: boolean) => {
    const name = toText(path.slice(1));
    const result = isParent
      ? library.mkdirat(root, name, 0o755)
      : library.mknodat(root, name, S_IFREG | 0o644, 0);
    if (result < 0 && readErrno() !== EEXIST) check(result, `create ${path}`);
  };
  const parents: string[] = [];
  for (let path = dirname(target); path !== "/"; path = dirname(path)) parents.unshift(path);
  for (const path of parents) create(path, true);
  create(target, isDirectory);
}

/** Copies the mount that has a path, from there on. Returns its number among the open files. */
function cloneMount(path: string, { set = 0n, clear = 0n, flags = 0 }) {
  const library = openLibrary();
  const file = library.open_tree(AT_FDCWD, toText(path), OPEN_TREE_CLONE | OPEN_TREE_CLOEXEC | flags);
  check(file, `copy the mount of ${path}`);
  // What is mounted there later stays outside.
  const attributes = new BigUint64Array([set, clear, MS_PRIVATE, 0n]);
  const size = attributes.byteLength;
  check(library.mount_setattr(file, NOTHING, AT_EMPTY_PATH | flags, attributes, size), `change ${path}`);
  return file;
}

function toText(path: string) {
  return Buffer.from(`${path}\0`);
}

function readErrno() {
  const place = openLibrary().__errno_location();
  return place === null ? 0 : read.i32(place, 0);
}

function check(result: number, task: string) {
  if (result < 0) throw new Error(`could not ${task}: error ${readErrno()}`);
}
