import type { Database } from "bun:sqlite";
import { afterEach, beforeEach, describe, expect, setDefaultTimeout, test } from "bun:test";
import { chmodSync, existsSync, mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { dirname, join } from "node:path";
import { openDatabase } from "../database.ts";
import { openSandboxes } from "../sandbox/sandboxes.ts";
import { openTerminals } from "../terminals.ts";
import { createTemporaryDirectory, git, hasSandboxes, initRepository } from "../test-repository.ts";
import { startLanguageServers, until } from "./test-window.ts";

setDefaultTimeout(40_000);
process.env.SAVE_DELAY = "200";

let root: string;
let repository: string;
let db: Database;
let sandboxes: ReturnType<typeof openSandboxes>;
let app: ReturnType<typeof startLanguageServers>;
/** The files of the session. */
let clone: string;
let closing: (() => void)[];

const describeSandboxes = hasSandboxes() ? describe : describe.skip;

describeSandboxes("a session with a sandbox", () => {
  beforeEach(() => {
    root = createTemporaryDirectory();
    repository = initRepository(join(root, "code/app"));
    db = openDatabase(join(root, "test.sqlite"));
    closing = [];
  });
  afterEach(async () => {
    for (const close of closing) close();
    await sandboxes.stopAll();
    await app.stop();
    db.close();
    rmSync(root, { recursive: true });
  });

  /** Starts the server, and opens a session with these files. */
  async function start(files: Record<string, string>) {
    for (const [path, text] of Object.entries(files)) {
      mkdirSync(dirname(join(repository, path)), { recursive: true });
      writeFileSync(join(repository, path), text);
    }
    git(repository, "add", ".");
    git(repository, "commit", "--message=Files");
    const config = join(root, "config");
    sandboxes = openSandboxes(db, config, 50);
    const terminals = openTerminals(db, sandboxes, 100, config);
    app = startLanguageServers(db, config, { parts: { sandboxes, terminals } });
    await app.api.preferences["git.defaultWorktreePath"].put({ value: join(root, "trees") });
    await app.api.workspaces.post({ name: "one", directory: repository });
    const { data, error } = await app.api.workspaces({ name: "one" }).open.post();
    if (!data) throw new Error(JSON.stringify(error));
    clone = data.sessions[0].worktree;
    return app.openSession();
  }

  function openTerminal() {
    const socket = new WebSocket(
      `ws://localhost:${app.app.server?.port}/api/terminals?name=session-1/terminal-1`,
    );
    socket.onopen = () => socket.send(JSON.stringify({ type: "size", cols: 80, rows: 24 }));
    closing.push(() => socket.close());
  }

  /** The names of the programs that run in the group of the sandbox that counts for its limits. */
  function listPrograms() {
    const processes = Bun.spawnSync(["ps", "-A", "-o", "cgroup:400=,args="]).stdout.toString().split("\n");
    return processes.filter((line) => {
      const [group = ""] = line.split(/\s/);
      return group.includes(`/mpdev${process.pid}x`) && group.includes("-service");
    });
  }

  test("its servers run in there, with its limits, and start again with it", async () => {
    const session = await start({
      "main.py": "x: int = 'a'\n",
      "main.ts": "export const x: number = 'a';\n",
      "old/package.json": JSON.stringify({ devDependencies: { typescript: "^5.0.0" } }),
      "old/main.ts": "export const x: number = 'a';\n",
    });
    const files = [
      await app.openFile("main.py"),
      await app.openFile("main.ts"),
      await app.openFile("old/main.ts"),
    ];
    await until(() => files.every((file) => file.problems().length === 1));
    expect(
      session
        .status()
        .languageServers?.map(({ id }) => id)
        .sort(),
    ).toEqual(["ty", "typescript-5", "typescript-7"]);
    const programs = listPrograms().join("\n");
    for (const name of ["ty-1.5.0", "typescript-7.1.2", "typescript-5.9.3"]) expect(programs).toContain(name);

    await app.api.sandboxes({ session: "session-1" }).restart.post();
    await until(() => session.status().languageServers?.some(({ state }) => state === "starting"));
    await until(() => session.status().languageServers?.every(({ state }) => state === "ready"));
    files[0]?.replace("'a'", "'abc'");
    await until(() => files[0]?.problems()[0]?.part === "'abc'");

    await sandboxes.stopAll();
    await app.stop();
    expect(listPrograms()).toEqual([]);
  });

  test("there are no errors until the setup command has ended", async () => {
    const session = await start({
      "main.ts": 'import { a } from "./made";\nexport const b = a;\n',
      ".mp-dev/sandbox.json": JSON.stringify({ setup: "sleep 1; echo 'export const a = 1;' > made.ts" }),
    });
    const main = await app.openFile("main.ts");
    await until(() => session.status().languageServers?.[0]?.state === "ready");
    await until(() => session.status().sandbox?.needsSetup);
    await Bun.sleep(300);
    expect(main.problems()).toEqual([]);
    openTerminal();
    await until(() => session.status().sandbox?.needsSetup === false);
    expect(readFileSync(join(clone, "made.ts"), "utf8")).toContain("export");
    writeFileSync(join(clone, "made.ts"), "export const other = 1;\n");
    await until(() => main.problems().length === 1);
  });

  test("a file outside of the worktree is read in the sandbox", async () => {
    await start({ "main.py": "x: int = 1\n" });
    writeFileSync(join(root, "secret"), "secret");
    const readText = async (external: string) =>
      (await app.api.language.text.post({ session: "session-1", file: { external } })).data?.text;
    expect(await readText(join(clone, "main.py"))).toBe("x: int = 1\n");
    expect(await readText(join(root, "secret"))).toBeUndefined();
    expect(await readText("/sandbox-home/none")).toBeUndefined();

    const main = await app.openFile("main.py");
    await until(() => main.languageServer() === "ty");
    const places = { place: main.place("x: in|t"), kind: "definition" as const };
    const { data } = await app.api.language.places.post(places);
    const [place] = data?.answer ?? [];
    if (!place || !("external" in place.file)) throw new Error("it is not in a library");
    expect(place.file.external).toStartWith("/sandbox-home/.cache/ty/");
    expect(await readText(place.file.external)).toContain("class int:");
  });

  test("Rust is missing until the user says where it is, and its directory can only be read", async () => {
    const session = await start({
      "Cargo.toml": '[package]\nname = "x"\nversion = "0.1.0"\nedition = "2021"\n',
      "src/main.rs": "fn main() {}\n",
    });
    // A sandbox that runs can get a directory from anywhere but /tmp.
    const cache = join(import.meta.dir, "../../../../node_modules/.cache");
    mkdirSync(cache, { recursive: true });
    const rust = mkdtempSync(join(cache, "mp-dev-rust-"));
    closing.push(() => rmSync(rust, { recursive: true }));
    const write = (path: string, text: string) => {
      mkdirSync(dirname(join(rust, path)), { recursive: true });
      writeFileSync(join(rust, path), text);
      chmodSync(join(rust, path), 0o755);
    };
    // This is enough for it to start.
    write("bin/cargo", "#!/bin/sh\nexit 1\n");
    write("bin/rustc", `#!/bin/sh\ntouch '${join(rust, "written")}' 2>/dev/null\necho '${rust}'\n`);
    mkdirSync(join(rust, "lib/rustlib"), { recursive: true });
    // A toolchain of this computer does not count, as the sandbox does not have it.
    await app.openFile("src/main.rs");
    await until(() => session.status().languageServers?.[0]?.state === "failed");
    expect(session.status().languageServers).toEqual([
      { id: "rust-analyzer", state: "failed", missing: "toolchain" },
    ]);

    await app.api.preferences["rust.toolchain"].put({ value: rust });
    await until(() => session.status().languageServers?.[0]?.state === "ready");
    expect(session.status().languageServers).toEqual([
      { id: "rust-analyzer", state: "ready", missing: "rust-src" },
    ]);
    expect(session.status().sandbox?.isOutdated).toBe(false);
    expect(existsSync(join(rust, "written"))).toBe(false);
    mkdirSync(join(rust, "lib/rustlib/src/rust"), { recursive: true });
    await app.api.language.restart.post({ session: "session-1", server: "rust-analyzer" });
    await until(() => {
      const [server] = session.status().languageServers ?? [];
      return server?.state === "ready" && !server.missing;
    });
  });
});
