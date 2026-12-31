import type { Database } from "bun:sqlite";
import { afterEach, beforeEach, expect, test } from "bun:test";
import { existsSync, mkdirSync, readdirSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { dirname, join } from "node:path";
import { treaty } from "@elysiajs/eden";
import { HocuspocusProvider } from "@hocuspocus/provider";
import type { Api } from "./api.ts";
import { openDatabase } from "./database.ts";
import type { SessionStatus } from "./documents.ts";
import { openSandboxes } from "./sandbox/sandboxes.ts";
import { TABS } from "./tabs.ts";
import type { TerminalStatus } from "./terminal-status.ts";
import { openTerminals, type TerminalEvent, type TerminalName, type TerminalRequest } from "./terminals.ts";
import { createOpenApp } from "./test-app.ts";
import { createTemporaryDirectory, initRepository } from "./test-repository.ts";

const { SHELL, HOME, XDG_CONFIG_HOME } = process.env;

let root: string;
let worktree: string;
let db: Database;
let app: ReturnType<typeof createOpenApp>;
let sockets: WebSocket[];

beforeEach(() => {
  root = createTemporaryDirectory();
  worktree = initRepository(join(root, "worktree"));
  mkdirSync(join(root, "home"));
  writeFileSync(join(root, "home/.bash_profile"), "PS1='$ '; export FROM_PROFILE=yes\n");
  Object.assign(process.env, { SHELL: "/bin/bash", HOME: join(root, "home") });
  // Fish would look for its files there, and not in the home directory.
  delete process.env.XDG_CONFIG_HOME;
  db = openDatabase(":memory:");
  db.query(
    "INSERT INTO workspaces (id, name, directory, last_opened_at, sandbox) VALUES (1, 'one', $directory, 0, 0)",
  ).run({ directory: worktree });
  db.query("INSERT INTO sessions (workspace_id, name, worktree) VALUES (1, 'main', $worktree)").run({
    worktree,
  });
  app = createApp();
  app.listen(0);
  sockets = [];
});

afterEach(async () => {
  for (const socket of sockets) socket.close();
  await app.stop(true);
  Object.assign(process.env, { SHELL, HOME });
  if (XDG_CONFIG_HOME !== undefined) process.env.XDG_CONFIG_HOME = XDG_CONFIG_HOME;
  rmSync(root, { recursive: true });
});

function createApp() {
  const sandboxes = openSandboxes(db, root);
  return createOpenApp(db, { sandboxes, terminals: openTerminals(db, sandboxes, 100, root) });
}

function address() {
  return `localhost:${app.server?.port}`;
}

/** Shows a terminal as a window would, and returns what that got and what it can do. A slow one prints nothing. */
async function show(name: TerminalName = "session-1/terminal-1", cols = 80, rows = 24, isSlow = false) {
  const socket = new WebSocket(`ws://${address()}/api/terminals?name=${name}`);
  socket.binaryType = "arraybuffer";
  sockets.push(socket);
  const events: TerminalEvent[] = [];
  let output = "";
  let length = 0;
  const request = (message: TerminalRequest) => socket.send(JSON.stringify(message));
  const print = () => request({ type: "printed", length });
  socket.addEventListener("message", ({ data }) => {
    if (typeof data === "string") return events.push(JSON.parse(data));
    const text = Buffer.from(data).toString();
    output += text;
    length += data.byteLength;
    // Fish asks what kind of terminal this is, and waits for the answer.
    if (text.includes("\x1b[0c")) request({ type: "reply", data: "\x1b[?62;22c" });
    if (!isSlow) print();
  });
  const resize = (cols: number, rows: number) => request({ type: "size", cols, rows });
  await until(() => socket.readyState === WebSocket.OPEN);
  resize(cols, rows);
  // The shell takes no input until it has its prompt.
  await until(() => output.includes("$ ") || events.some(({ type }) => type === "error"));
  return {
    socket,
    events,
    resize,
    print,
    type: (data: string) => request({ type: "input", data }),
    reply: (data: string) => request({ type: "reply", data }),
    output: () => output,
    prints: (text: string) => until(() => output.includes(text), `"${text}" in ${JSON.stringify(output)}`),
  };
}

async function until(check: () => boolean, what = "it") {
  const end = Date.now() + 3000;
  while (!check()) {
    if (Date.now() > end) throw new Error(`${what} did not happen in time`);
    await Bun.sleep(5);
  }
}

/** Has the shell write the id of its process to a file, and returns a function that tells whether it still runs. */
async function findProcess(terminal: Awaited<ReturnType<typeof show>>) {
  const file = join(root, "pid");
  terminal.type(`echo $$ > ${file}\r`);
  await until(() => existsSync(file) && readFileSync(file, "utf8") !== "");
  const id = Number(readFileSync(file, "utf8"));
  return () => existsSync(`/proc/${id}`);
}

test("a terminal has the login shell of the user with their profile, in the worktree of the session", async () => {
  process.env.PORT = "1234";
  process.env.NOTIFY_SOCKET = "/run/notify";
  const terminal = await show();
  delete process.env.PORT;
  delete process.env.NOTIFY_SOCKET;
  terminal.type("shopt -q login_shell && echo login-$FROM_PROFILE-$0; pwd\r");
  await terminal.prints("login-yes--bash");
  await terminal.prints(`${worktree}\r\n`);
  // These are about the server.
  terminal.type('echo "[$NODE_ENV$PORT$NOTIFY_SOCKET]" $TERM $SHELL; stty size\r');
  await terminal.prints("[] xterm-256color /bin/bash\r\n24 80\r\n");
});

test("a window that comes later gets what was there, and then all of them get the same", async () => {
  const one = await show();
  one.type("echo fir''st\r");
  await one.prints("first\r\n");
  const two = await show();
  expect(two.output()).toBe(one.output());
  expect(two.events).toEqual([{ type: "start" }, { type: "size", cols: 80, rows: 24 }, { type: "live" }]);
  two.type("echo sec''ond\r");
  await one.prints("second\r\n");
  await two.prints("second\r\n");
});

test("terminals and sessions have shells of their own", async () => {
  db.run("INSERT INTO sessions (workspace_id, name, worktree) VALUES (1, 'other', '/')");
  const [one, two, other] = [
    await show(),
    await show("session-1/terminal-2"),
    await show("session-2/terminal-1"),
  ];
  one.type("name=one; echo [$name]\r");
  await one.prints("[one]");
  two.type("echo [$name]\r");
  await two.prints("[]");
  other.type("echo [$PWD]\r");
  await other.prints("[/]");
});

test("the shell goes on while no window shows it", async () => {
  const one = await show();
  one.type(`(sleep 0.2; echo la''ter)\r`);
  await one.prints("ter)");
  one.socket.close();
  await Bun.sleep(400);
  await (await show()).prints("later\r\n");
});

test("it is as wide as the widest window, and as high as all windows have room for", async () => {
  const one = await show(undefined, 100, 30);
  const two = await show(undefined, 120, 20);
  await until(() => one.events.length === 4);
  expect(one.events.at(-1)).toEqual({ type: "size", cols: 120, rows: 20 });
  expect(two.events.map(({ type }) => type)).toEqual(["start", "size", "live", "size"]);
  one.type("stty size\r");
  await one.prints("20 120\r\n");

  two.socket.close();
  await until(() => one.events.length === 5);
  expect(one.events.at(-1)).toEqual({ type: "size", cols: 100, rows: 30 });
  one.resize(90, 30);
  await until(() => one.events.length === 6);
  // One that comes later gets the output with the sizes that it was for.
  const three = await show(undefined, 90, 30);
  expect(three.events.filter(({ type }) => type === "size").length).toBeGreaterThan(2);
  expect(three.events.slice(-2)).toEqual([{ type: "size", cols: 90, rows: 30 }, { type: "live" }]);
});

test("only the window that was used last replies to programs", async () => {
  const [one, two] = [await show(), await show()];
  // Until it says so, the shell can still have the terminal in another mode.
  one.type("echo rea''dy; cat\r");
  await two.prints("ready\r\n");
  for (const window of [one, two]) window.reply(window === one ? "from-one\r" : "from-two\r");
  await one.prints("from-one\r\nfrom-one\r\n");
  one.socket.close();
  await Bun.sleep(50);
  two.reply("from-two\r");
  await two.prints("from-two\r\nfrom-two\r\n");
  // Only what it sent after the other one was gone.
  expect(two.output().split("from-two")).toHaveLength(3);
});

test("the windows hear when the shell ends, and the next one gets a new shell", async () => {
  const [one, two] = [await show(), await show()];
  one.type("echo o''ld; exit\r");
  for (const { events, socket } of [one, two]) {
    await until(() => socket.readyState === WebSocket.CLOSED);
    expect(events.at(-1)).toEqual({ type: "end" });
  }
  const three = await show();
  expect(three.output()).not.toContain("old");
});

test("the shell ends when its tab closes, but not when that moves", async () => {
  const terminal = await show();
  const isRunning = await findProcess(terminal);
  const provider = new HocuspocusProvider({ url: `ws://${address()}/api/documents`, name: "session-1" });
  await until(() => provider.isSynced);
  const tabs = provider.document.getMap(TABS);
  tabs.set("terminal-1", { area: "bottom", position: 0 });
  tabs.set("main-1", { area: "main", position: 0 });
  tabs.set("terminal-1", { area: "main", position: 1 });
  tabs.delete("main-1");
  await until(() => !provider.hasUnsyncedChanges);
  await Bun.sleep(50);
  expect(isRunning()).toBe(true);

  tabs.delete("terminal-1");
  await until(() => !isRunning() && terminal.socket.readyState === WebSocket.CLOSED);
  // The window closes its tab when it gets this, but there can be a new one with the same name by then.
  expect(terminal.events).not.toContainEqual({ type: "end" });
  provider.destroy();
});

/** What the shell of the terminal waits for, as the server says. */
async function findRunning() {
  const { api } = treaty<Api>(`http://${address()}`);
  return (await api.terminals.process.get({ query: { name: "session-1/terminal-1" } })).data?.process;
}

test("the server knows which program the shell waits for", async () => {
  expect(await findRunning()).toBeNull();
  const terminal = await show();
  expect(await findRunning()).toBeNull();
  terminal.type("sleep 60 & echo rea''dy\r");
  await terminal.prints("ready");
  // This one is in the background.
  expect(await findRunning()).toBeNull();
  terminal.type("clear; sleep 60\r");
  while ((await findRunning()) !== "sleep") await Bun.sleep(5);
  terminal.type("\x03");
  while ((await findRunning()) !== null) await Bun.sleep(5);
  // The first program of the group is gone.
  terminal.type("true | sleep 60\r");
  while ((await findRunning()) !== "sleep") await Bun.sleep(5);
});

/** Opens the session as a window would, and returns what that gets to know about it. */
function openSession() {
  let status: Partial<SessionStatus> = {};
  const provider = new HocuspocusProvider({
    url: `ws://${address()}/api/documents`,
    name: "session-1",
    onStateless: ({ payload }) => {
      status = { ...status, ...JSON.parse(payload) };
    },
  });
  return { status: () => status, close: () => provider.destroy() };
}

test("those that have the session open know which program is in the foreground", async () => {
  const session = openSession();
  const list = () =>
    Object.entries(session.status().terminals ?? {}).map(([id, { program }]) => [id, program]);
  const runs = (programs: Record<string, string>) =>
    until(() => Bun.deepEquals(Object.fromEntries(list()), programs), `${JSON.stringify(programs)}`);
  await until(() => session.status().terminals !== undefined);
  await runs({});
  expect(session.status().shell).toBe("bash");

  const terminal = await show();
  await show("session-1/terminal-2");
  await runs({ "terminal-1": "bash", "terminal-2": "bash" });
  terminal.type("sleep 60\r");
  await runs({ "terminal-1": "sleep", "terminal-2": "bash" });
  terminal.type("\x03");
  await runs({ "terminal-1": "bash", "terminal-2": "bash" });
  // The first program of the group is gone.
  terminal.type("true | sleep 60\r");
  await runs({ "terminal-1": "sleep", "terminal-2": "bash" });
  terminal.type("\x03");
  // Node has this name for its main thread.
  const node = join(root, "node-MainThread");
  writeFileSync(node, "#!/bin/sh\nsleep 60\n:\n", { mode: 0o755 });
  terminal.type(`${node}\r`);
  await runs({ "terminal-1": "node", "terminal-2": "bash" });
  terminal.type("\x03");
  // Another program can take the place of the shell.
  terminal.type("exec cat\r");
  await runs({ "terminal-1": "cat", "terminal-2": "bash" });
  terminal.type("\x04");
  await runs({ "terminal-2": "bash" });
  session.close();
});

/** Opens a terminal, and returns functions that type in it and that wait until it has a status. */
async function followStatus() {
  const session = openSession();
  const terminal = await show();
  const status = () => session.status().terminals?.["terminal-1"]?.status;
  const has = (expected: TerminalStatus) => until(() => status() === expected, `"${expected}"`);
  await has("idle");
  const type = async (data: string) => {
    // The status is there before the prompt, and until then the shell can lose what is typed.
    await Bun.sleep(100);
    terminal.type(data);
  };
  return { ...terminal, type, status, has, close: session.close };
}

const PROFILES = {
  bash: { ".bash_profile": "PS1='$ '; PROMPT_COMMAND='true; false'; export FROM_PROFILE=yes\n" },
  // This has the prompt itself, so that the files of the user are all there with it.
  zsh: { ".zshenv": "FROM_ENV='$ '\n", ".zshrc": "PS1=$FROM_ENV; export FROM_PROFILE=yes\n" },
  fish: { ".config/fish/config.fish": "set -x FROM_PROFILE yes; function fish_prompt; echo '$ '; end\n" },
};

for (const [name, files] of Object.entries(PROFILES)) {
  const shell = Bun.which(name) ?? "";
  test.skipIf(!shell)(
    `those that have the session open know how the last command went in ${name}`,
    async () => {
      process.env.SHELL = shell;
      for (const [file, text] of Object.entries(files)) {
        mkdirSync(dirname(join(root, "home", file)), { recursive: true });
        writeFileSync(join(root, "home", file), text);
      }
      const terminal = await followStatus();
      await terminal.type("sleep 0.5\r");
      await terminal.has("running");
      await terminal.has("succeeded");
      // A line without a command, and one that is given up.
      await terminal.type("\rfalse\x03");
      await Bun.sleep(300);
      expect(terminal.status()).toBe("succeeded");
      await terminal.type("sh -c 'sleep 0.3; exit 3'\r");
      await terminal.has("running");
      await terminal.has("failed");
      await terminal.type("sleep 60\r");
      await terminal.has("running");
      await terminal.type("\x03");
      await terminal.has("failed");
      // The hooks leave nothing behind for the programs. In fish, grep is a function that adds colors.
      await terminal.type("env | command grep -E '^(ENV|ZDOTDIR|MP_DEV_.*|FROM_PROFILE)='; echo do''ne\r");
      await terminal.prints("FROM_PROFILE=yes\r\n");
      await terminal.prints("done\r\n");
      await terminal.has("succeeded");
      expect(terminal.output()).not.toMatch(/^(ENV|ZDOTDIR|MP_DEV_.*)=/m);
      // The new one is without hooks.
      await terminal.type(`exec ${shell}\r`);
      await terminal.has("running");
      await terminal.has("idle");
      await terminal.type("sleep 0.5\r");
      await terminal.has("running");
      await terminal.has("idle");
      terminal.close();
    },
    15_000,
  );
}

test("those that have the session open know what a program reports about itself", async () => {
  // It goes on to the next state with each key.
  const file = join(root, "agent");
  const lines = [
    "#!/bin/bash",
    "stty -echo -icanon",
    "printf '\\e]7501;?\\e\\\\'",
    "IFS= read -rst 2 -d '\\' answer",
    "[[ $answer == $'\\e]7501;?\\e' ]] || exit 1",
    "for state in blocked working done error idle; do",
    "  printf '\\e]7501;state=%s:app=agent\\a' $state",
    "  read -rsn 1",
    "done",
    "stty sane",
  ];
  writeFileSync(file, `${lines.join("\n")}\n`, { mode: 0o755 });
  const terminal = await followStatus();
  await terminal.type(`${file}\r`);
  for (const status of ["blocked", "running", "succeeded", "failed", "idle"] as const) {
    await terminal.has(status);
    await terminal.type("x");
  }
  await terminal.has("succeeded");
  terminal.close();
});

test("a shell without hooks only shows whether a program runs", async () => {
  process.env.SHELL = "/bin/sh";
  writeFileSync(join(root, "home/.profile"), "PS1='$ '\n");
  const terminal = await followStatus();
  await terminal.type("false\r");
  await Bun.sleep(300);
  expect(terminal.status()).toBe("idle");
  await terminal.type("sleep 60\r");
  await terminal.has("running");
  await terminal.type("\x03");
  await terminal.has("idle");
  terminal.close();
});

test("the shell has the variables that the hooks need for themselves", async () => {
  Object.assign(process.env, { ENV: "/a b", ZDOTDIR: join(root, "z") });
  mkdirSync(join(root, "z"));
  writeFileSync(join(root, "z/.zshrc"), "PS1='$ '\n");
  const bash = await show();
  process.env.SHELL = Bun.which("zsh") ?? "/bin/bash";
  const zsh = await show("session-1/terminal-2");
  delete process.env.ENV;
  delete process.env.ZDOTDIR;
  for (const terminal of [bash, zsh]) {
    terminal.type('echo "[$ENV]" "[$ZDOTDIR]"\r');
    await terminal.prints(`[/a b] [${join(root, "z")}]\r\n`);
  }
});

test("a program ends with its terminal, also if it would go on without one", async () => {
  const terminal = await show();
  const file = join(root, "program");
  terminal.type(`bash -c 'trap "" HUP; echo $$ > ${file}; while :; do sleep 0.1; done'\r`);
  await until(() => existsSync(file) && readFileSync(file, "utf8") !== "");
  const process = `/proc/${readFileSync(file, "utf8").trim()}`;
  const provider = new HocuspocusProvider({ url: `ws://${address()}/api/documents`, name: "session-1" });
  await until(() => provider.isSynced);
  const tabs = provider.document.getMap(TABS);
  tabs.set("terminal-1", { area: "bottom", position: 0 });
  await until(() => !provider.hasUnsyncedChanges);
  expect(existsSync(process)).toBe(true);
  tabs.delete("terminal-1");
  await until(() => !existsSync(process));
  provider.destroy();
});

test("the shell ends with its session", async () => {
  db.query("INSERT INTO sessions (workspace_id, name, worktree) VALUES (1, 'other', $worktree)").run({
    worktree,
  });
  const other = await show("session-2/terminal-1");
  const isRunning = await findProcess(await show());
  const { api } = treaty<Api>(`http://${address()}`);
  await api
    .workspaces({ name: "one" })
    .sessions({ id: 1 })
    .delete(null, { query: { window: "me" } });
  await until(() => !isRunning());
  other.type("echo st''ill\r");
  await other.prints("still\r\n");
});

test("a session with a program that runs only closes with force", async () => {
  const terminal = await show();
  const { api } = treaty<Api>(`http://${address()}`);
  const close = (force: boolean) =>
    api
      .workspaces({ name: "one" })
      .sessions({ id: 1 })
      .delete(null, { query: { window: "me", force } });
  terminal.type("sleep 60\r");
  const process = api.terminals.process;
  while ((await process.get({ query: { name: "session-1/terminal-1" } })).data?.process !== "sleep") {
    await Bun.sleep(20);
  }
  const obstacles = { others: 0, terminals: [{ program: "sleep" }], buffers: [], queries: [] };
  expect((await close(false)).error?.value).toEqual(obstacles);
  // It has the name of its tab too, if that has one. The other terminal has nothing to lose.
  await show("session-1/terminal-2");
  const provider = new HocuspocusProvider({
    url: `ws://${address()}/api/documents?window=me`,
    name: "session-1",
  });
  await until(() => provider.isSynced);
  provider.document.getMap(TABS).set("terminal-1", { area: "bottom", position: 0, name: "server" });
  await until(() => !provider.hasUnsyncedChanges);
  const named = { ...obstacles, terminals: [{ name: "server", program: "sleep" }] };
  expect((await close(false)).error?.value).toEqual(named);
  provider.destroy();
  expect((await close(true)).status).toBe(200);
});

test("the shell ends with its workspace, and with the server", async () => {
  const { api } = treaty<Api>(`http://${address()}`);
  const isRunning = await findProcess(await show());
  db.run(
    "INSERT INTO workspaces (id, name, directory, last_opened_at, sandbox) VALUES (2, 'two', '/', 0, 0)",
  );
  db.run("INSERT INTO sessions (id, workspace_id, name, worktree) VALUES (2, 2, 'main', '/')");
  await api.workspaces({ name: "one" }).delete();
  await until(() => !isRunning());

  rmSync(join(root, "pid"));
  const isOtherRunning = await findProcess(await show("session-2/terminal-1"));
  expect(isOtherRunning()).toBe(true);
  await app.stop(true);
  await until(() => !isOtherRunning());
  app = createOpenApp(db);
  app.listen(0);
});

test("a window hears when there can be no shell", async () => {
  const error = { type: "error", error: "The server could not start the shell" } as const;
  for (const name of ["session-9/terminal-1", "session-1/terminal-0", "session-1/a"] as TerminalName[]) {
    expect((await show(name)).events).toEqual([error]);
  }
  db.run("UPDATE sessions SET worktree = '/does/not/exist'");
  expect((await show()).events).toEqual([error]);
});

test("a window that cannot keep up skips output, and does not hold up the others", async () => {
  const megabyte = 1024 * 1024;
  const [fast, slow] = [await show(), await show(undefined, 80, 24, true)];
  fast.type("seq 1 1000000; echo do''ne\r");
  await fast.prints("1000000\r\ndone\r\n");
  await Bun.sleep(50);
  expect(slow.output().length).toBeWithin(2 * megabyte, 3 * megabyte);
  expect(slow.events.map(({ type }) => type)).toEqual(["start", "size", "live"]);

  // Once it has printed all that it got, it gets the end of what there was.
  const { length } = slow.output();
  slow.print();
  await until(() => slow.events.length === 6);
  expect(slow.events.slice(3).map(({ type }) => type)).toEqual(["start", "size", "live"]);
  const rest = slow.output().slice(length);
  expect(rest.length).toBeLessThan(megabyte);
  // Its first line has the modes that are still set.
  expect(fast.output().endsWith(rest.slice(rest.indexOf("\n") + 1))).toBe(true);
});

test("a program can read an image that is pasted, until the terminal closes", async () => {
  const api = treaty<Api>(address()).api;
  const paste = (type: string, name = "session-1/terminal-1") =>
    api.terminals.images.post({ image: new File(["pixels"], "image", { type }) }, { query: { name } });
  expect((await paste("image/png")).status).toBe(404);
  const terminal = await show();
  const other = await show("session-1/terminal-2");
  const { data } = await paste("image/png");
  if (!data) throw new Error("the image was not saved");
  expect(data.path).toMatch(/\/pasted-images\/[\w-]+\.png$/);
  terminal.type(`echo [$(cat ${data.path})]\r`);
  await terminal.prints("[pixels]");

  expect((await paste("image/jpeg")).data?.path).toEndWith(".jpeg");
  expect((await paste("image/svg+xml", "session-1/terminal-2")).data?.path).toEndWith(".svg");
  expect((await paste("text/plain")).status).toBe(415);
  expect((await paste("image/../../x")).status).toBe(415);
  const list = () => readdirSync(join(root, "pasted-images"));
  expect(list()).toHaveLength(3);
  terminal.type("exit\r");
  await until(() => list().length === 1);
  other.type("exit\r");
  await until(() => list().length === 0);
});

test("another site cannot open a terminal", async () => {
  const socket = new WebSocket(`ws://${address()}/api/terminals?name=session-1/terminal-1`, {
    headers: { Origin: "http://example.com" },
  });
  sockets.push(socket);
  const { promise, resolve } = Promise.withResolvers<boolean>();
  socket.addEventListener("open", () => resolve(true));
  socket.addEventListener("close", () => resolve(false));
  expect(await promise).toBe(false);
});

test("a lot of input and output comes through", async () => {
  const terminal = await show();
  const file = join(root, "pasted");
  terminal.type(`stty -echo; echo rea''dy; cat > ${file}\r`);
  await terminal.prints("ready\r\n");
  const pasted = `${"x".repeat(99)}\n`.repeat(5000);
  terminal.type(`${pasted}\x04`);
  await until(() => existsSync(file) && readFileSync(file, "utf8").length === pasted.length);
  terminal.type("seq 1 300000; echo do''ne\r");
  await terminal.prints("300000\r\ndone\r\n");
  expect(terminal.output()).toContain("\r\n299998\r\n299999\r\n300000\r\n");
});
