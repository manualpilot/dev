import type { Database } from "bun:sqlite";
import { resolve } from "node:path";
import type { Hocuspocus } from "@hocuspocus/server";
import { Elysia, t } from "elysia";
import { Doc, encodeStateAsUpdate } from "yjs";
import type { openClones } from "./clones.ts";
import { expandHome, findPathError, findWorktreePathError } from "./directories.ts";
import { announceChange, countWindows, type openDocuments, type SessionLosses } from "./documents.ts";
import type { openForwards } from "./forwards.ts";
import { type BranchRejection, openRepository, openWorktree } from "./git.ts";
import type { openPreferences } from "./preferences.ts";
import type { openSandboxes } from "./sandbox/sandboxes.ts";
import { TABS } from "./tabs.ts";
import type { openTerminals } from "./terminals.ts";
import { getWorktreePath } from "./worktree-path.ts";

/** One of the layouts of a workspace, for one of its worktrees. Its tabs and panels are in a document of its own. */
export interface Session {
  /** No two sessions have the same one, whatever workspace they are in. */
  id: number;
  /** Any text. Two sessions can have the same name. */
  name: string;
  /** The directory with the files that it is about, as an absolute path. With a sandbox, that is a clone. */
  worktree: string;
  /** How many windows have it open. */
  connected: number;
}

/** What to add a session for. */
export interface NewSession {
  /** It is made if it does not exist yet. */
  branch: string;
  /** Where the worktree goes, if the branch has none yet. There is a default for this. */
  worktree?: string;
}

type SessionRow = Omit<Session, "connected">;

/** What stands in the way of closing a session, unless that is forced. */
export interface CloseObstacles extends SessionLosses {
  /** How many other windows have it open. */
  others: number;
}

/** The sessions of a workspace that is open, which has at least one. */
export type Sessions = readonly [Session, ...Session[]];

