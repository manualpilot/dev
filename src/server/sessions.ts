import type { Database } from "bun:sqlite";
import type { Hocuspocus } from "@hocuspocus/server";
import { Elysia, t } from "elysia";
import { announceChange, countWindows } from "./documents.ts";

/** One of the layouts of a workspace. Its tabs and panels are in a document of its own. */
export interface Session {
  /** No two sessions have the same one, whatever workspace they are in. */
  id: number;
  /** Any text. Two sessions can have the same name. */
  name: string;
  /** How many windows have it open. */
  connected: number;
}

type SessionRow = Pick<Session, "id" | "name">;

/** The sessions of a workspace that has been opened, which has at least one. */
export type Sessions = readonly [Session, ...Session[]];

/** Reads and changes the sessions of a workspace, which is given by its name. */
export function querySessions(db: Database, documents: Hocuspocus) {
  const list = db.query<SessionRow, [{ workspace: string }]>(
    `SELECT sessions.id, sessions.name FROM sessions JOIN workspaces ON workspaces.id = workspace_id
     WHERE workspaces.name = $workspace ORDER BY number`,
  );
  const add = db.query<SessionRow, [{ workspace: string }]>(
    `INSERT INTO sessions (workspace_id, number, name)
     SELECT workspaces.id, coalesce(max(number), 0) + 1, coalesce(max(number), 0) + 1
     FROM workspaces LEFT JOIN sessions ON workspace_id = workspaces.id
     WHERE workspaces.name = $workspace GROUP BY workspaces.id
     RETURNING id, name`,
  );
  const rename = db.query<SessionRow, [{ workspace: string; id: number; name: string }]>(
    `UPDATE sessions SET name = $name
     WHERE id = $id AND workspace_id = (SELECT id FROM workspaces WHERE name = $workspace)
     RETURNING id, name`,
  );
  const remove = db.query<null, [{ workspace: string; id: number }]>(
    `DELETE FROM sessions
     WHERE id = $id AND workspace_id = (SELECT id FROM workspaces WHERE name = $workspace)`,
  );

  const toSession = (row: SessionRow): Session => ({ ...row, connected: countWindows(documents, row.id) });
  const toSessions = (rows: SessionRow[]): Sessions | undefined => {
    const [first, ...others] = rows.map(toSession);
    return first && [first, ...others];
  };

  return {
    /** The first one that was added comes first. */
    list: (workspace: string) => toSessions(list.all({ workspace })),
    /** The same, but a workspace without sessions gets its first one. */
    open: (workspace: string) => toSessions(list.all({ workspace })) ?? toSessions(add.all({ workspace })),
    /** The name is one more than the largest number that a session in the workspace has. */
    add: (workspace: string) => {
      const row = add.get({ workspace });
      return row && toSession(row);
    },
    rename: (workspace: string, id: number, name: string) => {
      const row = rename.get({ workspace, id, name });
      return row && toSession(row);
    },
    /** Its tabs and panels go with it. Returns whether it was there. */
    remove: (workspace: string, id: number) => remove.run({ workspace, id }).changes > 0,
  };
}

/** The API for the sessions of a workspace, under /workspaces/:name/sessions. Other windows hear of every change. */
export function createSessionsApi(db: Database, documents: Hocuspocus) {
  const sessions = querySessions(db, documents);

  return (
    new Elysia({ prefix: "/workspaces/:name/sessions" })
      .get("/", ({ params, status }) => sessions.list(params.name) ?? status(404, { error: "Not found" }))
      .post("/", ({ params, status }) => {
        const added = sessions.add(params.name);
        if (!added) return status(404, { error: "Not found" });
        announceChange(documents);
        return added;
      })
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
      // Returns the ones that are left, or a new one after the last. It does not matter if another window was first.
      // While windows other than the given one have the session open, it only closes with "force".
      .delete(
        "/:id",
        ({ params, query, status }) => {
          const others = countWindows(documents, params.id, query.window);
          if (others > 0 && !query.force) return status(409, { others });
          const removed = sessions.remove(params.name, params.id);
          const left = sessions.open(params.name);
          if (!left) return status(404, { error: "Not found" });
          if (removed) announceChange(documents);
          return left;
        },
        {
          params: t.Object({ name: t.String(), id: t.Number() }),
          query: t.Object({ window: t.String(), force: t.Optional(t.Boolean()) }),
        },
      )
  );
}
