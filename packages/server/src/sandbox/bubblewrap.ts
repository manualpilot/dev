import {
  closeSync,
  existsSync,
  mkdirSync,
  openSync,
  readdirSync,
  readFileSync,
  rmSync,
  writeFileSync,
} from "node:fs";
import { homedir } from "node:os";
import { join } from "node:path";
import { getSandboxEnvironment, getSystemdEnvironment } from "../environment.ts";
import { findLinkTarget, listHomeLinks, type Mount } from "./paths.ts";

// These have full paths, as there can be others in PATH, and Ubuntu only lets this very bwrap make a sandbox.
export const BWRAP = "/usr/bin/bwrap";
export const NSENTER = "/usr/bin/nsenter";
const SETPRIV = "/usr/bin/setpriv";
const ENV = "/usr/bin/env";
const SYSTEMD_RUN = "/usr/bin/systemd-run";
/** Starts a command in place of itself. It would fill in what looks like a variable in there without the last one. */
const RUN_SCOPE = [SYSTEMD_RUN, "--user", "--scope", "--quiet", "--collect", "--expand-environment=no"];
const SYSTEMCTL = "/usr/bin/systemctl";

/** All that nsenter has to enter to be a part of a sandbox. */
const NAMESPACES = ["--user", "--mount", "--pid", "--net", "--ipc", "--uts", "--cgroup"];

/** The home directory in every sandbox. Nothing is mounted in it, as one sandbox could prepare that for the next. */
export const SANDBOX_HOME = "/sandbox-home";

/** Where the server itself is in every sandbox, for what it runs there. */
const SERVER_DIRECTORY = "/run/mp-dev";

/**
 * Makes the links in the home directory, and leaves alone what is there. First it removes the links to paths that the
 * sandbox does not have anymore, as programs could not write their own files there. The arguments are the real home
 * directory, and then pairs of a link and its target.
 */
const LINK = `find ${SANDBOX_HOME} -xdev -maxdepth 4 -xtype l -lname "$0/*" -delete 2>/dev/null
while [ $# -gt 1 ]; do
  [ -e "$1" ] || [ -L "$1" ] || { mkdir -p "\${1%/*}" && ln -s "$2" "$1"; } 2>/dev/null
  shift 2
done`;

/** Does the same, and then keeps the sandbox running. */
const INIT = `${LINK}
echo ready
exec sleep infinity`;

/** Runs a command, and then another one in its place. It prints the marks that a shell with our hooks does. */
const SETUP = `printf '\\033]7717;start\\a$ %s\\n' "$1"
/bin/sh -c "$1"
printf '\\033]7717;end;%s\\a' $?
shift
exec "$@"`;

export interface Limits {
  memory?: string;
  processes?: number;
}

interface SandboxOptions {
  /** Names it for systemd. No other one can have the same. With a dash in it, it would be a part of another one. */
  name: string;
  /** For what only the server uses, which has to be there. */
  directory: string;
  /** The directory with the files of the session. */
  clone: string;
  /** That of this computer which is the home directory in the sandbox. */
  home: string;
  mounts: readonly Mount[];
  /** What it can read of the server's own, which does not show up in its home directory. */
  ownMounts?: readonly Mount[];
  limits: Limits;
}

export type Sandbox = Awaited<ReturnType<typeof startSandbox>>;

/** Why there is no sandbox, in words that are for the user. */
export class SandboxError extends Error {}

/**
 * Starts a sandbox, which has no network yet. It only has one process that waits. Everything else joins it, for as long
 * as it runs. It ends with the server.
 */
