import type { Database } from "bun:sqlite";
import { existsSync, type FSWatcher, realpathSync, watch } from "node:fs";
import { rm } from "node:fs/promises";
import { dirname, join } from "node:path";
import { GitError, simpleGit } from "simple-git";
import { findWorktreePathError, isDirectory } from "./directories.ts";
import { filesIn } from "./file-access.ts";
import {
  type Branch,
  type BranchRejection,
  describeCloneError,
  describeGitError,
  listBranches,
  listRefs,
  openRepository,
  toBranchName,
} from "./git.ts";
import { createQueue } from "./queue.ts";
import { getGitSandbox } from "./sandbox/bubblewrap.ts";
import { isInside, listLinkedPaths, listProgramPaths, listUserMounts } from "./sandbox/paths.ts";

/** In milliseconds. A rebase makes many commits, and this is how long the first one waits for the others. */
const FETCH_DELAY = 300;

/** Without the filters that the user has in their own configuration, as a commit can come from a sandbox. */
const NO_FILTERS = { GIT_CONFIG_GLOBAL: "/dev/null", GIT_CONFIG_NOSYSTEM: "1" };

const SYSTEM_GIT = "/usr/bin/git";

type CloneRow = { directory: string; branch: string };

/** What the server does with the clone of a session. */
interface Follower {
  watcher: FSWatcher | undefined;
  timer?: Timer;
  /** Waits for the fetch before it. */
  fetch: () => Promise<void>;
}

/**
 * Keeps the clones that sandboxed sessions have instead of worktrees. Each has all of its repository, so that a sandbox
 * needs nothing of the one in the workspace. The commits of a session get there without the sandbox, as the server
 * fetches them.
 *
 * Git is not safe to run in a clone outside of a sandbox, other than to make it.
 */
