import type { Database } from "bun:sqlite";
import { afterEach, beforeEach, expect, spyOn, test } from "bun:test";
import { chmodSync, existsSync, mkdirSync, readdirSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import { treaty } from "@elysiajs/eden";
import type { Server } from "bun";
import { createApi } from "./api.ts";
import { openDatabase } from "./database.ts";
import { createTemporaryDirectory } from "./test-repository.ts";
import { openUpdates } from "./updates.ts";

const ARCHIVE = `mp-develop-linux-${process.arch}.tar.gz`;
const DAY = 24 * 60 * 60 * 1000;

let root: string;
let db: Database;
/** Takes the place of GitHub. */
let releases: Server<undefined>;
/** What it answers with. */
let release: { tag: string; status: number; name: string; digest?: string };
/** How often it was asked for the latest release. */
let checks: number;
let executable: string;
let errors: ReturnType<typeof spyOn<Console, "error">>;

beforeEach(async () => {
  root = createTemporaryDirectory();
  db = openDatabase(":memory:");
  checks = 0;
  release = { tag: "1.10.0", status: 200, name: ARCHIVE };
  errors = spyOn(console, "error").mockImplementation(() => {});
  spyOn(console, "log").mockImplementation(() => {});

  mkdirSync(join(root, "bin"));
  executable = join(root, "bin/develop");
  writeFileSync(executable, "old", { mode: 0o700 });

  mkdirSync(join(root, "release"));
  writeFileSync(join(root, "release/mp-develop"), "new", { mode: 0o755 });
  const archive = join(root, ARCHIVE);
  await Bun.$`tar -czf ${archive} -C ${join(root, "release")} mp-develop`;
  const digest = `sha256:${new Bun.CryptoHasher("sha256").update(readFileSync(archive)).digest("hex")}`;

  releases = Bun.serve({
    port: 0,
    routes: {
      "/latest": () => {
        checks++;
        const { tag, status, name } = release;
        const url = `${releases.url}${ARCHIVE}`;
        const asset = { name, browser_download_url: url, digest: release.digest ?? digest };
        return Response.json({ tag_name: tag, assets: [asset] }, { status });
      },
      [`/${ARCHIVE}`]: () => new Response(Bun.file(archive)),
    },
  });
});

afterEach(async () => {
  spyOn(console, "log").mockRestore();
  errors.mockRestore();
  await releases.stop(true);
  chmodSync(join(root, "bin"), 0o755);
  rmSync(root, { recursive: true });
});

/** Makes a program that says that the service runs this process, and otherwise only keeps what it is asked. */
function fakeSystemctl({ pid = process.pid, code = 0 } = {}) {
  const path = join(root, "systemctl");
  const script = `#!/bin/sh
[ "$2" = show ] && echo "${pid}" && exit
echo "$@" >> "${root}/calls"
exit ${code}
`;
  writeFileSync(path, script, { mode: 0o755 });
  return path;
}

function readCalls() {
  const path = join(root, "calls");
  return existsSync(path) ? readFileSync(path, "utf8").trim().split("\n") : [];
}

function start({ systemctl = fakeSystemctl(), ...options }: Parameters<typeof openUpdates>[1] = {}) {
  const updates = openUpdates(db, {
    version: "1.9.0",
    releaseUrl: `${releases.url}latest`,
    systemctl,
    executable,
    ...options,
  });
  return treaty(createApi(db, undefined, updates)).api.updates;
}

/** Installs the update, and waits until that has failed or the service would restart. */
async function install(api: ReturnType<typeof start>) {
  await api.install.post();
  const end = Date.now() + 3000;
  while (Date.now() < end) {
    const { data } = await api.get();
    if (!data?.isInstalling || readCalls().length > 0) return data;
    await Bun.sleep(10);
  }
  throw new Error("the update does not end");
}

/** The executable is as it was, and nothing is left next to it. */
function expectNothingInstalled() {
  expect(readFileSync(executable, "utf8")).toBe("old");
  expect(readdirSync(join(root, "bin"))).toEqual(["develop"]);
  expect(readCalls()).toEqual([]);
}

test("nothing is known before the first check", async () => {
  expect((await start().get()).data).toEqual({
    version: "1.9.0",
    latestVersion: null,
    checkedAt: null,
    isCheckDue: true,
    isAvailable: false,
    isService: true,
    isInstalling: false,
    installError: null,
  });
  expect(checks).toBe(0);
});

test("a check is due again after a day, also when the server has restarted", async () => {
  const before = Date.now();
  const { data } = await start().check.post();
  expect(data).toMatchObject({ latestVersion: "1.10.0", isAvailable: true, isCheckDue: false });
  expect(data?.checkedAt).toBeWithin(before, Date.now() + 1);

  const api = start();
  expect((await api.get()).data).toEqual(data);
  db.query("UPDATE update_check SET checked_at = ?").run(Date.now() - DAY + 60_000);
  expect((await api.get()).data).toMatchObject({ isCheckDue: false });
  db.query("UPDATE update_check SET checked_at = ?").run(Date.now() - DAY);
  expect((await api.get()).data).toMatchObject({ latestVersion: "1.10.0", isCheckDue: true });
  await api.check.post();
  expect((await api.get()).data).toMatchObject({ isCheckDue: false });
});

test("checks at the same time are one", async () => {
  const api = start();
  await Promise.all([api.check.post(), api.check.post()]);
  expect(checks).toBe(1);
  await api.check.post();
  expect(checks).toBe(2);
});

test.each([
  ["1.9.0", "1.10.0", true],
  ["1.9.0", "v1.9.1", true],
  ["1.9.0", "1.9.0", false],
  ["1.9.0", "1.8.9", false],
  [null, "1.10.0", false],
])("for %j, whether %s is an update is %j", async (version, tag, isAvailable) => {
  release.tag = tag;
  expect((await start({ version }).check.post()).data).toMatchObject({
    latestVersion: tag.replace("v", ""),
    isAvailable,
  });
});

test.each([{ status: 403 }, { tag: "nightly" }])("a check that fails does not count (%j)", async (answer) => {
  const api = start();
  const { data } = await api.check.post();
  Object.assign(release, answer);
  const { error } = await api.check.post();
  expect(error).toMatchObject({ status: 502, value: { error: "GitHub did not send the latest version" } });
  expect((await api.get()).data).toEqual(data);
});

test("an update takes the place of the executable, and restarts the service", async () => {
  const api = start();
  // It installs what is the latest now, whatever the last check found.
  expect(await install(api)).toMatchObject({ latestVersion: "1.10.0", isInstalling: true });
  expect(readCalls()).toEqual(["--user --no-block restart mp-develop.service"]);
  expect(readFileSync(executable, "utf8")).toBe("new");
  expect((await Bun.file(executable).stat()).mode & 0o777).toBe(0o700);
  expect(readdirSync(join(root, "bin"))).toEqual(["develop"]);

  // Until the restart, there is nothing to install again.
  await api.install.post();
  expect(checks).toBe(1);
});

test.each([
  ["another process is that of the service", () => ({ systemctl: fakeSystemctl({ pid: 1 }) })],
  ["the service is not installed", () => ({ systemctl: fakeSystemctl({ pid: 0 }) })],
  ["there is no systemd", () => ({ systemctl: null })],
])("nothing is installed if %s", async (_, getOptions) => {
  const api = start(getOptions());
  await api.check.post();
  expect((await api.get()).data).toMatchObject({ isAvailable: true, isService: false });
  expect(await install(api)).toMatchObject({ installError: "The update could not be installed" });
  expectNothingInstalled();
});

test("in development, there is nothing to replace", async () => {
  const api = start({ executable: undefined });
  expect((await api.get()).data).toMatchObject({ isService: false });
});

test.each([
  ["is not newer", { tag: "1.9.0" }],
  ["is not for this computer", { name: "mp-develop-linux-other.tar.gz" }],
  ["is not what GitHub says it is", { digest: `sha256:${"0".repeat(64)}` }],
])("a release that %s is not installed", async (_, answer) => {
  Object.assign(release, answer);
  const api = start();
  expect(await install(api)).toMatchObject({ installError: "The update could not be installed" });
  expectNothingInstalled();
  // The next check starts over.
  expect((await api.check.post()).data).toMatchObject({ installError: null });
});

test("a server that cannot write next to its executable says so", async () => {
  chmodSync(join(root, "bin"), 0o555);
  expect(await install(start())).toMatchObject({
    installError: `The server is not allowed to replace ${executable}`,
  });
  expectNothingInstalled();
});

test("a service that does not restart is an error", async () => {
  const api = start({ systemctl: fakeSystemctl({ code: 5 }) });
  await install(api);
  const end = Date.now() + 3000;
  while ((await api.get()).data?.isInstalling && Date.now() < end) await Bun.sleep(10);
  expect((await api.get()).data).toMatchObject({
    isInstalling: false,
    installError: "The update could not be installed",
  });
});
