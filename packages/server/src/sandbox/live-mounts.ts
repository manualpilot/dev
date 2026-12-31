import { closeSync, openSync, statSync } from "node:fs";
import { getSandboxEnvironment } from "../environment.ts";
import { BWRAP, getServerCommand, NSENTER, readLine, type Sandbox } from "./bubblewrap.ts";
import { MOUNT_COMMAND } from "./mount-command.ts";
import type { MountRequest, Tree } from "./mount-process.ts";
import { openNamespace } from "./namespaces.ts";
import type { Mount, MountChange } from "./paths.ts";

/** To open a file only as a place, from linux/fcntl.h. */
const O_PATH = 0o10000000;

/** The processes have more rights than the user, so they load nothing that a program could have put somewhere. */
const ENVIRONMENT = { BUN_RUNTIME_TRANSPILER_CACHE_PATH: "0" };
const WITH_RIGHTS = ["--preserve-credentials", "--keep-caps", "--"];

/** Gives a sandbox that runs other paths of this computer. Throws if that does not work, maybe halfway. */
export async function changeMounts(sandbox: Sandbox, { remove, add }: MountChange) {
  const trees = add.length > 0 ? await openTrees(add) : { files: [], close: () => {} };
  const namespace = openNamespace(sandbox.processId, "mnt");
  try {
    const request: MountRequest = {
      remove: [...remove].sort((a, b) => b.target.length - a.target.length).map(({ target }) => target),
      // The first three are the input and the outputs.
      add: add
        .map(({ source, target }, index) => ({
          target,
          isDirectory: statSync(source).isDirectory(),
          file: 3 + index,
        }))
        .sort((a, b) => a.target.length - b.target.length),
    };
    const child = Bun.spawn(
      [
        ...[NSENTER, ...namespace.options, ...WITH_RIGHTS],
        ...[...getServerCommand(true), MOUNT_COMMAND, "change", JSON.stringify(request)],
      ],
      { cwd: "/", env: ENVIRONMENT, stdio: ["ignore", "ignore", "pipe", ...trees.files] },
    );
    const error = await new Response(child.stderr as ReadableStream).text();
    if (await child.exited) throw new Error(`the paths of a sandbox did not change: ${error.trim()}`);
  } finally {
    namespace.close();
    trees.close();
  }
}

/**
 * Copies the mounts of some paths, and opens the copies. The user has no rights to do that, other than in a namespace of
 * their own. That is one with all files of this computer in it, in which nothing else runs.
 */
async function openTrees(mounts: readonly Mount[]) {
  const stage = Bun.spawn(
    [
      ...[BWRAP, "--unshare-user", "--die-with-parent", "--dev-bind", "/", "/", "--"],
      ...["/bin/sh", "-c", "echo $$; exec sleep infinity"],
    ],
    { cwd: "/", env: getSandboxEnvironment(), stdio: ["ignore", "pipe", "ignore"] },
  );
  const files: number[] = [];
  const close = () => {
    for (const file of files.splice(0)) closeSync(file);
  };
  try {
    const processId = Number(await readLine(stage.stdout));
    if (!processId) throw new Error("the namespace to copy mounts in did not start");
    const namespace = openNamespace(processId, "mnt");
    const trees: Tree[] = mounts.map(({ source, access }) => ({ source, isReadOnly: access === "read" }));
    const child = Bun.spawn(
      [
        ...[NSENTER, ...namespace.options, ...WITH_RIGHTS],
        ...[...getServerCommand(false), MOUNT_COMMAND, "clone", JSON.stringify(trees)],
      ],
      { cwd: "/", env: ENVIRONMENT, stdio: ["pipe", "pipe", "pipe"] },
    );
    try {
      const line = await readLine(child.stdout);
      if (line === undefined) {
        const error = await new Response(child.stderr).text();
        throw new Error(`the mounts could not be copied: ${error.trim()}`);
      }
      // They are gone once the process ends, unless something else has them open too.
      for (const file of JSON.parse(line)) files.push(openSync(`/proc/${child.pid}/fd/${file}`, O_PATH));
      const kept = [...files];
      return {
        files: kept,
        close: () => {
          close();
          child.kill("SIGKILL");
        },
      };
    } catch (error) {
      child.kill("SIGKILL");
      throw error;
    } finally {
      namespace.close();
    }
  } catch (error) {
    close();
    throw error;
  } finally {
    stage.kill("SIGKILL");
  }
}
