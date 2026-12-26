import type { Database } from "bun:sqlite";
import { homedir } from "node:os";
import { isAbsolute, join, resolve } from "node:path";
import { Elysia, t } from "elysia";
import { expandHome, findPathError } from "./directories.ts";

/** All preferences, with their values. */
export interface Preferences {
  /** The directory that new worktrees go in, as an absolute path. */
  "git.defaultWorktreePath": string;
}

/** Keeps the preferences in the database. One that is not there yet gets its default value now. */
export function openPreferences(db: Database) {
  const add = db.query<null, [{ key: string; value: string }]>(
    "INSERT INTO preferences (key, value) VALUES ($key, $value) ON CONFLICT (key) DO NOTHING",
  );
  const list = db.query<{ key: string; value: string }, []>("SELECT key, value FROM preferences");
  const update = db.query<null, [{ key: string; value: string }]>(
    "UPDATE preferences SET value = $value WHERE key = $key",
  );

  const defaults: Preferences = { "git.defaultWorktreePath": join(getConfigDirectory(), "worktrees") };
  for (const [key, value] of Object.entries(defaults)) add.run({ key, value });

  return {
    get: (): Preferences => ({
      ...defaults,
      ...Object.fromEntries(list.all().map(({ key, value }) => [key, value])),
    }),
    set: (key: keyof Preferences, value: string) => void update.run({ key, value }),
  };
}

/** The API for the preferences, under /preferences. */
export function createPreferencesApi(preferences: ReturnType<typeof openPreferences>) {
  return (
    new Elysia({ prefix: "/preferences" })
      .get("/", () => preferences.get())
      // The directory does not have to exist, as Git makes it along with the first worktree.
      .put(
        "/git.defaultWorktreePath",
        ({ body, status }) => {
          const path = expandHome(body.value);
          const error = findPathError(path);
          if (error) return status(400, { error });
          preferences.set("git.defaultWorktreePath", resolve(path));
          return preferences.get();
        },
        { body: t.Object({ value: t.String() }) },
      )
  );
}

/** Follows the XDG Base Directory Specification, which says to ignore a relative path. */
function getConfigDirectory() {
  const { XDG_CONFIG_HOME } = process.env;
  const parent =
    XDG_CONFIG_HOME && isAbsolute(XDG_CONFIG_HOME) ? XDG_CONFIG_HOME : join(homedir(), ".config");
  return join(parent, "mp-develop");
}