export async function startSandbox({
  name,
  directory,
  clone,
  home,
  mounts,
  ownMounts = [],
  limits,
}: SandboxOptions) {
  const slice = `${name}.slice`;
  const properties = [
    // Otherwise it would only get slow, as the rest goes on the disk.
    ...(limits.memory === undefined ? [] : [`MemoryMax=${limits.memory}`, "MemorySwapMax=0"]),
    ...(limits.processes === undefined ? [] : [`TasksMax=${limits.processes}`]),
  ];
  if (properties.length > 0) await runSystemctl("set-property", "--runtime", slice, ...properties);

  const resolvConf = join(directory, "resolv.conf");
  writeFileSync(resolvConf, "nameserver 127.0.0.1\n");
  const statusPath = join(directory, "status.json");
  const status = openSync(statusPath, "w", 0o600);
  const flags = [
    ...["--unshare-all", "--die-with-parent", "--clearenv", "--json-status-fd", "3"],
    ...["--ro-bind", "/usr", "/usr", "--ro-bind", "/etc", "/etc"],
    ...["bin", "sbin", "lib", "lib64"].flatMap((link) => ["--symlink", `usr/${link}`, `/${link}`]),
    ...["--proc", "/proc", "--dev", "/dev", "--tmpfs", "/tmp", "--tmpfs", "/run"],
    ...["--tmpfs", "/var/tmp", "--symlink", "../run", "/var/run"],
    ...["--ro-bind", resolvConf, findLinkTarget("/etc/resolv.conf")],
    ...["--bind", home, SANDBOX_HOME],
    ...listServerFiles().flatMap(({ source, target }) => ["--ro-bind", source, target]),
    // What is in another one comes after that.
    ...[...mounts, ...ownMounts]
      .sort((a, b) => a.target.length - b.target.length)
      .flatMap(({ source, target, access }) => [toFlag(access), source, target]),
    ...["--bind", clone, clone, "--chdir", clone],
    // A program could replace the links in there, and what joins the sandbox later would load its files.
    ...["--remount-ro", "/run", "--remount-ro", "/"],
  ];
  const toLinks = (mounts: readonly Mount[]) => [
    homedir(),
    ...listHomeLinks(mounts, SANDBOX_HOME).flatMap(({ link, target }) => [link, target]),
  ];

  let child: Bun.Subprocess<"ignore", "pipe", "pipe">;
  try {
    child = Bun.spawn(
      [
        ...[...RUN_SCOPE, `--slice=${slice}`, "--"],
        ...[BWRAP, ...flags, "--", "/bin/sh", "-c", INIT, ...toLinks(mounts)],
      ],
      {
        env: { ...getSandboxEnvironment(), ...getSystemdEnvironment() },
        stdio: ["ignore", "pipe", "pipe", status],
      },
    );
  } catch {
    throw new SandboxError(`The sandbox needs ${SYSTEMD_RUN}`);
  } finally {
    closeSync(status);
  }
  // Its mounts are not there before this, although the status is.
  if (!(await readLine(child.stdout))) {
    const lines = (await new Response(child.stderr).text()).trim().split("\n");
    throw new SandboxError(`The sandbox could not start: ${lines.at(-1) || `code ${await child.exited}`}`);
  }
  child.stderr.cancel().catch(() => {});

  const stopSlice = async () => {
    await runSystemctl("stop", slice).catch(() => {});
    if (properties.length > 0) await runSystemctl("revert", slice).catch(() => {});
  };
  let processId: number;
  try {
    const [line = ""] = readFileSync(statusPath, "utf8").split("\n");
    processId = JSON.parse(line)["child-pid"];
    if (!Number.isInteger(processId)) throw new SandboxError("The sandbox could not start");
  } catch (error) {
    child.kill("SIGKILL");
    await stopSlice();
    throw error;
  }

  let scopes = 0;
  let isStopped = false;
  // Another process could get its id after this, and a command would then run there.
  child.exited.then(() => {
    isStopped = true;
  });
  /**
   * The command that runs another one in the sandbox. The variables are for that one. They are not in the environment
   * that this starts with, as they can come from the project, and the first part runs outside.
   */
  const enter = (
    command: readonly string[],
    cwd: string,
    variables: Readonly<Record<string, string>> = {},
  ) => {
    if (isStopped) throw new SandboxError("The sandbox has stopped");
    return [
      ...[NSENTER, `--target=${processId}`, ...NAMESPACES, "--preserve-credentials", `--wdns=${cwd}`],
      ...[SETPRIV, "--no-new-privs", ENV, ...getSystemdNames().flatMap((name) => ["-u", name])],
      ...Object.entries(variables).map(([name, value]) => `${name}=${value}`),
      ...command,
    ];
  };
  /**
   * The same for what goes on for longer. It has to be stopped too, as it does not end with the command here. It counts
   * for the limits of the sandbox, unlike a command that only enters it.
   */
  const enterScope = (
    kind: "terminal" | "service",
    command: readonly string[],
    cwd: string,
    variables: Readonly<Record<string, string>>,
  ) => {
    const unit = `${name}-${kind}${++scopes}.scope`;
    return {
      command: [
        ...[...RUN_SCOPE, `--unit=${unit}`, `--slice=${slice}`],
        // By default, all of it would end when one program needs more memory than there is.
        ...["--property=OOMPolicy=continue", "--property=TimeoutStopSec=2s", "--"],
        ...enter(command, cwd, variables),
      ],
      /** Ends all that is left of it. */
      stop: async () => void (await runSystemctl("stop", unit).catch(() => {})),
    };
  };
  return {
    enter,
    /** For a terminal, which can start with the setup command of the project. */
    enterTerminal: (
      command: readonly string[],
      cwd: string,
      variables: Readonly<Record<string, string>>,
      setup?: string,
    ) => {
      const full = setup === undefined ? command : ["/bin/sh", "-c", SETUP, "sh", setup, ...command];
      return enterScope("terminal", full, cwd, variables);
    },
    enterService: (command: readonly string[], cwd: string, variables: Readonly<Record<string, string>>) =>
      enterScope("service", command, cwd, variables),
    /** Makes the links in the home directory for other mounts than those that it started with. */
    link: async (mounts: readonly Mount[]) => {
      const command = enter(["/bin/sh", "-c", LINK, ...toLinks(mounts)], "/");
      await Bun.spawn(command, {
        cwd: "/",
        env: getSandboxEnvironment(),
        stdio: ["ignore", "ignore", "ignore"],
      }).exited;
    },
    /** That of a process in it. */
    processId,
    exited: child.exited,
    /** Ends all that runs in it. */
    stop: async () => {
      isStopped = true;
      child.kill("SIGKILL");
      await child.exited;
      await stopSlice();
    },
  };
}

