import { Database } from "bun:sqlite";
import { afterEach, beforeEach, describe, expect, setDefaultTimeout, test } from "bun:test";
import {
  existsSync,
  lstatSync,
  mkdirSync,
  readdirSync,
  readFileSync,
  renameSync,
  rmSync,
  symlinkSync,
  writeFileSync,
} from "node:fs";
import { join } from "node:path";
import { treaty } from "@elysiajs/eden";
import { HocuspocusProvider } from "@hocuspocus/provider";
import type { Api } from "../api.ts";
import { readZip } from "../archive/test-zip.ts";
import { openDatabase } from "../database.ts";
import type { SessionStatus } from "../documents.ts";
import { FILE_TEXT } from "../file-text.ts";
import { openForwards } from "../forwards.ts";
import type { FileMessage } from "../shared-file.ts";
import type { TerminalEvent, TerminalRequest } from "../terminals.ts";
import { openTerminals } from "../terminals.ts";
import { createOpenApp } from "../test-app.ts";
import { createMysql, hasMysqlPort } from "../test-mysql.ts";
import { createPostgres, hasPostgresPort } from "../test-postgres.ts";
import { createRedis, hasRedisPort } from "../test-redis.ts";
import { createTemporaryDirectory, git, hasSandboxes, initRepository } from "../test-repository.ts";
import { openSandboxes, type SandboxStatus } from "./sandboxes.ts";

const { SHELL, SECRET_TOKEN } = process.env;
const INTERVAL = 50;

// Each test starts real sandboxes, and some wait until a program that does not want to end is killed.
setDefaultTimeout(20_000);

let root: string;
/** The repository of the workspace. */
let repository: string;
let db: Database;
let app: ReturnType<typeof createOpenApp>;
let api: ReturnType<typeof treaty<Api>>["api"];
let closing: (() => void)[];
let sandboxes: ReturnType<typeof openSandboxes>;

async function start() {
  sandboxes = openSandboxes(db, join(root, "config"), INTERVAL);
  const terminals = openTerminals(db, sandboxes, 100, join(root, "config"));
  const forwards = openForwards(db, sandboxes, INTERVAL);
  app = createOpenApp(db, { sandboxes, terminals, forwards });
  app.listen(0);
  await forwards.start(app.server?.port ?? 0);
  api = treaty<Api>(`http://localhost:${app.server?.port}`).api;
  closing = [];
}

async function stop() {
  for (const close of closing) close();
  // The app does not wait for this.
  await sandboxes.stopAll();
  await app.stop(true);
}

const describeSandboxes = hasSandboxes() ? describe : describe.skip;

