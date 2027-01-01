import { dirname, join } from "node:path";
import type { FileAccess } from "../file-access.ts";
import type { LanguageServerId } from "./types.ts";

interface Manifest {
  version?: unknown;
  dependencies?: Record<string, unknown>;
  devDependencies?: Record<string, unknown>;
  peerDependencies?: Record<string, unknown>;
}

/** In bytes. */
const MAX_MANIFEST_SIZE = 1024 * 1024;

/**
 * Finds the version of TypeScript that a file in a worktree is for: that of the nearest package that is installed, or
 * else the one that the nearest package.json asks for, or else the last one. Most of what differs between two versions is
 * in their defaults.
 */
export async function findTypeScript(
  worktree: string,
  path: string,
  access: Pick<FileAccess, "read" | "stat">,
): Promise<LanguageServerId> {
  const directories: string[] = [];
  for (let place = dirname(path); ; place = dirname(place)) {
    directories.push(join(worktree, place));
    if (place === ".") break;
  }
  const readManifest = async (file: string): Promise<Manifest | undefined> => {
    try {
      if ((await access.stat(file)).size > MAX_MANIFEST_SIZE) return;
      return JSON.parse((await access.read(file)).toString()) ?? undefined;
    } catch {}
  };
  for (const directory of directories) {
    const installed = await readManifest(join(directory, "node_modules/typescript/package.json"));
    const major = findMajor(installed?.version);
    if (major !== undefined) return toServer(major);
  }
  for (const directory of directories) {
    const { dependencies, devDependencies, peerDependencies } =
      (await readManifest(join(directory, "package.json"))) ?? {};
    const range = { ...peerDependencies, ...dependencies, ...devDependencies }.typescript;
    const major = findMajor(range);
    if (major !== undefined) return toServer(major);
  }
  return "typescript-7";
}

/** Finds the first number of a version, or that of the lowest one in a range. Some have none, such as "latest". */
function findMajor(version: unknown) {
  const major = /^(?:npm:[^ ]*@)?[\s~^>=<v]*(\d+)/.exec(String(version ?? ""))?.[1];
  return major === undefined ? undefined : Number(major);
}

function toServer(major: number): LanguageServerId {
  if (major < 6) return "typescript-5";
  return major === 6 ? "typescript-6" : "typescript-7";
}
