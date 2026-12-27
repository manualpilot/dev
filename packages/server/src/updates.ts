import type { Database } from "bun:sqlite";
import { chmod, mkdtemp, rename, rm, stat } from "node:fs/promises";
import { dirname, join } from "node:path";
import { Elysia } from "elysia";
import { readBuild } from "./build.ts" with { type: "macro" };
import { isServiceProcess, restartService } from "./service.ts";

/** Whether there is a newer release than the one that runs, as of the last check, and whether it can be installed. */
export interface Updates {
  /** Only a release has one. */
  version: string | null;
  /** This and the time of the check, in milliseconds since 1970, are null before the first one. */
  latestVersion: string | null;
  checkedAt: number | null;
  /** Whether the last check is so long ago that there should be another without anyone asking for it. */
  isCheckDue: boolean;
  isAvailable: boolean;
  /** Only the service can install an update, as systemd has to start the new version. */
  isService: boolean;
  /** This stays true until the service restarts. */
  isInstalling: boolean;
  /** Why the update was not installed, until the next check. */
  installError: string | null;
}

interface UpdateOptions {
  version?: string | null;
  releaseUrl?: string;
  /** The tests have another one, as this is about the service of whoever runs them. */
  systemctl?: string | null;
  /** What an update replaces. There is none in development. */
  executable?: string;
}

interface Release {
  version: string;
  assets: readonly Asset[];
}

/** A file of a release, as GitHub describes it. */
interface Asset {
  name: string;
  browser_download_url: string;
  /** As in "sha256:0123456789abcdef". */
  digest: string | null;
}

const BUILD = readBuild();
const LATEST_RELEASE = "https://api.github.com/repos/manualpilot/develop/releases/latest";
/** GitHub refuses requests without a name. */
const HEADERS = { "User-Agent": "mp-develop" };
/** The name of the executable in the archive of a release. */
const EXECUTABLE = "mp-develop";

/** In milliseconds. */
const CHECK_INTERVAL = 24 * 60 * 60 * 1000;
const CHECK_TIMEOUT = 15 * 1000;
const DOWNLOAD_TIMEOUT = 30 * 60 * 1000;

/** Looks for new releases, keeps what it finds in the database, and installs them. There should be only one of these. */
export function openUpdates(
  db: Database,
  {
    version = BUILD.version,
    releaseUrl = LATEST_RELEASE,
    systemctl = Bun.which("systemctl"),
    executable = Bun.isStandaloneExecutable ? process.execPath : undefined,
  }: UpdateOptions = {},
) {
  const find = db.query<{ latestVersion: string; checkedAt: number }, []>(
    "SELECT latest_version AS latestVersion, checked_at AS checkedAt FROM update_check",
  );
  const save = db.query<null, [{ latest: string; now: number }]>(
    `INSERT INTO update_check (id, latest_version, checked_at) VALUES (1, $latest, $now)
     ON CONFLICT (id) DO UPDATE SET latest_version = excluded.latest_version, checked_at = excluded.checked_at`,
  );

  /** The one that is going on, for all who ask for one in the meantime. */
  let checking: Promise<Release> | undefined;
  let isInstalling = false;
  let installError: string | null = null;

  // A build without a version can have a database that is too new for any release.
  const isNewer = (latest: string) => version !== null && Bun.semver.order(latest, version) > 0;

  /** Only a check that works counts. */
  const check = () => {
    installError = null;
    checking ??= fetchRelease(releaseUrl)
      .then((release) => {
        save.run({ latest: release.version, now: Date.now() });
        return release;
      })
      .finally(() => {
        checking = undefined;
      });
    return checking;
  };

  /** Installs the latest release, which can be newer than the last check knows, and restarts the service. */
  const installLatest = async () => {
    if (!executable || !systemctl || !(await isServiceProcess(systemctl)))
      throw new Error("this is not the service");
    const release = await check();
    if (!isNewer(release.version)) throw new Error(`${release.version} is not newer than ${version}`);
    console.log(`Updating from ${version} to ${release.version}`);
    await replaceExecutable(executable, release);
    await restartService(systemctl);
  };

  return {
    read: async (): Promise<Updates> => {
      const { latestVersion, checkedAt } = find.get() ?? { latestVersion: null, checkedAt: null };
      return {
        version,
        latestVersion,
        checkedAt,
        isCheckDue: checkedAt === null || Date.now() - checkedAt >= CHECK_INTERVAL,
        isAvailable: latestVersion !== null && isNewer(latestVersion),
        isService: !!executable && !!systemctl && (await isServiceProcess(systemctl)),
        isInstalling,
        installError,
      };
    },
    check,
    /** Does not wait until it is done, as the download can take longer than a request may. */
    install: () => {
      if (isInstalling) return;
      isInstalling = true;
      installLatest().catch((error) => {
        console.error(error);
        isInstalling = false;
        installError = describeError(error, executable);
      });
    },
  };
}

