import { existsSync, readFileSync } from "node:fs";
import { homedir } from "node:os";
import { delimiter, dirname, join } from "node:path";
import { findPathError } from "../directories.ts";
import type { FileAccess } from "../file-access.ts";
import type { StartService } from "../run.ts";
import { ConfigError } from "../sandbox/config.ts";
import { listUserMounts } from "../sandbox/paths.ts";

/** Where rust-analyzer finds Rust, as variables for it. */
interface Toolchain {
  variables: Record<string, string>;
  /** Whether it has the sources of the standard library. */
  hasSource: boolean;
}

/** In milliseconds. With a version that is not there yet, rustup downloads that first. */
const CHECK_TIMEOUT = 10 * 60 * 1000;

/** Prints whether there are sources. Fails if there is no toolchain. */
const CHECK = `command -v cargo >/dev/null || exit 1
sysroot=$(rustc --print sysroot) || exit 1
if [ -d "$sysroot/lib/rustlib/src/rust" ]; then echo complete; else echo incomplete; fi`;

/** What kind of directory the user has picked: that of rustup, or that of a single toolchain. */
function findToolchainKind(path: string) {
  if (existsSync(join(path, "toolchains"))) return "rustup";
  // The programs of rustup look the same, but are in a directory with more than a sandbox should have.
  if (existsSync(join(path, "bin/cargo")) && existsSync(join(path, "lib/rustlib"))) return "toolchain";
}

/** Finds what is wrong with the path of a toolchain. The sandboxes get to read all that is in there. */
export function findToolchainError(path: string, configDirectory: string) {
  const pathError = findPathError(path);
  if (pathError) return pathError;
  try {
    listUserMounts([path], configDirectory);
  } catch (error) {
    if (error instanceof ConfigError) return error.message;
    throw error;
  }
  if (!findToolchainKind(path)) return "This is not the directory of rustup or of a toolchain";
}

/**
 * Finds the toolchain for a directory: with the path that the user gave, if there is one, or else in PATH, or else where
 * rustup puts it. The service only has the PATH from when it was installed. The check runs where rust-analyzer would.
 */
export async function findToolchain(
  start: StartService,
  directory: string,
  path: string,
  signal: AbortSignal,
  home = homedir(),
): Promise<Toolchain | undefined> {
  const programs = [process.env.PATH, join(home, ".cargo/bin")].filter(Boolean).join(delimiter);
  for (const variables of listCandidates(path, programs)) {
    const hasSource = await check(start, directory, variables, signal);
    if (hasSource !== undefined) return { variables, hasSource };
  }
}

function* listCandidates(path: string, programs: string): Generator<Record<string, string>> {
  const withPrograms = (toolchain: string) => [join(toolchain, "bin"), programs].join(delimiter);
  const kind = path ? findToolchainKind(path) : undefined;
  if (kind === "toolchain") yield { PATH: withPrograms(path) };
  if (kind === "rustup") {
    yield { PATH: programs, RUSTUP_HOME: path };
    // Without the programs of rustup itself, there still is its default.
    const name = readDefault(path);
    if (name !== undefined) yield { PATH: withPrograms(join(path, "toolchains", name)), RUSTUP_HOME: path };
  }
  yield { PATH: programs };
}

function readDefault(rustup: string) {
  try {
    const settings = Bun.TOML.parse(readFileSync(join(rustup, "settings.toml"), "utf8"));
    const name = (settings as { default_toolchain?: unknown }).default_toolchain;
    return typeof name === "string" && /^[\w.-]+$/.test(name) ? name : undefined;
  } catch {}
}

/** Returns whether the toolchain has sources, or undefined if there is none. */
async function check(
  start: StartService,
  directory: string,
  variables: Record<string, string>,
  signal: AbortSignal,
) {
  signal.throwIfAborted();
  const service = await start(["/bin/sh", "-c", CHECK], { cwd: directory, variables });
  const limit = AbortSignal.any([signal, AbortSignal.timeout(CHECK_TIMEOUT)]);
  const stop = () => void service.stop();
  limit.addEventListener("abort", stop);
  try {
    service.stdin.end();
    void service.stderr.cancel().catch(() => {});
    const output = (await new Response(service.stdout).text()).trim();
    const code = await service.exited;
    signal.throwIfAborted();
    return code === 0 ? output === "complete" : undefined;
  } finally {
    limit.removeEventListener("abort", stop);
  }
}

/** Finds the directory of the package that a file is in, as a project can pin a version of Rust there. */
export async function findCrate(worktree: string, path: string, access: Pick<FileAccess, "stat">) {
  for (let place = dirname(path); ; place = dirname(place)) {
    const directory = join(worktree, place);
    const isCrate = await access.stat(join(directory, "Cargo.toml")).then(
      () => true,
      () => false,
    );
    if (isCrate) return directory;
    if (place === ".") return worktree;
  }
}
