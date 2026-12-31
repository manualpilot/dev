import { existsSync, lstatSync, readdirSync, readlinkSync, realpathSync, statSync } from "node:fs";
import { homedir } from "node:os";
import { basename, delimiter, dirname, isAbsolute, join, normalize, relative, resolve } from "node:path";
import { expandHome } from "../directories.ts";
import { ConfigError, type SandboxConfig } from "./config.ts";

/** A path of this computer that a sandbox has. */
export interface Mount {
  /** Without links. */
  source: string;
  /** Where it is in the sandbox. */
  target: string;
  access: "read" | "write" | "device";
}

/** What is different between two lists of mounts. */
export interface MountChange {
  remove: readonly Mount[];
  add: readonly Mount[];
}

/** Where programs in a sandbox can put links, so that nothing can be mounted there anymore once they run. */
const SHARED_PLACES = ["/tmp", "/var/tmp"];

/** What every sandbox has already, or has one of its own of. */
const SYSTEM_PLACES = ["/usr", "/etc", "/bin", "/sbin", "/lib", "/lib64"];
const OWN_PLACES = ["/proc", "/dev", "/run", "/sys", "/sandbox-home"];

/** What gives a way out of the sandbox, whoever has it. */
const DANGEROUS_PLACES = [
  "/run/docker.sock",
  "/run/containerd",
  "/run/user",
  "/run/dbus",
  "/run/systemd",
  "/proc",
  "/sys",
];

/** Where programs keep what gives access to something else, from the home directory. */
const CREDENTIALS = [
  ".aws",
  ".azure",
  ".cargo/credentials.toml",
  ".claude",
  ".claude.json",
  ".codex",
  ".config/chromium",
  ".config/gcloud",
  ".config/gh",
  ".config/google-chrome",
  ".config/op",
  ".docker",
  ".git-credentials",
  ".gnupg",
  ".kube",
  ".local/share/keyrings",
  ".mozilla",
  ".netrc",
  ".npmrc",
  ".password-store",
  ".pypirc",
  ".ssh",
  ".terraform.d",
  ".vault-token",
];

/** Whether a path is a directory, or something in it. */
export function isInside(path: string, directory: string) {
  return path === directory || path.startsWith(directory.endsWith("/") ? directory : `${directory}/`);
}

/**
 * Finds the path without links that a sandbox can have in place of another one. Throws a ConfigError if there is none,
 * or if it would be a way out. That has the name that the user knows it by.
 */
function resolveSource(path: string, name: string, configDirectory: string) {
  let source: string;
  try {
    source = realpathSync(path);
  } catch {
    throw new ConfigError(`There is no '${name}'`);
  }
  if (isDangerous(source, configDirectory)) throw new ConfigError(`A sandbox cannot have '${name}'`);
  return source;
}

/** Finds what of the user's own a sandbox can read. Throws a ConfigError if it cannot have one of them. */
export function listUserMounts(paths: readonly string[], configDirectory: string): Mount[] {
  return paths.map((path) => {
    const target = normalize(expandHome(path));
    if (!isAbsolute(target)) throw new ConfigError(`'${path}' is not a full path`);
    checkTarget(target, path);
    return {
      source: resolveSource(target, path, configDirectory),
      target: trimSlash(target),
      access: "read",
    };
  });
}

/**
 * Finds what a project declares, with the workspace that its paths start from, and the clone that they go next to. The
 * others are what the sandbox has besides that. Throws a ConfigError if a sandbox cannot have one of them.
 */
export function listProjectMounts(
  { read, write, devices }: Pick<SandboxConfig, "read" | "write" | "devices">,
  { workspace, clone, configDirectory }: { workspace: string; clone: string; configDirectory: string },
  others: readonly Mount[] = [],
): Mount[] {
  const toMount = (path: string, access: "read" | "write"): Mount => {
    const target = path.startsWith("../") ? resolve(clone, path) : normalize(expandHome(path));
    checkTarget(target, path);
    const from = path.startsWith("../") ? resolve(workspace, path) : target;
    return { source: resolveSource(from, path, configDirectory), target: trimSlash(target), access };
  };
  const written = write.map((path) => toMount(path, "write"));
  const mounts = [...written, ...read.map((path) => toMount(path, "read"))];
  for (const mount of [...mounts, ...others]) {
    // A sandbox could put a link there, and the next one would get what that leads to.
    const isShared = written.some(
      (other) =>
        other !== mount && (isInside(mount.source, other.source) || isInside(mount.target, other.target)),
    );
    if (isShared || isInside(mount.source, clone) || isInside(mount.target, clone))
      throw new ConfigError(`'${mount.target}' is in a directory that the sandbox can write to`);
    // The same goes for the clone itself.
    if (mount.access === "write" && isInside(clone, mount.source))
      throw new ConfigError(`'${mount.target}' has the files of the session in it`);
  }
  return [...mounts, ...devices.map(toDevice)];
}

/**
 * Finds what has to change in a sandbox that runs. Returns undefined if that can only be done in a new one. The others are
 * the places that it has besides the mounts.
 */
export function findMountChange(
  current: readonly Mount[],
  next: readonly Mount[],
  others: readonly string[],
): MountChange | undefined {
  const isIn = (mounts: readonly Mount[], { source, target, access }: Mount) =>
    mounts.some((other) => other.source === source && other.target === target && other.access === access);
  const remove = current.filter((mount) => !isIn(next, mount));
  const add = next.filter((mount) => !isIn(current, mount));
  const stays = next.filter((mount) => isIn(current, mount)).map(({ target }) => target);
  const isPossible = [...remove, ...add].every(
    ({ target, access }) =>
      access !== "device" &&
      !SHARED_PLACES.some((place) => isInside(target, place)) &&
      // It would hide what is in there, or take it along.
      ![...stays, ...others, ...SHARED_PLACES, ...SYSTEM_PLACES].some((place) => isInside(place, target)),
  );
  return isPossible ? { remove, add } : undefined;
}