/** The API to look for a new release and to install it, under /updates. */
export function createUpdatesApi(updates: ReturnType<typeof openUpdates>) {
  return new Elysia({ prefix: "/updates" })
    .get("/", () => updates.read())
    .post("/check", async ({ status }) => {
      try {
        await updates.check();
      } catch (error) {
        console.error(error);
        return status(502, { error: "GitHub did not send the latest version" });
      }
      return updates.read();
    })
    .post("/install", () => {
      updates.install();
      return updates.read();
    });
}

async function fetchRelease(url: string): Promise<Release> {
  const response = await fetch(url, { headers: HEADERS, signal: AbortSignal.timeout(CHECK_TIMEOUT) });
  if (!response.ok) throw new Error(`${url} answered with ${response.status}`);
  const { tag_name: tag, assets } = (await response.json()) as { tag_name: string; assets: Asset[] };
  // The first releases have a prefix.
  const [, version] = /^v?(\d+\.\d+\.\d+)$/.exec(tag) ?? [];
  if (version === undefined) throw new Error(`${tag} is not a version`);
  return { version, assets };
}

/** Puts the executable of a release in the place of another, which can go on running. */
async function replaceExecutable(executable: string, { assets }: Release) {
  const name = `mp-develop-linux-${process.arch}.tar.gz`;
  const asset = assets.find((asset) => asset.name === name);
  if (!asset) throw new Error(`the release has no ${name}`);
  const { mode } = await stat(executable);
  // In the same directory, so that it can be moved in one step. There is always a whole executable that way.
  const directory = await mkdtemp(join(dirname(executable), ".mp-develop-"));
  try {
    const archive = join(directory, name);
    await download(asset, archive);
    const tar = Bun.spawn(["tar", "-xzf", archive, "-C", directory, EXECUTABLE], {
      stdio: ["ignore", "ignore", "inherit"],
    });
    if (await tar.exited) throw new Error(`tar stopped with code ${tar.exitCode}`);
    const next = join(directory, EXECUTABLE);
    await chmod(next, mode & 0o777);
    await rename(next, executable);
  } finally {
    await rm(directory, { recursive: true, force: true });
  }
}

/** Saves a file of a release, and throws if it is not the one that was released. */
async function download({ browser_download_url: url, digest }: Asset, path: string) {
  const response = await fetch(url, { headers: HEADERS, signal: AbortSignal.timeout(DOWNLOAD_TIMEOUT) });
  if (!response.ok || !response.body) throw new Error(`${url} answered with ${response.status}`);
  const hasher = new Bun.CryptoHasher("sha256");
  const writer = Bun.file(path).writer();
  try {
    for await (const chunk of response.body) {
      hasher.update(chunk);
      await writer.write(chunk);
    }
  } finally {
    await writer.end();
  }
  if (`sha256:${hasher.digest("hex")}` !== digest)
    throw new Error(`${url} does not have the digest ${digest}`);
}

function describeError(error: unknown, executable: string | undefined) {
  const { code } = error as NodeJS.ErrnoException;
  if (code === "EACCES" || code === "EPERM" || code === "EROFS")
    return `The server is not allowed to replace ${executable}`;
  return "The update could not be installed";
}