export function openClones(db: Database, fetchDelay = FETCH_DELAY) {
  const listAll = db.query<{ directory: string }, []>("SELECT directory FROM clones");
  const list = db.query<CloneRow, [{ workspaceId: number }]>(
    "SELECT directory, branch FROM clones WHERE workspace_id = $workspaceId",
  );
  const add = db.query<null, [CloneRow & { workspaceId: number }]>(
    `INSERT OR REPLACE INTO clones (directory, workspace_id, branch) VALUES ($directory, $workspaceId, $branch)`,
  );
  const listOpen = db.query<{ clone: string; workspace: string }, []>(
    `SELECT DISTINCT worktree AS clone, workspaces.directory AS workspace FROM sessions
     JOIN workspaces ON workspaces.id = sessions.workspace_id
     JOIN clones ON clones.directory = worktree AND clones.workspace_id = workspaces.id`,
  );

  const followers = new Map<string, Follower>();
  let isStopped = false;

  /** Finds the clone for a branch that is still there. The last one that was made counts. */
  const find = async (workspaceId: number, branch: string) => {
    for (const clone of list.all({ workspaceId }).reverse())
      if (clone.branch === branch && (await isDirectory(clone.directory))) return clone.directory;
  };

  /** Finds the clone that a path is in, whichever workspace that is for. */
  const findAround = (path: string) => {
    const real = resolveExisting(path);
    return listAll.all().find(({ directory }) => isInside(real, directory))?.directory;
  };

  const follow = (clone: string, workspace: string): Follower => {
    const inTurn = createQueue();
    const fetch = () =>
      inTurn(async () => {
        if (!isStopped) await fetchCommits(workspace, clone).catch((error) => console.error(error));
      });
    const follower: Follower = { watcher: undefined, fetch };
    try {
      follower.watcher = watch(join(clone, ".git"), { persistent: false }, (_, name) => {
        // As in files.ts, Git takes this lock for every commit.
        if (name !== "HEAD.lock" && name !== "HEAD") return;
        clearTimeout(follower.timer);
        follower.timer = setTimeout(fetch, fetchDelay);
      });
      // Without a listener, an error would stop the server.
      follower.watcher.on("error", () => follower.watcher?.close());
    } catch {
      // It is gone. The session cannot do anything without it either.
    }
    // For what it missed.
    fetch();
    return follower;
  };
  const drop = (clone: string) => {
    const follower = followers.get(clone);
    followers.delete(clone);
    clearTimeout(follower?.timer);
    follower?.watcher?.close();
    return follower;
  };

  return {
    findAround,
    /**
     * Finds the clone that was made for a branch, or else makes one at the path. If there is no such branch, that is made
     * too, in the workspace, and starts from the main one. Returns the directory of the clone.
     */
    open: async (
      workspace: { id: number; directory: string },
      { branch, path, taken }: { branch: string; path: string; taken: readonly string[] },
    ): Promise<string | BranchRejection> => {
      const repository = await openRepository(workspace.directory);
      if ("error" in repository) return repository;
      const known = await find(workspace.id, branch);
      if (known !== undefined) {
        if (!taken.includes(known)) return known;
        return { field: "branch", error: "This branch is already open in a session" };
      }
      const pathError =
        (await findWorktreePathError(path)) ??
        (findAround(path) === undefined ? undefined : describeCloneError(path));
      if (pathError) return { field: "worktree", error: pathError };
      const git = simpleGit(workspace.directory);
      const refs = await listRefs(workspace.directory, "refs/heads");
      const isNew = !refs.some(({ name }) => toBranchName(name) === branch);
      if (isNew) {
        try {
          await git.raw("branch", "--no-track", "--", branch, repository.mainBranch);
        } catch (error) {
          return { field: "branch", error: describeGitError(error) };
        }
      }
      try {
        const directory = await makeClone(workspace.directory, branch, path);
        add.run({ directory, workspaceId: workspace.id, branch });
        return directory;
      } catch (error) {
        // A branch that was only made for this goes too.
        if (isNew) await git.raw("branch", "-D", "--", branch);
        return { field: "worktree", error: describeGitError(error) };
      }
    },
    /** Lists the branches of a workspace, with the clones that they have instead of the worktrees. */
    listBranches: async (workspace: { id: number; directory: string }): Promise<Branch[]> => {
      const branches = await listBranches(workspace.directory);
      return Promise.all(
        branches.map(async ({ name }) => ({ name, worktree: (await find(workspace.id, name)) ?? null })),
      );
    },
    /** Fetches the commits of all sessions that there are now, and from now on each time that there are new ones. */
    update: async () => {
      if (isStopped) return;
      const open = new Map(listOpen.all().map(({ clone, workspace }) => [clone, workspace]));
      const closed = [...followers.keys()].filter((clone) => !open.has(clone)).map(drop);
      for (const [clone, workspace] of open)
        if (!followers.has(clone)) followers.set(clone, follow(clone, workspace));
      // There can be a last commit that nobody has seen yet.
      await Promise.all(closed.map((follower) => follower?.fetch()));
    },
    stop: () => {
      isStopped = true;
      for (const clone of followers.keys()) drop(clone);
    },
  };
}

/** Makes a clone that needs nothing from outside of it. Returns its path, without links. */
async function makeClone(workspace: string, branch: string, path: string) {
  // With links to the same files, a sandbox could change the objects of the workspace. The files come later.
  const options = ["--no-hardlinks", "--dissociate", "--no-checkout", "--template=", `--branch=${branch}`];
  await makeWithGit(workspace, ["clone", ...options, "--", workspace, path]);
  try {
    const clone = (...args: string[]) => makeWithGit(path, args);
    const read = async (name: string) => (await simpleGit(workspace).getConfig(name)).value;
    // Those of the user are not there in the sandbox.
    for (const name of ["user.name", "user.email"]) {
      const value = await read(name);
      if (value) await clone("config", name, value);
    }
    const url = await read("remote.origin.url");
    if (url) {
      // What there is now are the branches of the workspace.
      await clone("remote", "set-url", "origin", removeCredentials(url));
      await clone("remote", "set-head", "origin", "--delete");
      const branches = "+refs/remotes/origin/*:refs/remotes/origin/*";
      await clone("fetch", "--no-tags", "--prune", "--no-write-fetch-head", workspace, branches);
    } else await clone("remote", "remove", "origin");
    await makeWithGit(path, ["reset", "--hard", "--quiet"], NO_FILTERS);
    return realpathSync(path);
  } catch (error) {
    // It was not there before.
    await rm(path, { recursive: true, force: true });
    throw error;
  }
}

