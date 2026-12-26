import type { Database } from "bun:sqlite";
import { Elysia, t } from "elysia";
import { expandHome, findWorktreePathError, suggestDirectories } from "./directories.ts";
import { createDocumentsApi, openDocuments } from "./documents.ts";
import { collectLicenses } from "./licenses.ts" with { type: "macro" };
import { createPreferencesApi, openPreferences } from "./preferences.ts";
import { createSessionsApi, querySessions } from "./sessions.ts";
import { createWorkspacesApi } from "./workspaces.ts";

const LICENSES = collectLicenses();

export function createApi(db: Database) {
  const documents = openDocuments(db);
  const preferences = openPreferences(db);
  const sessions = querySessions(db, documents, preferences);
  return (
    new Elysia({ prefix: "/api" })
      .get("/health", () => ({ status: "ok" as const }))
      .get("/licenses", () => LICENSES)
      .use(createWorkspacesApi(db, sessions))
      .use(createSessionsApi(sessions, documents))
      .use(createDocumentsApi(documents))
      .use(createPreferencesApi(preferences))
      // For the field where a directory is typed.
      .get("/directories", ({ query }) => suggestDirectories(query.path), {
        query: t.Object({ path: t.String() }),
      })
      // For the form to add a session, which shows this before it is sent.
      .get(
        "/directories/worktree-error",
        async ({ query }) => ({ error: (await findWorktreePathError(expandHome(query.path))) ?? null }),
        { query: t.Object({ path: t.String() }) },
      )
      .all("/*", ({ status }) => status(404, { error: "Not found" }))
  );
}

export type Api = ReturnType<typeof createApi>;