/** Reads and changes the sessions of a workspace, which is given by its name. There should be only one of these. */
export function querySessions(
  db: Database,
  documents: Hocuspocus,
  preferences: ReturnType<typeof openPreferences>,
  clones: ReturnType<typeof openClones>,
) {
  const findWorkspace = db.query<{ id: number; directory: string; sandbox: number }, [{ workspace: string }]>(
    "SELECT id, directory, sandbox FROM workspaces WHERE name = $workspace",
  );
  const setSandbox = db.query<null, [{ workspace: string; sandbox: number }]>(
    "UPDATE workspaces SET sandbox = $sandbox WHERE name = $workspace",
  );
  const list = db.query<SessionRow, [{ workspace: string }]>(
    `SELECT sessions.id, sessions.name, worktree FROM sessions JOIN workspaces ON workspaces.id = workspace_id
     WHERE workspaces.name = $workspace ORDER BY sessions.id`,
  );
  const listNeighbors = db.query<{ id: number }, [{ id: number }]>(
    `SELECT id FROM sessions WHERE workspace_id = (SELECT workspace_id FROM sessions WHERE id = $id)
     ORDER BY id`,
  );
  const insert = db.query<
    SessionRow,
    [{ workspace: string; name: string; worktree: string; state: Uint8Array }]
  >(
    `INSERT INTO sessions (workspace_id, name, worktree, state)
     SELECT id, $name, $worktree, $state FROM workspaces WHERE name = $workspace
     RETURNING id, name, worktree`,
  );
  const rename = db.query<SessionRow, [{ workspace: string; id: number; name: string }]>(
    `UPDATE sessions SET name = $name
     WHERE id = $id AND workspace_id = (SELECT id FROM workspaces WHERE name = $workspace)
     RETURNING id, name, worktree`,
  );
  const remove = db.query<null, [{ workspace: string; id: number }]>(
    `DELETE FROM sessions
     WHERE id = $id AND workspace_id = (SELECT id FROM workspaces WHERE name = $workspace)`,
  );

  /** The ids of the sessions that are new since the last time that someone asked. */
  const added = new Set<number>();
  const toSession = (row: SessionRow): Session => ({ ...row, connected: countWindows(documents, row.id) });
  const readAll = (workspace: string): Sessions | undefined => {
    const [first, ...others] = list.all({ workspace }).map(toSession);
    return first && [first, ...others];
  };

  /** There can be a worktree at the default path of a clone, from before the workspace had a sandbox. */
  const findFreePath = async (path: string) => {
    for (let number = 2, free = path; ; free = `${path}-${number++}`)
      if (!(await findWorktreePathError(free))) return free;
  };
  /**
   * The worktrees that are taken are those of the sessions that stay. Whether the session has a sandbox is up to the
   * workspace, unless that is about to change.
   */
  const add = async (
    workspace: string,
    { branch, worktree }: NewSession,
    taken: readonly string[],
    isSandboxed = findWorkspace.get({ workspace })?.sandbox === 1,
  ) => {
    const found = findWorkspace.get({ workspace });
    if (!found) return;
    const parent = preferences.get()["git.defaultWorktreePath"];
    const defaultPath = resolve(getWorktreePath(parent, workspace, branch));
    const path =
      worktree !== undefined
        ? resolve(worktree)
        : isSandboxed
          ? await findFreePath(defaultPath)
          : defaultPath;
    const options = { branch, path, taken };
    const opened = isSandboxed
      ? await clones.open(found, options)
      : await openWorktree(found.directory, options, clones.findAround);
    if (typeof opened !== "string") return opened;
    const row = insert.get({ workspace, name: branch, worktree: opened, state: createState() });
    if (!row) return;
    added.add(row.id);
    return toSession(row);
  };
  /** Adds the session that a workspace starts with, for its main branch. Any others are about to close. */
  const addDefault = async (workspace: string, isSandboxed?: boolean) => {
    const directory = findWorkspace.get({ workspace })?.directory;
    if (directory === undefined) return;
    const repository = await openRepository(directory);
    if ("error" in repository) return repository;
    return add(workspace, { branch: repository.mainBranch }, [], isSandboxed);
  };

  // Git takes a while, so what adds sessions to a workspace waits until the one before is done. Otherwise two windows
  // that open the workspace at the same time would both add the first session.
  const last = new Map<string, Promise<unknown>>();
  const inTurn = <T>(workspace: string, task: () => Promise<T>) => {
    const turn = (last.get(workspace) ?? Promise.resolve()).then(task, task);
    last.set(workspace, turn);
    return turn;
  };

  return {
    /** Returns the ids of the sessions that were added since the last call, in any workspace. */
    takeAdded: () => {
      const ids = [...added];
      added.clear();
      return ids;
    },
    /** The ids of all sessions of the workspace that a session is in, with its own. */
    listNeighbors: (id: number) => listNeighbors.all({ id }).map((row) => row.id),
    /** The first one that was added comes first. */
    list: readAll,
    /** The same, but a workspace without sessions gets its first one. */
    open: async (workspace: string) =>
      readAll(workspace) ??
      inTurn(workspace, async () => {
        const added = readAll(workspace) ? undefined : await addDefault(workspace);
        return added && "error" in added ? added : readAll(workspace);
      }),
    /** The session has the name of its branch, which no other session of the workspace can have open. */
    add: (workspace: string, session: NewSession) =>
      inTurn(workspace, () => {
        const taken = list.all({ workspace }).map((row) => row.worktree);
        return add(workspace, session, taken);
      }),
    rename: (workspace: string, id: number, name: string) => {
      const row = rename.get({ workspace, id, name });
      return row && toSession(row);
    },
    /**
     * Its tabs, panels, buffers and queries go with it, but its worktree is left alone. Returns the ones that are left.
     * After the last one, the workspace is closed, until something opens it again.
     */
    remove: (workspace: string, id: number) =>
      inTurn(workspace, async () => {
        if (!findWorkspace.get({ workspace })) return;
        remove.run({ workspace, id });
        return list.all({ workspace }).map(toSession);
      }),
    /**
     * Turns the sandbox of a workspace on or off. All of its sessions make way for a new one, as they have clones with a
     * sandbox and worktrees without. If that cannot be added, everything stays as it is.
     */
    setSandbox: (workspace: string, isEnabled: boolean) =>
      inTurn(workspace, async () => {
        const found = findWorkspace.get({ workspace });
        if (!found || (found.sandbox === 1) === isEnabled) return;
        const old = list.all({ workspace });
        // Without any, the first one comes when the workspace opens.
        const added = old.length > 0 ? await addDefault(workspace, isEnabled) : undefined;
        if (added && "error" in added) return added;
        db.transaction(() => {
          setSandbox.run({ workspace, sandbox: isEnabled ? 1 : 0 });
          for (const { id } of old) remove.run({ workspace, id });
        })();
      }),
  };
}

