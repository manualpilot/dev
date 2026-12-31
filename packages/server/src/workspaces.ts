import type { Database } from "bun:sqlite";
import { resolve } from "node:path";
import { Elysia, t } from "elysia";
import type { openClones } from "./clones.ts";
import { expandHome, findPathError } from "./directories.ts";
import type { openForwards } from "./forwards.ts";
import { describeCloneError, findSameRepository, listBranches, openRepository } from "./git.ts";
import type { openSandboxes } from "./sandbox/sandboxes.ts";
import type { querySessions, Sessions } from "./sessions.ts";
import type { openTerminals } from "./terminals.ts";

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
export function createWorkspacesApi(
  db: Database,
  sessions: ReturnType<typeof querySessions>,
  terminals: ReturnType<typeof openTerminals>,
  forwards: ReturnType<typeof openForwards>,
  sandboxes: ReturnType<typeof openSandboxes>,
  clones: ReturnType<typeof openClones>,
  followSessions: () => Promise<void>,
) {
  const list = db.query<Workspace, []>(
    "SELECT name, directory FROM workspaces ORDER BY last_opened_at DESC, id DESC",
  );
  const add = db.query<Workspace, [{ name: string; directory: string; now: number }]>(
    `INSERT INTO workspaces (name, directory, last_opened_at) VALUES ($name, $directory, $now)
     ON CONFLICT (name) DO NOTHING RETURNING name, directory`,
  );
  const find = db.query<Workspace, [{ name: string }]>(
    "SELECT name, directory FROM workspaces WHERE name = $name",
  );
  const open = db.query<Workspace, [{ name: string; now: number }]>(
    "UPDATE workspaces SET last_opened_at = $now WHERE name = $name RETURNING name, directory",
  );
  const findSandbox = db.query<{ id: number; sandbox: number; home: string | null }, [{ name: string }]>(
    "SELECT id, sandbox, sandbox_home AS home FROM workspaces WHERE name = $name",
  );
  const remove = db.query<Workspace, [{ name: string }]>(
    "DELETE FROM workspaces WHERE name = $name RETURNING name, directory",
  );

  // Git takes a while, so a workspace waits until the one before is added. Otherwise two that are added at the same time
  // could be for the same repository.
  let last: Promise<unknown> = Promise.resolve();
  const inTurn = <T>(task: () => Promise<T>) => {
    const turn = last.then(task, task);
    last = turn;
    return turn;
  };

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
          const pathError = findPathError(directory);
          if (pathError) return status(400, reject("directory", pathError));
          // Git would run what a sandbox left in there.
          if (clones.findAround(directory) !== undefined)
            return status(400, reject("directory", describeCloneError(directory)));
          const repository = await openRepository(directory);
          if ("error" in repository) return status(400, reject("directory", repository.error));

          return inTurn(async () => {
            const nameTaken = reject("name", "Another workspace has this name");
            if (find.get({ name })) return status(409, nameTaken);
            const others = list.all();
            const same = await findSameRepository(
              repository,
              others.map((other) => other.directory),
            );
            const other = others.find((other) => other.directory === same);
            if (other) {
              const error = `The workspace ${other.name} already has this repository`;
              return status(409, reject("directory", error));
            }
            const added = add.get({ name, directory: resolve(directory), now: Date.now() });
            return added ?? status(409, nameTaken);
          });
        },
        { body: t.Object({ name: t.String(), directory: t.String() }) },
      )
      // For when the workspace's page loads.
      .post("/:name/open", async ({ params: { name }, status }) => {
        const opened = await sessions.open(name);
        if (opened && "error" in opened) return status(409, { error: opened.error });
        const workspace = open.get({ name, now: Date.now() });
        if (!workspace || !opened) return status(404, { error: "Not found" });
        // It can have its first session now.
        await followSessions();
        return { ...workspace, sessions: opened } satisfies OpenWorkspace;
      })
      // For the form to add a session.
      .get("/:name/branches", async ({ params: { name }, status }) => {
        const workspace = find.get({ name });
        if (!workspace) return status(404, { error: "Not found" });
        const repository = await openRepository(workspace.directory);
        if ("error" in repository) return status(409, repository);
        const { id = 0, sandbox = 0 } = findSandbox.get({ name }) ?? {};
        return sandbox ? clones.listBranches({ ...workspace, id }) : listBranches(workspace.directory);
      })
      // Its sessions go with it, but the directory itself is left alone.
      .delete("/:name", async ({ params: { name }, status }) => {
        const home = findSandbox.get({ name })?.home;
        const removed = remove.get({ name });
        terminals.prune();
        await forwards.prune();
        await sandboxes.prune();
        await followSessions();
        if (home) await sandboxes.removeHome(home);
        return removed ?? status(404, { error: "Not found" });
      })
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
