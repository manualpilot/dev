import { existsSync } from "node:fs";
import { mkdir, open, readdir, rename, rm } from "node:fs/promises";
import { join } from "node:path";
import servers from "@manualpilot/mp-dev-language-servers/servers.json";

/** One of the parts of the bundle, which has an archive of its own. */
export type BundleName = keyof typeof servers;

/** In development, these are only there after `bun run language-servers`, so nothing else should depend on them. */
const ARCHIVES: Record<BundleName, () => Promise<{ default: string }>> = {
  "typescript-7": () =>
    import("@manualpilot/mp-dev-language-servers/typescript-7.tar.zst", { with: { type: "file" } }),
  "typescript-6": () =>
    import("@manualpilot/mp-dev-language-servers/typescript-6.tar.zst", { with: { type: "file" } }),
  "typescript-5": () =>
    import("@manualpilot/mp-dev-language-servers/typescript-5.tar.zst", { with: { type: "file" } }),
  "typescript-language-server": () =>
    import("@manualpilot/mp-dev-language-servers/typescript-language-server.tar.zst", {
      with: { type: "file" },
    }),
  ty: () => import("@manualpilot/mp-dev-language-servers/ty.tar.zst", { with: { type: "file" } }),
  "rust-analyzer": () =>
    import("@manualpilot/mp-dev-language-servers/rust-analyzer.tar.zst", { with: { type: "file" } }),
};

/** What a part has in its name until it is complete. */
const TEMPORARY = ".partial-";

/** Where the language servers go, from the directory that the server keeps its files in. */
export function getBundleDirectory(configDirectory: string) {
  return join(configDirectory, "language-servers");
}

/** The language servers that come with the server. Each part is unpacked to the directory when it is first used. */
export function openBundle(directory: string) {
  const unpacking = new Map<BundleName, Promise<string>>();

  const unpack = async (name: BundleName) => {
    const target = join(directory, servers[name].directory);
    if (existsSync(target)) return target;
    const { default: archive } = await ARCHIVES[name]();
    await mkdir(directory, { recursive: true, mode: 0o700 });
    const temporary = join(directory, `${TEMPORARY}${crypto.randomUUID()}`);
    try {
      const tar = await Bun.zstdDecompress(await Bun.file(archive).bytes());
      await new Bun.Archive(tar).extract(temporary);
      await flush(temporary);
      await rename(temporary, target);
      await flushPath(directory);
    } catch (error) {
      await rm(temporary, { recursive: true, force: true });
      // Another server can have been first.
      if (!existsSync(target)) throw error;
    }
    return target;
  };

  return {
    /** Returns the directory of a part, which is never there in part. */
    find: (name: BundleName) => {
      const found = unpacking.get(name) ?? unpack(name);
      unpacking.set(name, found);
      // The next one tries again, as the disk can have been full.
      found.catch(() => unpacking.delete(name));
      return found;
    },
  };
}

/** Deletes what is left of other versions, and of what was not complete. No other server may use the directory. */
export async function cleanBundle(directory: string) {
  const own = new Set(Object.values(servers).map((server) => server.directory));
  const names = await readdir(directory).catch(() => []);
  const old = names.filter((name) => !own.has(name));
  await Promise.all(old.map((name) => rm(join(directory, name), { recursive: true, force: true })));
}

/** Waits until all files in a directory are on the disk. */
async function flush(directory: string) {
  const entries = await readdir(directory, { withFileTypes: true, recursive: true });
  for (const { parentPath, name } of entries) await flushPath(join(parentPath, name));
  await flushPath(directory);
}

async function flushPath(path: string) {
  const handle = await open(path);
  try {
    await handle.sync();
  } finally {
    await handle.close();
  }
}
