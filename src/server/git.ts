import { realpath } from "node:fs/promises";
import { GitError, simpleGit } from "simple-git";
import { findWorktreePathError, isDirectory } from "./directories.ts";

export interface Branch {
  name: string;
  /** The directory that has it checked out, or null if there is none. */
  worktree: string | null;
}

/** Why there is no worktree for a branch. Without a field it is about the repository. */
export interface BranchRejection {
  field?: "branch" | "worktree";
  error: string;
}

/** The ref that stands for the main branch of the remote, if there is one. */
const REMOTE_HEAD = "refs/remotes/origin/HEAD";

const NO_REPOSITORY = "This directory is not the root of a Git repository";
const NO_COMMITS = "The Git repository has no commits on its main branch";

export interface Repository {
  /** Where Git keeps it. All of its worktrees have the same one. */
  gitDirectory: string;
  mainBranch: string;
}

/** Finds the Git repository in a directory, or why that cannot be used. */
export async function openRepository(directory: string): Promise<Repository | { error: string }> {
  if (!(await isDirectory(directory))) return { error: "The server cannot find this directory" };
  try {
    const gitDirectory = await findGitDirectory(directory);
    if (gitDirectory === undefined) return { error: NO_REPOSITORY };
    const mainBranch = await findMainBranch(directory);
    return mainBranch === undefined ? { error: NO_COMMITS } : { gitDirectory, mainBranch };
  } catch (error) {
    const message = describeGitError(error);
    return { error: /not a git repository/i.test(message) ? NO_REPOSITORY : message };
  }
}

/** Finds where Git keeps the repository that a directory is the root of, or a worktree of. */
async function findGitDirectory(directory: string) {
  const output = await simpleGit(directory).revparse([
    "--path-format=absolute",
    "--show-toplevel",
    "--git-common-dir",
  ]);
  const [root, gitDirectory] = output.split("\n");
  // Git also finds the repository that a directory is somewhere in, which may have nothing to do with it.
  return root === (await realpath(directory)) ? gitDirectory : undefined;
}

/** Finds the first of some directories that has the same repository, if any. Those without one do not count. */
export async function findSameRepository({ gitDirectory }: Repository, directories: readonly string[]) {
  const others = await Promise.all(
    directories.map((other) => findGitDirectory(other).catch(() => undefined)),
  );
  return directories[others.indexOf(gitDirectory)];
}

/**
 * Finds the main branch of a repository: the one of the remote, or else one with the usual name, or else the one that
 * is checked out. There is none if it has no commits yet.
 */
