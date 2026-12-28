import type { Database } from "bun:sqlite";
import { Elysia, t } from "elysia";
import { createAboutApi } from "./about.ts";
import { expandHome, findWorktreePathError, suggestDirectories } from "./directories.ts";
import { createBuffersApi, createDocumentsApi, createFilesApi, openDocuments } from "./documents.ts";
import { createForwardsApi, openForwards } from "./forwards.ts";
import { collectIcons } from "./icons.ts" with { type: "macro" };
import { collectLicenses } from "./licenses.ts" with { type: "macro" };
import { createPreferencesApi, openPreferences } from "./preferences.ts";
import { createSessionsApi, querySessions } from "./sessions.ts";
import { createTerminalsApi, openTerminals } from "./terminals.ts";
import { createUpdatesApi, openUpdates } from "./updates.ts";
import { createWorkspacesApi } from "./workspaces.ts";

const LICENSES = collectLicenses();
const ICONS = new Map(Object.entries(collectIcons()));

export function createApi(
  db: Database,
  forwards = openForwards(db),
  updates = openUpdates(db),
  terminals = openTerminals(db),
) {
  const { documents, files, buffers, findLosses } = openDocuments(db, forwards, terminals);
  const preferences = openPreferences(db);
  const sessions = querySessions(db, documents, preferences);
  return (
    new Elysia({ prefix: "/api" })
      .onStop(terminals.closeAll)
      .onStop(async () => void (await forwards.stop()))
      .get("/health", () => ({ status: "ok" as const }))
      .get("/licenses", () => LICENSES)
      .get("/icons/:name", ({ params, set, status }) => {
        const icon = ICONS.get(params.name);
        if (icon === undefined) return status(404, { error: "Not found" });
        set.headers["content-type"] = "image/svg+xml";
        set.headers["cache-control"] = "max-age=86400";
        return icon;
      })
      .use(createWorkspacesApi(db, sessions, terminals, forwards))
      .use(createSessionsApi(sessions, documents, findLosses, terminals, forwards))
      .use(createDocumentsApi(documents))
      .use(createFilesApi(files))
      .use(createBuffersApi(buffers))
      .use(createTerminalsApi(terminals))
      .use(createForwardsApi(forwards))
      .use(createPreferencesApi(preferences))
      .use(createAboutApi(db, documents, terminals))
      .use(createUpdatesApi(updates))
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
