import type { Database } from "bun:sqlite";
import { Elysia, t } from "elysia";
import { suggestDirectories } from "./directories.ts";
import { createDocumentsApi, openDocuments } from "./documents.ts";
import { collectLicenses } from "./licenses.ts" with { type: "macro" };
import { createSessionsApi } from "./sessions.ts";
import { createWorkspacesApi } from "./workspaces.ts";

const LICENSES = collectLicenses();

export function createApi(db: Database) {
  const documents = openDocuments(db);
  return (
    new Elysia({ prefix: "/api" })
      .get("/health", () => ({ status: "ok" as const }))
      .get("/licenses", () => LICENSES)
      .use(createWorkspacesApi(db, documents))
      .use(createSessionsApi(db, documents))
      .use(createDocumentsApi(documents))
      // For the field where a directory is typed.
      .get("/directories", ({ query }) => suggestDirectories(query.path), {
        query: t.Object({ path: t.String() }),
      })
      .all("/*", ({ status }) => status(404, { error: "Not found" }))
  );
}

export type Api = ReturnType<typeof createApi>;