/** The API for the sessions of a workspace, under /workspaces/:name/sessions. Other windows hear of every change. */
export function createSessionsApi(
  sessions: ReturnType<typeof querySessions>,
  documents: Hocuspocus,
  findLosses: ReturnType<typeof openDocuments>["findLosses"],
  terminals: ReturnType<typeof openTerminals>,
  forwards: ReturnType<typeof openForwards>,
  sandboxes: ReturnType<typeof openSandboxes>,
  followSessions: () => Promise<void>,
) {
  return (
    new Elysia({ prefix: "/workspaces/:name/sessions" })
      .get("/", ({ params, status }) => sessions.list(params.name) ?? status(404, { error: "Not found" }))
      .post(
        "/",
        async ({ params, body, status }) => {
          const branch = body.branch.trim();
          if (!branch) return status(400, reject("branch", "Enter a branch"));
          const worktree = body.worktree === undefined ? undefined : expandHome(body.worktree);
          const pathError = worktree === undefined ? undefined : findPathError(worktree);
          if (pathError) return status(400, reject("worktree", pathError));

          const added = await sessions.add(params.name, { branch, worktree });
          if (!added) return status(404, { error: "Not found" });
          if ("error" in added) return status(409, added);
          await followSessions();
          announceChange(documents);
          return added;
        },
        { body: t.Object({ branch: t.String(), worktree: t.Optional(t.String()) }) },
      )
      .patch(
        "/:id",
        ({ params, body, status }) => {
          const name = body.name.trim();
          if (!name) return status(400, { error: "Enter a name" });
          const renamed = sessions.rename(params.name, params.id, name);
          if (!renamed) return status(404, { error: "Not found" });
          announceChange(documents);
          return renamed;
        },
        {
          params: t.Object({ name: t.String(), id: t.Number() }),
          body: t.Object({ name: t.String() }),
        },
      )
      // Returns the ones that are left, which are none after the last. It does not matter if another window was first.
      // While windows other than the given one have the session open, or something would be lost, it only closes with
      // "force".
      .delete(
        "/:id",
        async ({ params, query, status }) => {
          const obstacles: CloseObstacles = {
            others: countWindows(documents, params.id, query.window),
            ...findLosses(params.id),
          };
          const { others, ...losses } = obstacles;
          const isFree = others === 0 && Object.values(losses).every((names) => names.length === 0);
          if (!isFree && !query.force) return status(409, obstacles);
          const left = await sessions.remove(params.name, params.id);
          if (!left) return status(404, { error: "Not found" });
          terminals.prune();
          await forwards.prune();
          await sandboxes.prune();
          await followSessions();
          announceChange(documents);
          return left;
        },
        {
          params: t.Object({ name: t.String(), id: t.Number() }),
          query: t.Object({ window: t.String(), force: t.Optional(t.Boolean()) }),
        },
      )
  );
}

/** The document that a session starts with, which has a terminal in the bottom panel. */
function createState() {
  const document = new Doc();
  document.getMap(TABS).set("terminal-1", { area: "bottom", position: 0 });
  return encodeStateAsUpdate(document);
}

function reject(field: BranchRejection["field"], error: string): BranchRejection {
  return { field, error };
}