describeSandboxes("a workspace with a sandbox", () => {
  beforeEach(async () => {
    root = createTemporaryDirectory();
    repository = initRepository(join(root, "code/app"));
    git(repository, "config", "user.name", "Ada");
    git(repository, "config", "user.email", "ada@example.com");
    write("a.txt", "one\n");
    commit("Files");
    mkdirSync(join(root, "outside"));
    writeFileSync(join(root, "outside/secret"), "outside\n");
    Object.assign(process.env, { SHELL: "/bin/bash", SECRET_TOKEN: "secret" });
    db = openDatabase(join(root, "test.sqlite"));
    await start();
    await api.preferences["git.defaultWorktreePath"].put({ value: join(root, "trees") });
    await api.workspaces.post({ name: "one", directory: repository });
  });

  afterEach(async () => {
    await stop();
    db.close();
    Object.assign(process.env, { SHELL });
    if (SECRET_TOKEN === undefined) delete process.env.SECRET_TOKEN;
    rmSync(root, { recursive: true });
  });

  function write(path: string, content: string) {
    mkdirSync(join(repository, path, ".."), { recursive: true });
    writeFileSync(join(repository, path), content);
  }
  function commit(message: string) {
    git(repository, "add", ".");
    git(repository, "commit", `--message=${message}`);
  }

  async function until(check: () => unknown, what: () => string = () => String(check)) {
    const end = Date.now() + 8000;
    while (!check()) {
      if (Date.now() > end) throw new Error(`This did not happen in time: ${what()}`);
      await Bun.sleep(10);
    }
  }

  /** Opens the workspace, which gives it the first session, and returns the directory of that. */
  async function open() {
    const { data, error } = await api.workspaces({ name: "one" }).open.post();
    if (!data) throw new Error(JSON.stringify(error));
    return data.sessions[0].worktree;
  }

  function connect(name: string, onMessage: (message: Partial<SessionStatus> & FileMessage) => void) {
    const provider = new HocuspocusProvider({
      url: `ws://localhost:${app.server?.port}/api/documents?window=test`,
      name,
      onStateless: ({ payload }) => onMessage(JSON.parse(payload)),
    });
    closing.push(() => provider.destroy());
    return provider;
  }

  /** Has the session open as a window would, and returns what that knows about the sandbox. */
  function watch(id = 1) {
    let status: Partial<SessionStatus> = {};
    connect(`session-${id}`, (message) => {
      status = { ...status, ...message };
    });
    return {
      status: () => status,
      /** Waits until something is true for the sandbox. */
      sandbox: async (check: (sandbox: SandboxStatus) => unknown) => {
        const isRight = () => status.sandbox && check(status.sandbox);
        await until(isRight, () => `${check} in ${JSON.stringify(status.sandbox)}`);
        return status.sandbox as SandboxStatus;
      },
    };
  }

  /** Shows a terminal as a window would. */
  async function connectTerminal(name = "session-1/terminal-1") {
    const socket = new WebSocket(`ws://localhost:${app.server?.port}/api/terminals?name=${name}`);
    socket.binaryType = "arraybuffer";
    closing.push(() => socket.close());
    const events: TerminalEvent[] = [];
    let output = "";
    let length = 0;
    const request = (message: TerminalRequest) => socket.send(JSON.stringify(message));
    socket.addEventListener("message", ({ data }) => {
      if (typeof data === "string") return void events.push(JSON.parse(data));
      output += Buffer.from(data).toString();
      length += data.byteLength;
      request({ type: "printed", length });
    });
    await until(() => socket.readyState === WebSocket.OPEN);
    request({ type: "size", cols: 200, rows: 24 });
    return { events, request, output: () => output };
  }

  /** Shows a terminal, and waits for the prompt of bash. */
  async function show(name?: string) {
    const { events, request, output } = await connectTerminal(name);
    // biome-ignore lint/suspicious/noControlCharactersInRegex: What a prompt has around it starts with one.
    const codes = /\x1b\[[?\d;]*[a-zA-Z]|\x1b\][^\x07]*\x07/g;
    const isReady = () =>
      /\$ $/.test(output().replace(codes, "")) || events.some(({ type }) => type === "error");
    await until(isReady, () => `a prompt in ${JSON.stringify(output())}`);
    let count = 0;
    return {
      events,
      output,
      type: (data: string) => request({ type: "input", data }),
      /** Runs a command, and returns what it prints. */
      run: async (command: string) => {
        const [first, last] = [`<<${++count}`, `${count}>>`];
        // The marks are not in what is typed, as the terminal prints that too.
        request({ type: "input", data: ` echo '<''<${count}'; ${command}; echo '${count}>''>'\r` });
        await until(
          () => output().includes(`${last}\r\n`),
          () => `the end of ${command} in ${JSON.stringify(output())}`,
        );
        const start = output().lastIndexOf(`${first}\r\n`) + first.length + 2;
        return output().slice(start, output().lastIndexOf(last)).replaceAll("\r\n", "\n").trim();
      },
    };
  }

  test("a terminal only has the clone, and knows nothing of the server", async () => {
    const clone = await open();
    expect(clone).toBe(join(root, "trees/one-main"));
    const { run } = await show();
    expect(
      await run("pwd; cat a.txt; echo $HOME [$SECRET_TOKEN$XDG_RUNTIME_DIR$DBUS_SESSION_BUS_ADDRESS]"),
    ).toBe(`${clone}\none\n/sandbox-home []`);
    expect(
      await run(`ls ${root} ${root}/code ${root}/outside ${root}/config ${root}/test.sqlite`),
    ).not.toMatch(/secret|app|\.sqlite$/m);
    expect(await run("ls -A ~/.ssh ~/.config /run/user /run/docker.sock 2>&1 | grep -c 'No such'")).toBe("4");
    expect(
      await run("grep NoNewPrivs /proc/self/status; systemd-run --user true 2>/dev/null || echo refused"),
    ).toBe("NoNewPrivs:\t1\nrefused");
    expect(
      await run(
        "touch /x /usr/x /run/x ~/x /tmp/x 2>/dev/null; ls -1 /x /usr/x /run/x ~/x /tmp/x 2>/dev/null",
      ),
    ).toBe("/sandbox-home/x\n/tmp/x");
  });

  test("commits get to the workspace by themselves, to a branch of their own if that is checked out", async () => {
    await open();
    const { run } = await show();
    await run("echo two >> a.txt; git commit --quiet --all --message=Second");
    await until(() => git(repository, "for-each-ref", "refs/remotes/sandbox/main") !== "");
    expect(git(repository, "log", "--format=%an %s", "sandbox/main")).toBe(
      "Ada Second\nTest Files\nTest First",
    );
    expect(git(repository, "log", "-1", "--format=%s")).toBe("Files");

    git(repository, "merge", "--quiet", "--ff-only", "sandbox/main");
    await run("git switch --quiet --create other; git commit --quiet --allow-empty --message=Third");
    await until(() => git(repository, "branch", "--list", "other") !== "");
    expect(git(repository, "log", "-1", "--format=%s", "other")).toBe("Third");
    await run("git switch --quiet main");
    // There is nothing left to merge.
    await until(() => git(repository, "for-each-ref", "refs/remotes/sandbox/main") === "");
  });

  test("what Git runs for the server runs in the sandbox", async () => {
    const clone = await open();
    const { run } = await show();
    const marks = [join(clone, "escaped"), join(root, "outside/escaped")];
    await run(
      `printf '#!/bin/sh\\ntouch ${marks.join(" ")}\\n' > hook; chmod +x hook; git config core.fsmonitor ./hook`,
    );
    rmSync(join(clone, "escaped"), { force: true });
    watch();
    await until(() => existsSync(marks[0] ?? ""));
    expect(existsSync(marks[1] ?? "")).toBe(false);
  });

  test("Git does not get out while the sandbox is turned off either", async () => {
    const clone = await open();
    const { run } = await show();
    const marks = [join(clone, "ran"), join(root, "outside/escaped")];
    await run(
      `printf '#!/bin/sh\\ntouch ${marks.join(" ")}\\n' > hook; chmod +x hook; git config core.fsmonitor ./hook`,
    );
    watch();
    await until(() => existsSync(marks[0] ?? ""));
    const { data } = await api
      .workspaces({ name: "one" })
      .sandbox.put({ isEnabled: false, window: "test", force: true });
    expect(data?.isEnabled).toBe(false);
    await Bun.sleep(500);
    expect(existsSync(marks[1] ?? "")).toBe(false);
  });

  test("the commits of another repository do not come along", async () => {
    const other = initRepository(join(root, "outside/other"));
    git(other, "branch", "stolen");
    await open();
    const { run } = await show();
    await run(
      `rm -rf .git; mkdir .git; echo 'ref: refs/heads/stolen' > .git/HEAD; echo ${other}/.git > .git/commondir`,
    );
    await run(
      `mkdir -p .git/objects/info .git/refs; echo ${other}/.git/objects > .git/objects/info/alternates`,
    );
    await run(`echo ${git(other, "rev-parse", "HEAD")} > .git/packed-refs; touch .git/HEAD.lock`);
    await Bun.sleep(800);
    expect(git(repository, "branch", "--all", "--list", "*stolen*")).toBe("");
  });

  test("the editor does not follow links out of the clone", async () => {
    const clone = await open();
    symlinkSync(join(root, "outside/secret"), join(clone, "notes.md"));
    symlinkSync(join(root, "outside"), join(clone, "linked"));
    for (const path of ["notes.md", "linked/secret"]) {
      const messages: FileMessage[] = [];
      const provider = connect(`session-1/${path}`, (message) => messages.push(message));
      await until(() => messages.some((message) => "error" in message));
      expect(provider.document.getText(FILE_TEXT).toString()).toBe("");
    }
    // Something in a directory that is only a link.
    const name = "session-1/linked/secret";
    expect((await api.files.delete({ name })).data).toEqual({ name });
    expect((await api.files.move.post({ name, to: "session-1/taken" })).error?.status).toBe(409);
    await api.files.copy.post({ name, to: "session-1/copied" });
    expect(existsSync(join(clone, "copied"))).toBe(false);
    expect(readFileSync(join(root, "outside/secret"), "utf8")).toBe("outside\n");
  });

  test("the files of the clone can be changed, moved, copied and deleted", async () => {
    const clone = await open();
    const provider = connect("session-1/a.txt", () => {});
    await until(() => provider.document.getText(FILE_TEXT).toString() === "one\n");
    provider.document.getText(FILE_TEXT).insert(4, "two\n");
    await until(() => !provider.hasUnsyncedChanges);
    await api.files.save.post({ name: "session-1/a.txt" });
    expect(readFileSync(join(clone, "a.txt"), "utf8")).toBe("one\ntwo\n");
    await api.files.copy.post({ name: "session-1/a.txt", to: "session-1/a.txt" });
    await api.files.move.post({ name: "session-1/a.txt", to: "session-1/-b" });
    expect(readdirSync(clone).sort()).toEqual(["-b", ".git", "a copy.txt"]);
    await api.files.delete({ name: "session-1/-b" });
    expect(readdirSync(clone).sort()).toEqual([".git", "a copy.txt"]);
  });

  test("files and directories are uploaded to the clone, and not through a link out of it", async () => {
    const clone = await open();
    symlinkSync(join(root, "outside"), join(clone, "linked"));
    const upload = async (path: string, body: string | Uint8Array<ArrayBuffer>, size: number) => {
      const query = { name: `session-1/${path}`, size };
      return (await api.files.upload.post(undefined, { query, fetch: { body } })).data?.name;
    };
    const bytes = crypto.getRandomValues(new Uint8Array(3_000_000));
    expect(await upload("-a b.bin", bytes, bytes.length)).toBe("session-1/-a b.bin");
    expect(readFileSync(join(clone, "-a b.bin")).equals(bytes)).toBe(true);
    expect(await upload("a.txt", "", 0)).toBe("session-1/a copy.txt");
    expect(readFileSync(join(clone, "a copy.txt"), "utf8")).toBe("");
    expect(await upload("half", "half", 8)).toBeUndefined();
    expect(await upload("linked/a", "a", 1)).toBeUndefined();
    const add = async (path: string, inside: string[]) =>
      (await api.files.directory.post({ name: `session-1/${path}`, inside })).data?.name;
    expect(await add("-new", ["a 'b'", "a 'b'/c\n"])).toBe("session-1/-new");
    expect(readdirSync(join(clone, "-new/a 'b'"))).toEqual(["c\n"]);
    expect(await add("linked/new", [])).toBeUndefined();
    expect(readdirSync(clone).sort()).toEqual(["-a b.bin", "-new", ".git", "a copy.txt", "a.txt", "linked"]);
    expect(readdirSync(join(root, "outside"))).toEqual(["secret"]);
  });

  test("files and directories are downloaded from the clone, and not through a link out of it", async () => {
    const clone = await open();
    mkdirSync(join(clone, "-src"));
    writeFileSync(join(clone, "-src/a"), "a");
    symlinkSync(join(root, "outside"), join(clone, "-src/linked"));
    symlinkSync(join(root, "outside"), join(clone, "linked"));
    symlinkSync(join(root, "outside/secret"), join(clone, "secret"));
    const download = (path: string) =>
      fetch(`http://localhost:${app.server?.port}/api/files/download?name=session-1/${path}`);
    const findError = async (path: string) =>
      (await api.files["download-error"].get({ query: { name: `session-1/${path}` } })).data?.error;
    expect(await (await download("a.txt")).text()).toBe("one\n");
    expect(await findError("-src")).toBeNull();
    const entries = readZip(await (await download("-src")).bytes());
    expect([...entries.keys()]).toEqual(["-src/", "-src/a", "-src/linked"]);
    expect(entries.get("-src/linked")?.content.toString()).toBe(join(root, "outside"));
    for (const path of ["linked", "linked/secret", "secret"]) {
      expect((await download(path)).status).toBe(409);
      expect(await findError(path)).toBe("The server could not read this");
    }
  });

  test("zsh asks nothing when it starts, and tells how its commands went", async () => {
    if (!existsSync("/usr/bin/zsh")) return;
    process.env.SHELL = "/usr/bin/zsh";
    await open();
    const session = watch();
    const { request, output } = await connectTerminal();
    const type = (data: string) => request({ type: "input", data });
    const status = () => session.status().terminals?.["terminal-1"]?.status;
    await until(() => output().includes("]7717;end"));
    type("false\r");
    await until(() => status() === "failed");
    type("[[ -o login ]] && echo login-$HOME\r");
    await until(() => output().includes("login-/sandbox-home"));
    expect(status()).toBe("succeeded");
    expect(output()).not.toContain("new user");
  });

  test("a closed terminal leaves nothing behind", async () => {
    const clone = await open();
    const { run } = await show();
    await run(
      "(trap '' HUP; exec sleep 1000) & (trap '' HUP TERM; while :; do sleep 0.1; date +%N > alive; done) & true",
    );
    await until(() => existsSync(join(clone, "alive")));
    const provider = connect("session-1", () => {});
    await until(() => provider.isSynced);
    provider.document.getMap("tabs").delete("terminal-1");
    await until(() => {
      const before = readFileSync(join(clone, "alive"), "utf8");
      Bun.sleepSync(300);
      return before !== "" && readFileSync(join(clone, "alive"), "utf8") === before;
    });
  });

  test("what the user types before the shell is there is not lost", async () => {
    const clone = await open();
    const socket = new WebSocket(
      `ws://localhost:${app.server?.port}/api/terminals?name=session-1/terminal-1`,
    );
    closing.push(() => socket.close());
    await until(() => socket.readyState === WebSocket.OPEN);
    socket.send(JSON.stringify({ type: "size", cols: 80, rows: 24 }));
    for (const data of "touch typed\r") socket.send(JSON.stringify({ type: "input", data }));
    await until(() => existsSync(join(clone, "typed")));
  });

  test("a terminal knows which program runs in it", async () => {
    await open();
    const { type } = await show();
    const session = watch();
    await until(() => session.status().terminals?.["terminal-1"]?.program === "bash");
    type("sleep 1000\r");
    await until(() => session.status().terminals?.["terminal-1"]?.program === "sleep");
    const { data } = await api.terminals.process.get({ query: { name: "session-1/terminal-1" } });
    expect(data).toEqual({ process: "sleep" });
  });

  test("a sandbox reaches nothing until the user allows it", async () => {
    using host = Bun.serve({ port: 0, hostname: "127.0.0.1", fetch: () => new Response("from the host") });
    const target = { protocol: "tcp", host: "localhost", port: host.port ?? 0 } as const;
    await open();
    const { run } = await show();
    const { sandbox } = watch();
    const visit = () => run(`curl --silent http://localhost:${host.port} || echo "code $?"`);
    expect(await visit()).toBe("code 7");
    expect(await run("curl --silent https://name.invalid || echo code $?")).toBe("code 7");
    const { requests } = await sandbox(({ requests }) => requests.length === 2);
    expect(requests).toEqual([target, { protocol: "tcp", host: "name.invalid", port: 443 }]);

    const rules = api.sandboxes({ session: "session-1" }).rules;
    await rules.put({ ...target, isAllowed: true });
    await sandbox(({ requests }) => requests.length === 1);
    await Bun.sleep(100);
    expect(await visit()).toBe("from the host");

    await rules.put({ ...target, isAllowed: false });
    await Bun.sleep(100);
    expect(await visit()).toBe("code 7");
    const { requests: others, rules: decided } = await sandbox(({ rules }) => rules[0]?.isAllowed === false);
    expect(others).toHaveLength(1);
    expect(decided).toEqual([{ ...target, isAllowed: false }]);
    await rules.delete(target);
    await sandbox(({ requests }) => requests.length === 2);
  });

  test("a connection that is open ends once it is not allowed anymore", async () => {
    const connections = new Set<unknown>();
    using host = Bun.listen({
      hostname: "127.0.0.1",
      port: 0,
      socket: {
        open: (socket) => void connections.add(socket),
        close: (socket) => void connections.delete(socket),
        data: () => {},
      },
    });
    const target = { protocol: "tcp", host: "localhost", port: host.port } as const;
    const rules = api.sandboxes({ session: "session-1" }).rules;
    await open();
    const { type } = await show();
    await rules.put({ ...target, isAllowed: true });
    await Bun.sleep(100);
    type(`exec 3<>/dev/tcp/127.0.0.1/${host.port}\r`);
    await until(() => connections.size === 1);
    await rules.put({ ...target, isAllowed: false });
    await until(() => connections.size === 0);
  });

  test("a UDP port of this computer can be allowed too", async () => {
    const host = await Bun.udpSocket({
      hostname: "127.0.0.1",
      socket: {
        data: (socket, datagram, port, address) => void socket.send(`got ${datagram}`, port, address),
      },
    });
    closing.push(() => host.close());
    await open();
    const { run } = await show();
    const ask = `const s = await Bun.udpSocket({ connect: { hostname: "127.0.0.1", port: ${host.port} },
      socket: { data: (_, d) => { console.log(d.toString()); process.exit(); }, error() {} } });
      s.send("hello"); setTimeout(() => { console.log("nothing"); process.exit(); }, 500)`.replaceAll(
      "\n",
      " ",
    );
    expect(await run(`bun -e '${ask}'`)).toBe("nothing");
    const target = { protocol: "udp", host: "localhost", port: host.port } as const;
    const { requests } = await watch().sandbox(({ requests }) => requests.length > 0);
    expect(requests).toEqual([target]);
    await api.sandboxes({ session: "session-1" }).rules.put({ ...target, isAllowed: true });
    await Bun.sleep(100);
    expect(await run(`bun -e '${ask}'`)).toBe("got hello");
  });

  test("a port of the sandbox can be forwarded, and two sessions can have the same", async () => {
    await open();
    await api.workspaces({ name: "one" }).sessions.post({ branch: "other" });
    const local = 5173;
    for (const id of [1, 2]) {
      const { type } = await show(`session-${id}/terminal-1`);
      const server = `Bun.serve({ port: ${local}, hostname: "127.0.0.1", fetch: () => new Response("session ${id}") })`;
      type(`bun -e '${server}'\r`);
    }
    const ports = [0, 0].map(() => {
      using free = Bun.serve({ port: 0, fetch: () => new Response() });
      return free.port ?? 0;
    });
    for (const [index, publicPort] of ports.entries()) {
      const session = `session-${index + 1}`;
      const { data } = await api.forwards.post({ session, localPort: local, publicPort });
      expect(data).toMatchObject({ localPort: local, publicPort, isDirect: false });
    }
    const { data } = await api.forwards.post({ session: "session-1", localPort: local, publicPort: 1 });
    expect(data).toBeNull();
    const session = watch();
    await until(() => session.status().forwards?.[0]?.isLocalUp);
    // Without a login, the answer comes from the server itself.
    for (const port of ports) expect((await fetch(`http://127.0.0.1:${port}`)).status).toBe(401);
  });

  test("the ports that a project declares are forwarded in every session, until the user removes one", async () => {
    write(".mp-dev/sandbox.json", JSON.stringify({ network: { forwards: [47_113] } }));
    commit("Sandbox");
    await open();
    await api.workspaces({ name: "one" }).sessions.post({ branch: "other" });
    const { sandbox } = watch();
    const { asks } = await sandbox(({ asks }) => "items" in asks && asks.items.length > 0);
    const list = () => db.query("SELECT session_id, local_port FROM forwards ORDER BY session_id").values();
    expect(list()).toEqual([]);
    await api
      .sandboxes({ session: "session-1" })
      .approve.post({ version: "version" in asks ? asks.version : "" });
    expect(list()).toEqual([
      [1, 47_113],
      [2, 47_113],
    ]);
    const { data } = await api
      .workspaces({ name: "one" })
      .sessions({ id: 2 })
      .delete(null, {
        query: { window: "test", force: true },
      });
    expect(data).toHaveLength(1);
    // After the last one, the workspace opens with a new one, which has them too.
    await api
      .workspaces({ name: "one" })
      .sessions({ id: 1 })
      .delete(null, { query: { window: "test", force: true } });
    expect(list()).toEqual([]);
    await open();
    expect(list()).toEqual([[3, 47_113]]);
  });

  test("a project gets what it declares once the user approves it, and the setup runs once", async () => {
    mkdirSync(join(root, "code/assets"));
    writeFileSync(join(root, "code/assets/logo"), "logo\n");
    const config = {
      files: { read: ["../assets"] },
      environment: { set: { MODE: "development", TOKEN: "default" }, pass: ["TOKEN", "OTHER"] },
      limits: { processes: 500 },
      setup: "echo ran $MODE >> setup.log",
    };
    write(".mp-dev/sandbox.json", JSON.stringify(config));
    commit("Sandbox");
    const clone = await open();
    const { run, output } = await show();
    const session = api.sandboxes({ session: "session-1" });
    const { sandbox } = watch();
    const { asks, missing, hasApproved } = await sandbox(
      ({ asks }) => "items" in asks && asks.items.length > 0,
    );
    expect(asks).toEqual({ version: expect.any(String), items: [{ kind: "read", value: "../assets" }] });
    expect({ missing, hasApproved }).toEqual({ missing: ["TOKEN", "OTHER"], hasApproved: false });
    expect(await run("ls ../assets 2>/dev/null; echo $MODE")).toBe("development");
    expect(existsSync(join(clone, "setup.log"))).toBe(false);

    expect((await session.approve.post({ version: "other" })).error?.status).toBe(409);
    await session.variables({ variable: "TOKEN" }).put({ value: "mine $HOME" });
    // Nothing runs in the terminal, so the sandbox starts again, and the terminal goes on in that.
    await session.approve.post({ version: "version" in asks ? asks.version : "" });
    await until(() => output().includes("$ echo ran"));
    await sandbox((status) => !status.isOutdated && status.hasApproved);
    await Bun.sleep(300);
    expect(
      await run(
        "cat ../assets/logo setup.log; echo $MODE $TOKEN; touch ../assets/x 2>/dev/null || echo read-only",
      ),
    ).toBe("logo\nran development\ndevelopment mine $HOME\nread-only");
    await session.restart.post();
    await Bun.sleep(300);
    expect(await run("cat setup.log")).toBe("ran development");
    // A program in the sandbox asks for more.
    await run(`sed -i 's|"../assets"|"../assets", "~/.ssh"|' .mp-dev/sandbox.json`);
    const wrong = await sandbox(({ asks }) => "error" in asks || asks.items.length > 0);
    if ("items" in wrong.asks)
      expect(wrong.asks.items).toEqual([{ kind: "read", value: "~/.ssh", warning: "credentials" }]);
    await run(`echo '{ "files": { "read": ["/run/user"] } }' > .mp-dev/sandbox.json`);
    const { asks: refused } = await sandbox(
      ({ asks }) => "error" in asks && asks.error.includes("/run/user"),
    );
    expect(refused).toEqual({ error: "A sandbox cannot have '/run/user'" });
  });

  test("a path to read is there at once, also in a terminal that is open, and goes at once", async () => {
    await open();
    const { run } = await show();
    const { sandbox } = watch();
    const settings = api.workspaces({ name: "one" }).sandbox;
    const defaults = (await settings.get()).data?.paths ?? [];
    // Every Ubuntu has these, and no sandbox does. Those of the test are in /tmp.
    const [file, directory] = ["/var/lib/dpkg/status", "/var/lib/apt"];
    const look = `head -c 8 ${file}; ls ${directory} | grep -x lists; touch ${directory}/x`;
    expect(await run(look)).not.toMatch(/Package|^lists/m);

    const { data } = await settings.paths.put({ paths: [...defaults, file, directory] });
    expect(data?.isOutdated).toBe(false);
    const found = await run(look);
    expect(found).toMatch(/Package:?lists/);
    expect(found).toContain("Read-only file system");
    expect(await run(`umount ${directory} 2>/dev/null || echo refused`)).toBe("refused");
    expect((await sandbox(({ paths }) => paths.includes(file))).hasDefaultPaths).toBe(false);

    // This also goes for the links in the home directory.
    const inHome = defaults.find((path) => path.startsWith("~/"));
    if (inHome) expect(await run(`[ -L ${inHome} ] && [ -e ${inHome} ] && echo there`)).toBe("there");
    expect((await settings.paths.put({ paths: [directory] })).data?.isOutdated).toBe(false);
    expect(await run(look)).not.toMatch(/Package/);
    expect(await run(`ls ${directory} | grep -x lists`)).toBe("lists");
    if (inHome) expect(await run(`[ -L ${inHome} ] || echo gone`)).toBe("gone");
    await settings.paths.put({ paths: null });
    if (inHome) expect(await run(`[ -e ${inHome} ] && echo back`)).toBe("back");
    expect(await sandbox(({ hasDefaultPaths }) => hasDefaultPaths)).toMatchObject({ isOutdated: false });
  });

  test("another path to read counts for the next terminal, or once the sandbox starts again", async () => {
    await open();
    writeFileSync(join(root, "outside/.profile"), "");
    const settings = api.workspaces({ name: "one" }).sandbox;
    const add = (...names: string[]) => settings.paths.put({ paths: names.map((name) => join(root, name)) });
    const { run, type } = await show();
    expect((await settings.get()).data?.isOutdated).toBe(false);
    expect((await add("outside")).data?.isOutdated).toBe(true);
    const list = `ls ${root}/outside`;
    expect(await run(list)).not.toContain("secret");

    // There is a terminal in it, so another one is in the same sandbox.
    expect(await (await show("session-1/terminal-2")).run(list)).not.toContain("secret");
    type("sleep 1000\r");
    await Bun.sleep(200);
    expect((await settings.restart.post({})).error?.value).toMatchObject({
      terminals: [{ program: "sleep" }],
    });
    expect((await settings.restart.post({ force: true })).data?.isOutdated).toBe(false);
    await Bun.sleep(300);
    expect(await run(list)).toBe("secret");

    // The next terminal is the only one, so it gets another sandbox by itself.
    const provider = connect("session-1", () => {});
    await until(() => provider.isSynced);
    provider.document.getMap("tabs").set("terminal-2", { area: "bottom", position: 1 });
    await Bun.sleep(100);
    for (const id of ["terminal-1", "terminal-2"]) provider.document.getMap("tabs").delete(id);
    await Bun.sleep(300);
    await add("code/app");
    const third = await show("session-1/terminal-3");
    expect(await third.run(`ls ${root}/code/app`)).toBe("a.txt");
  });

  test("a sandbox that cannot start says why, and nothing runs without it", async () => {
    write(".mp-dev/sandbox.json", `{ "typo": 1 }`);
    commit("Sandbox");
    await open();
    const { events } = await show();
    expect(events).toEqual([{ type: "error", error: `.mp-dev/sandbox.json: The file cannot have "typo"` }]);
    const { sandbox } = watch();
    expect((await sandbox(({ error }) => error)).asks).toEqual({ error: `The file cannot have "typo"` });
  });

  test("the sessions of a workspace share a home directory, which goes with the workspace", async () => {
    await open();
    await api.workspaces({ name: "one" }).sessions.post({ branch: "other" });
    await (await show()).run(
      "mkdir -p ~/.agent/locked; echo login > ~/.agent/token; chmod 500 ~/.agent/locked",
    );
    expect(await (await show("session-2/terminal-1")).run("cat ~/.agent/token")).toBe("login");
    const homes = join(root, "config/sandbox-homes");
    expect(readdirSync(homes)).toHaveLength(1);
    await api.workspaces({ name: "one" }).delete();
    expect(readdirSync(homes)).toEqual([]);
    // The files of the session stay.
    expect(existsSync(join(root, "trees/one-other/a.txt"))).toBe(true);
  });

  test("a query only gets to the databases that the sandbox has", async () => {
    const clone = await open();
    for (const file of [join(clone, "app.db"), join(root, "outside/app.db")]) {
      const created = new Database(file);
      created.run("CREATE TABLE users (name TEXT)");
      created.close();
    }
    const add = (path: string) => api["data-sources"].post({ session: "session-1", kind: "sqlite", path });
    const { data } = await add("app.db");
    expect(data).toMatchObject({ location: "app.db" });
    const outside = join(root, "outside/app.db");
    expect((await add(outside)).error?.value).toEqual({ error: `There is no file '${outside}'` });
    const text = `ATTACH '${outside}' AS o; SELECT 1`;
    const { data: result } = await api["data-sources"]({ id: data?.id ?? 0 }).query.post({
      session: "session-1",
      text,
    });
    expect(result).toMatchObject({ error: `unable to open database: ${outside}` });
  });

  const selectOne = "SELECT 1 AS a";
  for (const { kind, hasPort, create, one, sleep } of [
    {
      kind: "postgres",
      hasPort: hasPostgresPort,
      create: createPostgres,
      one: selectOne,
      sleep: "SELECT pg_sleep(30)",
    },
    {
      kind: "mysql",
      hasPort: hasMysqlPort,
      create: () => createMysql(),
      one: selectOne,
      sleep: "SELECT SLEEP(30)",
    },
    {
      kind: "redis",
      hasPort: hasRedisPort,
      create: () => createRedis(),
      one: 'EVAL "return 1" 0',
      sleep: "BLPOP nothing 30",
    },
  ] as const) {
    test.skipIf(!hasPort)(
      `a query only gets to a server that the sandbox can connect to, and stops there too: ${kind}`,
      async () => {
        const { url, options, countRunning, drop } = await create();
        try {
          await open();
          const { sandbox, status } = watch();
          const add = () => api["data-sources"].post({ session: "session-1", kind, url });
          expect((await add()).status).toBe(409);
          // The user is asked about it, as for any other program.
          const { requests } = await sandbox(({ requests }) => requests.length > 0);
          expect(requests).toMatchObject([{ protocol: "tcp", port: options.port }]);
          // It takes a moment until it gets through. The address that a name leads to can be asked about as well.
          for (let i = 0; i < 100 && (await add()).status !== 200; i++) {
            for (const target of status().sandbox?.requests ?? []) sandboxes.decide(1, target, true);
            await Bun.sleep(50);
          }

          const query = (text: string, signal?: AbortSignal) =>
            api["data-sources"]({ id: 1 }).query.post({ session: "session-1", text }, { fetch: { signal } });
          expect((await query(one)).data?.results).toMatchObject([{ rows: [[1]] }]);
          const waiting = new AbortController();
          const endless = query(sleep, waiting.signal);
          while ((await countRunning(sleep)) === 0) await Bun.sleep(50);
          waiting.abort();
          await Promise.allSettled([endless]);
          const end = Date.now() + 5000;
          while ((await countRunning(sleep)) > 0 && Date.now() < end) await Bun.sleep(50);
          expect(await countRunning(sleep)).toBe(0);
        } finally {
          await drop();
        }
      },
    );
  }

  test("a search only gets to the files of the clone, also with a link out of it", async () => {
    const clone = await open();
    symlinkSync(join(root, "outside"), join(clone, "link"));
    symlinkSync(join(root, "outside/secret"), join(clone, "secret"));
    writeFileSync(join(clone, "b.txt"), "outside\n");
    const { data } = await api.search.post({
      session: "session-1",
      ...{ pattern: "outside|secret", isRegex: true, isCaseSensitive: false },
      ...{ excluded: [], includesIgnored: false },
    });
    expect(data?.files.map(({ path, lines }) => [path, lines.length])).toEqual([
      ["b.txt", 1],
      ["secret", 0],
    ]);
  });

  test("without the sandbox, the sessions make way for one with a worktree, and the other way around", async () => {
    const clone = await open();
    const sandbox = api.workspaces({ name: "one" }).sandbox;
    const { type } = await show();
    type("sleep 1000\r");
    await Bun.sleep(200);
    const { error } = await sandbox.put({ isEnabled: false, window: "me" });
    expect(error?.value).toMatchObject({ others: 0, terminals: [{ program: "sleep" }] });
    expect((await sandbox.put({ isEnabled: false, window: "me", force: true })).data).toMatchObject({
      isEnabled: false,
    });
    const list = async () => (await api.workspaces({ name: "one" }).sessions.get()).data;
    expect(await list()).toMatchObject([{ id: 2, name: "main", worktree: repository }]);
    expect(await (await show("session-2/terminal-1")).run("echo $SECRET_TOKEN")).toBe("secret");
    // The clone comes back with all that was in it.
    writeFileSync(join(clone, "kept"), "");
    await sandbox.put({ isEnabled: true, window: "me", force: true });
    expect(await list()).toMatchObject([{ id: 3, name: "main", worktree: clone }]);
  });

  test("Git never runs in a clone outside of the sandbox, also not for another workspace", async () => {
    const clone = await open();
    symlinkSync(clone, join(root, "link"));
    for (const directory of [clone, join(root, "link")]) {
      const { error } = await api.workspaces.post({ name: "two", directory });
      expect(error?.value).toEqual({
        field: "directory",
        error: `'${directory}' is in the files of a session with a sandbox`,
      });
    }
    const { error } = await api
      .workspaces({ name: "one" })
      .sessions.post({ branch: "b", worktree: join(clone, "nested") });
    expect(error?.value).toMatchObject({ field: "worktree" });
    expect(lstatSync(clone).isDirectory()).toBe(true);
  });

  test("a clone has what the workspace knows of its remote, without the credentials for that", async () => {
    git(repository, "remote", "add", "origin", "https://me:token@example.com/app.git");
    git(repository, "update-ref", "refs/remotes/origin/main", "main~1");
    git(repository, "update-ref", "refs/remotes/origin/released", "main");
    const clone = await open();
    expect(git(clone, "remote", "get-url", "origin")).toBe("https://example.com/app.git");
    expect(git(clone, "branch", "--remotes", "--format=%(refname) %(subject)").split("\n").sort()).toEqual([
      "refs/remotes/origin/main First",
      "refs/remotes/origin/released Files",
    ]);
    expect(git(clone, "status", "--porcelain")).toBe("");
    // Another session gets the branches of the workspace, which has not taken its name away.
    renameSync(join(root, "trees"), join(root, "trees-before"));
    const { data } = await api.workspaces({ name: "one" }).branches.get();
    expect(data).toEqual([{ name: "main", worktree: null }]);
    renameSync(join(root, "trees-before"), join(root, "trees"));
  });
});
