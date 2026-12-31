import type { Database } from "bun:sqlite";
import { execFileSync } from "node:child_process";
import { mkdirSync, mkdtempSync, realpathSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";

/** For tests, which delete it when they are done. */
export function createTemporaryDirectory() {
  return realpathSync(mkdtempSync(join(tmpdir(), "mp-dev-")));
}

/** Gives the workspaces that are added from now on no sandbox. Their sessions have worktrees then. */
export function turnSandboxesOff(db: Database) {
  db.run(`CREATE TRIGGER no_sandbox AFTER INSERT ON workspaces BEGIN
    UPDATE workspaces SET sandbox = 0 WHERE id = NEW.id;
  END`);
}

/** Runs Git in a directory, without the settings of the user that runs the tests. */
export function git(directory: string, ...args: string[]) {
  const identity = { NAME: "Test", EMAIL: "test@example.com" };
  const env = {
    ...process.env,
    GIT_CONFIG_GLOBAL: "/dev/null",
    GIT_CONFIG_NOSYSTEM: "1",
    ...Object.fromEntries(
      Object.entries(identity).flatMap(([key, value]) => [
        [`GIT_AUTHOR_${key}`, value],
        [`GIT_COMMITTER_${key}`, value],
      ]),
    ),
  };
  return execFileSync("git", args, { cwd: directory, env, encoding: "utf8", stdio: "pipe" }).trim();
}

/** Makes a directory with a repository that has one commit, and returns its path. */
export function initRepository(directory: string, mainBranch = "main") {
  mkdirSync(directory, { recursive: true });
  git(directory, "init", `--initial-branch=${mainBranch}`);
  git(directory, "commit", "--allow-empty", "--message=First");
  return directory;
}

/** Whether this computer can have sandboxes. Their tests are left out where it cannot. */
export function hasSandboxes() {
  const scope = ["/usr/bin/systemd-run", "--user", "--scope", "--quiet", "--collect", "--"];
  try {
    execFileSync(
      "/usr/bin/env",
      [...scope, "/usr/bin/bwrap", "--unshare-all", "--ro-bind", "/", "/", "true"],
      {
        stdio: "pipe",
      },
    );
    return true;
  } catch {
    return false;
  }
}