function toDevice(path: string): Mount {
  const target = normalize(path);
  // Without this, a link would be a way around the checks of the files.
  if (!lstatSync(target, { throwIfNoEntry: false })?.isCharacterDevice())
    throw new ConfigError(`'${path}' is not a character device`);
  return { source: target, target, access: "device" };
}

/** Whether a path has credentials in it, or is one of them. It does not matter if it does not exist. */
export function hasCredentials(path: string) {
  const full = trimSlash(normalize(expandHome(path)));
  return CREDENTIALS.map((name) => join(homedir(), name)).some(
    (place) => isInside(full, place) || isInside(place, full),
  );
}

/** Finds the directories in PATH with programs of the user, which a sandbox can read by default. */
export function listProgramPaths(path = process.env.PATH ?? "", configDirectory = "") {
  const places = listDirectories(path).map((directory) => {
    const prefix = dirname(directory);
    // The programs of Homebrew need each other.
    return existsSync(join(prefix, "Cellar")) ? prefix : directory;
  });
  return selectPlaces(places, configDirectory);
}

/**
 * Finds what the programs in some paths need besides those, which is where the links in the directories in PATH lead to.
 * That can be another place after each update of a program.
 */
export function listLinkedPaths(
  paths: readonly string[],
  path = process.env.PATH ?? "",
  configDirectory = "",
) {
  const known = paths.map((place) => trimSlash(normalize(expandHome(place))));
  const isKnown = (place: string) => known.some((other) => isInside(place, other));
  const directories = listDirectories(path);
  const linked = directories
    .filter((directory) => isKnown(directory) && !existsSync(join(dirname(directory), "Cellar")))
    .flatMap((directory) => listLinks(directory))
    .filter((program) => !isKnown(program))
    .map((program) => toPackage(program, directories));
  return selectPlaces(linked, configDirectory);
}

function listDirectories(path: string) {
  return path
    .split(delimiter)
    .filter((entry) => isAbsolute(entry) && !isScriptPath(entry))
    .map((entry) => trimSlash(normalize(entry)))
    .filter((entry) => !isInside(entry, "/snap") && isDirectory(entry));
}

/** Leaves out what a sandbox has already or cannot have, and what is in another one of the places. */
function selectPlaces(places: readonly string[], configDirectory: string) {
  const usable = [...new Set(places)].filter((place) => {
    const source = tryResolve(place);
    if (source === undefined || isDangerous(source, configDirectory)) return false;
    return !SYSTEM_PLACES.some((system) => isInside(source, system));
  });
  return usable.filter((place) => !usable.some((other) => other !== place && isInside(place, other))).sort();
}

/** Bun adds these to PATH for the scripts of a package. */
export function isScriptPath(entry: string) {
  return /\/node_modules\/\.bin\/?$|\/bun-node-[^/]*$/.test(entry);
}

/** Finds the directory with all that a program needs, as well as a path can tell. */
function toPackage(program: string, directories: readonly string[]) {
  const directory = dirname(program);
  // The user can have left that directory out.
  if (directories.includes(directory)) return program;
  const modules = /^.*?\/node_modules(?=\/)/.exec(program)?.[0];
  if (modules !== undefined) return modules;
  if (basename(directory) !== "bin") return program;
  const prefix = dirname(directory);
  // One such as ~/.local has much more than the program.
  return dirname(prefix) === homedir() || isInside(homedir(), prefix) ? directory : prefix;
}

/** Where the links in a directory lead to in the end. */
function listLinks(directory: string) {
  try {
    return readdirSync(directory, { withFileTypes: true })
      .filter((entry) => entry.isSymbolicLink())
      .flatMap(({ name }) => tryResolve(join(directory, name)) ?? []);
  } catch {
    return [];
  }
}

/** The path that a file is really at, for one that can be a link to a file that is not there yet. */
export function findLinkTarget(path: string) {
  try {
    return resolve(dirname(path), readlinkSync(path));
  } catch {
    return path;
  }
}

/** Also if it has something dangerous in it. */
function isDangerous(source: string, configDirectory: string) {
  const places = [...DANGEROUS_PLACES, configDirectory]
    .filter(Boolean)
    .map((place) => tryResolve(place) ?? place);
  if (places.some((place) => isInside(source, place) || isInside(place, source))) return true;
  // The whole home directory, or more.
  return isInside(tryResolve(homedir()) ?? homedir(), source);
}

function checkTarget(target: string, path: string) {
  if (OWN_PLACES.some((place) => isInside(target, place)) || target === "/")
    throw new ConfigError(`A sandbox cannot have '${path}'`);
}

function tryResolve(path: string) {
  try {
    return realpathSync(path);
  } catch {}
}

function isDirectory(path: string) {
  return statSync(path, { throwIfNoEntry: false })?.isDirectory() ?? false;
}

/** For a normalized path, which has one slash at its end at most. */
function trimSlash(path: string) {
  return path.length > 1 && path.endsWith("/") ? path.slice(0, -1) : path;
}

/** The links that make what is in the real home directory show up in that of the sandbox: from there, to the target. */
export function listHomeLinks(mounts: readonly Mount[], sandboxHome: string) {
  return mounts.flatMap(({ target }) => {
    const path = relative(homedir(), target);
    return path === "" || path.startsWith("..") || isAbsolute(path)
      ? []
      : [{ link: join(sandboxHome, path), target }];
  });
}