/** The command that starts the server again, for something else, in a sandbox or not. */
export function getServerCommand(isSandboxed: boolean) {
  const files = listServerFiles();
  return files
    .map(({ source, target }) => (isSandboxed ? target : source))
    .flatMap((path, index) => (index === 0 ? [path] : [join(path, "index.ts")]));
}

/** What it takes to run the server. In development, that is Bun with the directory of this package. */
function listServerFiles() {
  const executable = { source: process.execPath, target: join(SERVER_DIRECTORY, "server") };
  if (Bun.isStandaloneExecutable) return [executable];
  return [executable, { source: join(import.meta.dir, ".."), target: join(SERVER_DIRECTORY, "src") }];
}

/** Names all that is for one server, with the id of its process. */
export function createServerName() {
  return `mpdev${process.pid}x${crypto.randomUUID().slice(0, 8)}`;
}

/**
 * Cleans up after servers that ended without doing so. What ran in their sandboxes has ended with them, but not what is
 * left of those.
 */
export async function removeOldSandboxes() {
  const parent = getRuntimeParent();
  // Either can be left without the other.
  const slices = await runSystemctl(
    "list-units",
    "--all",
    "--plain",
    "--no-legend",
    "--type=slice",
    "mpdev*",
  );
  const names = slices.split("\n").map((line) => line.replace(/\.slice\s.*/, ""));
  for (const name of new Set([...readdirSync(parent), ...names])) {
    const [, processId] = /^mpdev([1-9]\d*)x\w{8}s\d+$/.exec(name) ?? [];
    if (processId === undefined || existsSync(`/proc/${processId}`)) continue;
    for (const command of ["stop", "revert"]) await runSystemctl(command, `${name}.slice`).catch(() => {});
    rmSync(join(parent, name), { recursive: true, force: true });
  }
}

function getRuntimeParent() {
  const { XDG_RUNTIME_DIR } = process.env;
  if (!XDG_RUNTIME_DIR) throw new SandboxError("The sandbox needs the systemd of the user");
  return XDG_RUNTIME_DIR;
}

/** Makes the directory for what only the server uses, where no sandbox can see it. The paths of sockets have to be short. */
export function createRuntimeDirectory(name: string) {
  const directory = join(getRuntimeParent(), name);
  mkdirSync(directory, { recursive: true, mode: 0o700 });
  return directory;
}

/** Runs Git in a sandbox of its own, which only has one repository to read, and no network. */
export function getGitSandbox(clone: string, git: readonly Mount[]) {
  return [
    ...[BWRAP, "--unshare-all", "--die-with-parent", "--clearenv", "--new-session"],
    ...["--ro-bind", "/usr", "/usr"],
    ...["bin", "sbin", "lib", "lib64"].flatMap((link) => ["--symlink", `usr/${link}`, `/${link}`]),
    ...["--proc", "/proc", "--dev", "/dev", "--tmpfs", "/tmp"],
    ...git.flatMap(({ source, target }) => ["--ro-bind", source, target]),
    ...["--ro-bind", clone, clone, "--"],
  ];
}

function getSystemdNames() {
  return Object.keys(getSystemdEnvironment());
}

function toFlag(access: Mount["access"]) {
  return { read: "--ro-bind", write: "--bind", device: "--dev-bind" }[access];
}

async function runSystemctl(...args: string[]) {
  const { exited, stdout, stderr } = Bun.spawn([SYSTEMCTL, "--user", ...args], { stderr: "pipe" });
  const [output, error] = await Promise.all([new Response(stdout).text(), new Response(stderr).text()]);
  if (await exited) throw new SandboxError(`The sandbox could not start: ${error.trim()}`);
  return output;
}

/** Reads until the first line has ended. Returns undefined if it never does. */
export async function readLine(stream: ReadableStream<Uint8Array>) {
  const reader = stream.getReader();
  const decoder = new TextDecoder();
  let text = "";
  try {
    while (!text.includes("\n")) {
      const { done, value } = await reader.read();
      if (done) return;
      text += decoder.decode(value, { stream: true });
    }
    return text.slice(0, text.indexOf("\n"));
  } finally {
    reader.releaseLock();
  }
}