async function findMainBranch(directory: string) {
  const refs = await listRefs(directory, "refs/heads", REMOTE_HEAD);
  const remote = refs
    .find(({ name }) => name === REMOTE_HEAD)
    ?.target.replace(/^refs\/remotes\/origin\//, "");
  const branches = refs.filter(({ name }) => name !== REMOTE_HEAD).map(({ name }) => toBranchName(name));
  const current = refs.find(({ isCurrent }) => isCurrent);
  const candidates = [remote, "main", "master", current && toBranchName(current.name)];
  return candidates.find((candidate) => candidate !== undefined && branches.includes(candidate));
}

/** Lists the local branches of a repository. The one with the newest commit comes first. */
export async function listBranches(directory: string): Promise<Branch[]> {
  const refs = await listRefs(directory, "refs/heads");
  return Promise.all(
    refs.map(async ({ name, worktree }) => ({
      name: toBranchName(name),
      // Git does not notice when a worktree is deleted by hand.
      worktree: (await isDirectory(worktree)) ? worktree : null,
    })),
  );
}

/**
 * Finds the worktree of a branch, or else makes one at the path. If there is no such branch, it is made too, and starts
 * from the main one. It cannot be one of the worktrees that are taken. Returns the directory of the worktree.
 */
export async function openWorktree(
  directory: string,
  { branch, path, taken }: { branch: string; path: string; taken: readonly string[] },
): Promise<string | BranchRejection> {
  const repository = await openRepository(directory);
  if ("error" in repository) return repository;
  const git = simpleGit(directory);
  const findBranch = async () =>
    (await listRefs(directory, "refs/heads")).find(({ name }) => toBranchName(name) === branch);

  const existing = await findBranch();
  // Also if its directory is gone.
  if (existing && taken.includes(existing.worktree)) {
    return { field: "branch", error: "This branch is already open in a session" };
  }
  if (existing && (await isDirectory(existing.worktree))) return existing.worktree;
  // Git may have forgotten the worktree that was there.
  if (taken.includes(path)) {
    return { field: "worktree", error: "This directory is already open in a session" };
  }
  const pathError = await findWorktreePathError(path);
  if (pathError) return { field: "worktree", error: pathError };
  if (!existing) {
    try {
      await git.raw("branch", "--no-track", "--", branch, repository.mainBranch);
    } catch (error) {
      return { field: "branch", error: describeGitError(error) };
    }
  }

  let failure: unknown = new GitError(undefined, "Git did not make the worktree");
  try {
    // The branch can have one whose directory is gone, which Git would still count.
    if (existing?.worktree) await git.raw("worktree", "remove", "--", existing.worktree);
    await git.raw("worktree", "add", "--", path, branch);
  } catch (error) {
    failure = error;
  }
  // After a hook fails, Git does too, but the worktree is there.
  const worktree = (await findBranch())?.worktree;
  if (worktree && (await isDirectory(worktree))) return worktree;
  // A branch that was only made for this goes too.
  if (!existing) await git.raw("branch", "-D", "--", branch);
  return { field: "worktree", error: describeGitError(failure) };
}

/**
 * Finds the directory that has the index of a worktree, which lists the files that Git keeps. There is none if this is
 * not in a repository.
 */
export async function findIndexDirectory(directory: string) {
  try {
    return await simpleGit(directory).revparse(["--absolute-git-dir"]);
  } catch {}
}

/**
 * Finds which of the files and directories in a directory Git ignores, by their names. That is none of them if this is
 * not in a repository.
 */
export async function findIgnored(directory: string, names: readonly string[]) {
  // Git does not ignore what is in its index, but looking there takes long for many names. Few of them have a rule.
  const matches = await checkIgnore(directory, names, "--no-index");
  return new Set(await checkIgnore(directory, matches));
}

/** This does not use simple-git, which cannot send the names as input. There can be too many for arguments. */
async function checkIgnore(directory: string, names: readonly string[], ...options: string[]) {
  if (names.length === 0) return [];
  try {
    const { stdout } = Bun.spawn(["git", "check-ignore", "--stdin", "-z", ...options], {
      cwd: directory,
      // Without the ./ a colon at the start of a name would mean something to Git.
      stdin: Buffer.from(names.map((name) => `./${name}\0`).join("")),
      stderr: "ignore",
    });
    const paths = (await new Response(stdout).text()).split("\0").slice(0, -1);
    return paths.map((path) => path.slice("./".length));
  } catch {
    // The directory is gone.
    return [];
  }
}

interface Ref {
  /** In full, e.g. "refs/heads/main". */
  name: string;
  isCurrent: boolean;
  /** The ref that this one stands for, or "". */
  target: string;
  /** The directory that Git knows has it checked out, or "". */
  worktree: string;
}

/**
 * Lists the refs that are, or are in, one of the given ones. All that there is to know comes from one command, as
 * simple-git takes 50 ms longer for each that prints nothing.
 */
async function listRefs(directory: string, ...names: string[]): Promise<Ref[]> {
  const output = await simpleGit(directory).raw(
    "for-each-ref",
    "--sort=-committerdate",
    "--format=%(refname)%00%(HEAD)%00%(symref)%00%(worktreepath)",
    ...names,
  );
  const lines = output.split("\n").filter((line) => line !== "");
  return lines.map((line) => {
    const [name = "", head, target = "", worktree = ""] = line.split("\0");
    return { name, isCurrent: head === "*", target, worktree };
  });
}

function toBranchName(ref: string) {
  return ref.replace(/^refs\/heads\//, "");
}

/** Takes the message for the user out of what Git printed. Throws the error again if it is not from Git. */
function describeGitError(error: unknown) {
  if (!(error instanceof GitError)) throw error;
  const message = /^(?:fatal|error): (.+)$/m.exec(error.message)?.[1] ?? error.message.trim();
  return message.charAt(0).toUpperCase() + message.slice(1);
}
