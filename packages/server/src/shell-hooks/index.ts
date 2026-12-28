import { mkdirSync, readFileSync, writeFileSync } from "node:fs";
import { basename, dirname, join } from "node:path";
import bash from "./hooks.bash" with { type: "text" };
import fish from "./hooks.fish" with { type: "text" };
import zsh from "./hooks.zsh" with { type: "text" };

interface ShellOptions {
  args: string[];
  env: Record<string, string>;
}

/**
 * Finds out how to start a shell so that it prints a mark before and after each command. It still loads the profile of
 * the user, and not every shell can do this. The files that it needs for that go in a directory.
 */
export function prepareHooks(
  shell: string,
  directory: string,
  { ENV, ZDOTDIR }: NodeJS.ProcessEnv,
): ShellOptions {
  switch (basename(shell)) {
    case "zsh": {
      const file = join(directory, "zsh/.zshenv");
      save(file, zsh);
      const env = { ZDOTDIR: dirname(file) };
      return { args: [], env: ZDOTDIR === undefined ? env : { ...env, MP_DEV_ZDOTDIR: ZDOTDIR } };
    }
    case "bash": {
      // The one that comes with macOS never loads the file.
      if (process.platform === "darwin" && shell === "/bin/bash") break;
      const file = join(directory, "hooks.bash");
      save(file, bash);
      const env = { ENV: file };
      return { args: ["--posix"], env: ENV === undefined ? env : { ...env, MP_DEV_ENV: ENV } };
    }
    case "fish":
      return { args: ["--init-command", fish], env: {} };
  }
  return { args: [], env: {} };
}

/** Leaves the file alone if it is right, as another shell can be reading it. */
function save(file: string, text: string) {
  try {
    if (readFileSync(file, "utf8") === text) return;
  } catch {}
  mkdirSync(dirname(file), { recursive: true, mode: 0o700 });
  writeFileSync(file, text, { mode: 0o600 });
}
