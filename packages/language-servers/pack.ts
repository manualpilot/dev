import { mkdir, mkdtemp, rename, rm } from "node:fs/promises";
import { tmpdir } from "node:os";
import { basename, join } from "node:path";
import { $ } from "bun";
import servers from "./servers.json";

interface Download {
  url: string;
  sha256: string;
}

/** A server in servers.json, by the name of its archive. */
interface LanguageServer {
  /** Globs for the files that it needs, from the directory that the download has them in. */
  files: string[];
  /** By the platform, or "any" if they are the same for all. */
  downloads: Partial<Record<Platform | "any", Download>>;
}

const PLATFORMS = ["x64", "arm64"] as const;
type Platform = (typeof PLATFORMS)[number];

const ARCHIVES = join(import.meta.dir, "archives");
/** In milliseconds. The downloads are large. */
const TIMEOUT = 10 * 60 * 1000;
/** They are downloaded again with each release, so this goes for the size and not for the time. */
const LEVEL = 19;

/**
 * Downloads the language servers for a platform, and packs each into the archive that the build of the server embeds.
 * One that is there already stays, unless it is for another version or platform.
 */
async function packServers(platform: Platform) {
  await mkdir(ARCHIVES, { recursive: true });
  const wanted = Object.entries(servers as Record<string, LanguageServer>).map(([name, server]) => {
    const download = server.downloads[platform] ?? server.downloads.any;
    if (!download) throw new Error(`There is no ${name} for ${platform}`);
    return { name, files: server.files, download };
  });
  await Promise.all(
    wanted.map(async ({ name, files, download }) => {
      const archive = join(ARCHIVES, `${name}.tar.zst`);
      const stamp = Bun.file(join(ARCHIVES, `${name}.json`));
      const contents = JSON.stringify({ files, download });
      const isPacked = (await Bun.file(archive).exists()) && (await stamp.exists());
      if (isPacked && (await stamp.text()) === contents) return;
      const size = await pack(archive, files, download);
      await stamp.write(contents);
      console.log(`${name} for ${platform}: ${(size / 1024 / 1024).toFixed(1)} MB`);
    }),
  );
}

/** Returns the size of the archive, in bytes. */
async function pack(archive: string, files: readonly string[], { url, sha256 }: Download) {
  const directory = await mkdtemp(join(tmpdir(), "mp-dev-language-server-"));
  try {
    const response = await fetch(url, { signal: AbortSignal.timeout(TIMEOUT) });
    if (!response.ok) throw new Error(`${url} answered ${response.status}`);
    const bytes = await response.bytes();
    const actual = new Bun.CryptoHasher("sha256").update(bytes).digest("hex");
    if (actual !== sha256) throw new Error(`${url} has the checksum ${actual}, and not ${sha256}`);

    const source = join(directory, "source");
    await mkdir(source);
    if (/\.(tgz|tar\.gz)$/.test(url)) {
      // All of them have their files in one directory.
      await $`tar -xz --strip-components=1 -C ${source} < ${bytes}`.quiet();
    } else {
      // Only the program itself, which has the name of the archive.
      const program = join(source, basename(archive, ".tar.zst"));
      await Bun.write(program, Bun.gunzipSync(bytes));
      await $`chmod 755 ${program}`;
    }
    const paths = files.flatMap((pattern) => [...new Bun.Glob(pattern).scanSync({ cwd: source })]).sort();
    if (paths.length === 0) throw new Error(`${url} has none of ${files.join(", ")}`);
    const options = ["--owner=0", "--group=0", "--numeric-owner", "--mtime=@0", "--mode=u=rwX,go=rX"];
    const tar = await $`tar -c ${options} -C ${source} -- ${paths}`.quiet().arrayBuffer();
    const packed = await Bun.zstdCompress(tar, { level: LEVEL });
    // Not in its place before it is complete.
    await Bun.write(`${archive}.part`, packed);
    await rename(`${archive}.part`, archive);
    return packed.length;
  } finally {
    await rm(directory, { recursive: true });
  }
}

const [platform = process.arch] = process.argv.slice(2);
const known = PLATFORMS.find((name) => name === platform);
if (!known) {
  console.error(`There are no language servers for ${platform}, only for ${PLATFORMS.join(" and ")}`);
  process.exit(1);
}
await packServers(known);
