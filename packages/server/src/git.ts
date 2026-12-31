import { realpath } from "node:fs/promises";
import { GitError, simpleGit } from "simple-git";
import { findWorktreePathError, isDirectory } from "./directories.ts";
import type { Run } from "./run.ts";

export interface Branch {
  name: string;
  /** The directory that has it checked out, or null if there is none. */
  worktree: string | null;
}

/**
 * What happened to a file since the last commit. It is new if that does not have it, also if it is in the index. A
 * directory has that of the files in it, which is mixed if there are both.
 */
export type FileChange = "new" | "modified" | "mixed";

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
 * from the main one. It cannot be one of the worktrees that are taken, or in a clone that a sandbox can write to, which
 * the function finds. Returns the directory of the worktree.
 */
export async function openWorktree(
  directory: string,
  { branch, path, taken }: { branch: string; path: string; taken: readonly string[] },
  findClone: (path: string) => string | undefined,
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
  if (findClone(path) !== undefined) return { field: "worktree", error: describeCloneError(path) };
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

/** Why nothing else can be in a clone. */
export function describeCloneError(path: string) {
  return `'${path}' is in the files of a session with a sandbox`;
}

/**
 * Finds the directory that has the index of a worktree, which lists the files that Git keeps. There is none if this is
 * not in a repository.
 */
export async function findIndexDirectory(run: Run, directory: string) {
  return (await readGit(run, directory, "rev-parse", "--absolute-git-dir")).trimEnd() || undefined;
}

/**
 * Finds which of the files and directories in a directory Git ignores, by their names. That is none of them if this is
 * not in a repository.
 */
export async function findIgnored(run: Run, directory: string, names: readonly string[]) {
  // Git does not ignore what is in its index, but looking there takes long for many names. Few of them have a rule.
  const matches = await checkIgnore(run, directory, names, "--no-index");
  return new Set(await checkIgnore(run, directory, matches));
}

/** The names go in the input, as there can be too many for arguments. */
async function checkIgnore(run: Run, directory: string, names: readonly string[], ...options: string[]) {
  if (names.length === 0) return [];
  try {
    const { stdout } = await run(["git", "check-ignore", "--stdin", "-z", ...options], {
      cwd: directory,
      // Without the ./ a colon at the start of a name would mean something to Git.
      stdin: Buffer.from(names.map((name) => `./${name}\0`).join("")),
    });
    const paths = (await new Response(stdout).text()).split("\0").slice(0, -1);
    return paths.map((path) => path.slice("./".length));
  } catch {
    // The directory is gone, or there is no sandbox to run Git in.
    return [];
  }
}

/**
 * Finds which of the files in a directory are not as in the last commit, also those in the directories below it, and
 * those directories. The keys are their paths from the directory, and end with a / for a directory. That is none of
 * them if this is not in a repository. What is in another repository in it is left out, and so are deleted files.
 */
export async function findChanges(run: Run, directory: string) {
  const changes = new Map<string, FileChange>();
  const [prefix, status] = await Promise.all([
    readGit(run, directory, "rev-parse", "--show-prefix"),
    readGit(
      run,
      directory,
      // It would write to the index otherwise, which is watched.
      "--no-optional-locks",
      "status",
      "--porcelain",
      "-z",
      "--no-renames",
      "--untracked-files=all",
      "--ignore-submodules=all",
      "--",
      ".",
    ),
  ]);
  // The paths are from the root of the repository, and the prefix is what leads to the directory, with a line break.
  const start = Math.max(prefix.length - 1, 0);
  for (const line of status.split("\0").slice(0, -1)) {
    // The first two characters are for the index and for the worktree.
    const code = line.slice(0, 2);
    const path = line.slice(3 + start);
    // The second one is for another repository.
    if (/^(?:[ MTA]D|D |DD)$/.test(code) || path.endsWith("/")) continue;
    // With an A, others are for a conflict.
    const change = /^(?:\?\?|A[ MT]| A)$/.test(code) ? "new" : "modified";
    changes.set(path, change);
    for (let end = path.indexOf("/"); end !== -1; end = path.indexOf("/", end + 1)) {
      const parent = path.slice(0, end + 1);
      changes.set(parent, (changes.get(parent) ?? change) === change ? change : "mixed");
    }
  }
  return changes;
}

/** A file in the last commit. */
export interface CommittedFile {
  /** That of what is in it, which another text does not have. */
  id: string;
  /** In bytes. */
  size: number;
}

/** Finds a file of a directory in the last commit, by its name. A link does not count, as it has no text of its own. */
export async function findCommitted(
  run: Run,
  directory: string,
  name: string,
): Promise<CommittedFile | undefined> {
  const line = await readGit(run, directory, "ls-tree", "-z", "--long", "HEAD", "--", `./${name}`);
  const [, id, size] = /^100\d+ blob (\w+) +(\d+)\t/.exec(line) ?? [];
  return id === undefined ? undefined : { id, size: Number(size) };
}

/** Reads a file of a directory as it is in the last commit, or as Git would write it to the disk. */
export async function readCommitted(run: Run, directory: string, name: string) {
  try {
    const command = ["git", "cat-file", "--filters", `HEAD:./${name}`];
    const { stdout, exited } = await run(command, { cwd: directory });
    const bytes = await new Response(stdout).bytes();
    return (await exited) === 0 ? bytes : undefined;
  } catch {
    // As above.
  }
}

/**
 * Returns what Git prints about the files of a session, or "" if the directory is gone. Git also runs what the
 * repository tells it to, so this never uses simple-git, which knows nothing of sandboxes.
 */
async function readGit(run: Run, directory: string, ...args: string[]) {
  try {
    const { stdout } = await run(["git", ...args], { cwd: directory });
    return await new Response(stdout).text();
  } catch {
    return "";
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
export async function listRefs(directory: string, ...names: string[]): Promise<Ref[]> {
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

export function toBranchName(ref: string) {
  return ref.replace(/^refs\/heads\//, "");
}

/** Takes the message for the user out of what Git printed. Throws the error again if it is not from Git. */
export function describeGitError(error: unknown) {
  if (!(error instanceof GitError)) throw error;
  const message = /^(?:fatal|error): (.+)$/m.exec(error.message)?.[1] ?? error.message.trim();
  return message.charAt(0).toUpperCase() + message.slice(1);
}
