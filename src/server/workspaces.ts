import type { Database } from "bun:sqlite";
import { isAbsolute, resolve } from "node:path";
import type { Hocuspocus } from "@hocuspocus/server";
import { Elysia, t } from "elysia";
import { expandHome, isDirectory } from "./directories.ts";
import { querySessions, type Sessions } from "./sessions.ts";

export interface Workspace {
  /** Also the path of the workspace's page. */
  name: string;
  /** An absolute path on the server. */
  directory: string;
}

/** A workspace as its page gets it. */
export interface OpenWorkspace extends Workspace {
  sessions: Sessions;
}

/** Why a workspace cannot be added. */
export interface Rejection {
  field: keyof Workspace;
  error: string;
}

/** The API for the workspaces, under /workspaces. */
export function createWorkspacesApi(db: Database, documents: Hocuspocus) {
  const list = db.query<Workspace, []>(
    "SELECT name, directory FROM workspaces ORDER BY last_opened_at DESC, id DESC",
  );
  const add = db.query<Workspace, [{ name: string; directory: string; now: number }]>(
    `INSERT INTO workspaces (name, directory, last_opened_at) VALUES ($name, $directory, $now)
     ON CONFLICT (name) DO NOTHING RETURNING name, directory`,
  );
  const open = db.query<Workspace, [{ name: string; now: number }]>(
    "UPDATE workspaces SET last_opened_at = $now WHERE name = $name RETURNING name, directory",
  );
  const remove = db.query<Workspace, [{ name: string }]>(
    "DELETE FROM workspaces WHERE name = $name RETURNING name, directory",
  );
  const { open: openSessions } = querySessions(db, documents);

  return (
    new Elysia({ prefix: "/workspaces" })
      // The last opened one comes first.
      .get("/", () => list.all())
      .post(
        "/",
        async ({ body, status }) => {
          const { name } = body;
          const directory = expandHome(body.directory);
          const nameError = findNameError(name);
          if (nameError) return status(400, reject("name", nameError));
          const directoryError = await findDirectoryError(directory);
          if (directoryError) return status(400, reject("directory", directoryError));

          const added = add.get({ name, directory: resolve(directory), now: Date.now() });
          return added ?? status(409, reject("name", "Another workspace has this name"));
        },
        { body: t.Object({ name: t.String(), directory: t.String() }) },
      )
      // For when the workspace's page loads.
      .post("/:name/open", ({ params: { name }, status }) => {
        const workspace = open.get({ name, now: Date.now() });
        const sessions = openSessions(name);
        if (!workspace || !sessions) return status(404, { error: "Not found" });
        return { ...workspace, sessions } satisfies OpenWorkspace;
      })
      // Its sessions go with it, but the directory itself is left alone.
      .delete(
        "/:name",
        ({ params: { name }, status }) => remove.get({ name }) ?? status(404, { error: "Not found" }),
      )
  );
}

function reject(field: Rejection["field"], error: string): Rejection {
  return { field, error };
}

function findNameError(name: string) {
  if (!name) return "Enter a name";
  if (name.length > 64) return "Use at most 64 characters";
  // These are the characters that a URL never encodes. Browsers drop the paths "." and "..".
  if (!/^[a-z0-9][a-z0-9._~-]*$/i.test(name)) {
    return "Use only letters, digits and - . _ ~, and start with a letter or digit";
  }
  if (name === "api") return "This name is reserved";
}

async function findDirectoryError(directory: string) {
  if (!directory) return "Enter a directory";
  if (!isAbsolute(directory)) return "Enter the full path, starting with / or ~";
  if (!(await isDirectory(directory))) return "The server cannot find this directory";
}