/** Runs Git for a clone that no sandbox has yet. Throws a GitError with what it says if something goes wrong. */
async function makeWithGit(directory: string, args: string[], env: Record<string, string> = {}) {
  const { stderr, exited } = Bun.spawn(["git", ...args], {
    cwd: directory,
    env: { ...process.env, ...env },
    stdio: ["ignore", "ignore", "pipe"],
  });
  const message = await new Response(stderr).text();
  if (await exited) throw new GitError(undefined, message);
}

/**
 * Fetches the commits of the branch that is checked out in a clone. They go to the same branch of the workspace, or to
 * "sandbox/<branch>" if that is checked out there, or if they are not on top of what it has.
 */
export async function fetchCommits(workspace: string, clone: string) {
  const head = await filesIn(clone)
    .read(join(clone, ".git/HEAD"))
    .catch(() => undefined);
  const [, ref] = /^ref: (refs\/heads\/.+)\n$/.exec(head?.toString() ?? "") ?? [];
  // Whatever is in there comes from the sandbox, and more than a name would be more than one branch.
  if (ref === undefined || (await runGit(workspace, "check-ref-format", ref)) !== 0) return;
  const other = ref.replace(/^refs\/heads\//, "refs/remotes/sandbox/");
  const fetch = (refs: string) =>
    runGit(
      workspace,
      ...["fetch", "--quiet", "--no-tags", "--no-prune", "--no-recurse-submodules"],
      ...[
        "--no-write-fetch-head",
        "--no-auto-maintenance",
        `--upload-pack=${getUploadPack(clone)}`,
        "--",
        clone,
        refs,
      ],
    );
  if ((await fetch(`${ref}:${ref}`)) !== 0) await fetch(`+${ref}:${other}`);
  // Then there is nothing to merge.
  if ((await runGit(workspace, "merge-base", "--is-ancestor", other, ref)) === 0)
    await runGit(workspace, "update-ref", "-d", other);
}

/** The side of a fetch that reads the clone, which can lead to another repository. Git gives this to a shell. */
function getUploadPack(clone: string) {
  const hasSystemGit = existsSync(SYSTEM_GIT);
  const git = hasSystemGit ? SYSTEM_GIT : (Bun.which("git") ?? "git");
  const paths = hasSystemGit ? [] : listProgramPaths(dirname(git));
  const mounts = listUserMounts([...paths, ...listLinkedPaths(paths, dirname(git))], "");
  return [...getGitSandbox(clone, mounts), git, "upload-pack"]
    .map((argument) => `'${argument.replaceAll("'", "'\\''")}'`)
    .join(" ");
}

/** Runs Git in the workspace, and returns its exit code. */
async function runGit(directory: string, ...args: string[]) {
  try {
    return await Bun.spawn(["git", ...args], { cwd: directory, stdio: ["ignore", "ignore", "ignore"] })
      .exited;
  } catch (error) {
    // The directory is gone.
    if ((error as NodeJS.ErrnoException).code !== "ENOENT") throw error;
    return 1;
  }
}

/** A URL can have a token in it, which is not for the sandbox. */
function removeCredentials(url: string) {
  return url.replace(/^(https?:\/\/)[^/@]*@/i, "$1");
}

/** The path without links, of which the last part does not have to be there yet. */
function resolveExisting(path: string): string {
  try {
    return realpathSync(path);
  } catch {
    const parent = dirname(path);
    return parent === path ? path : join(resolveExisting(parent), path.slice(parent.length));
  }
}
