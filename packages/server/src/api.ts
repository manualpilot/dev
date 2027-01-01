import type { Database } from "bun:sqlite";
import { Elysia, t } from "elysia";
import { createAboutApi } from "./about.ts";
import { openClones } from "./clones.ts";
import { createDataSourcesApi, openDataSources } from "./data-sources.ts";
import { expandHome, findWorktreePathError, suggestPaths } from "./directories.ts";
import {
  createBuffersApi,
  createDocumentsApi,
  createFilesApi,
  createQueriesApi,
  openDocuments,
} from "./documents.ts";
import { createFileLanguagesApi, openFileLanguages } from "./file-languages.ts";
import { createForwardsApi, openForwards } from "./forwards.ts";
import { collectIcons } from "./icons.ts" with { type: "macro" };
import { createLanguageApi } from "./language-servers/api.ts";
import { openLanguageServers } from "./language-servers/language-servers.ts";
import { collectLicenses } from "./licenses.ts" with { type: "macro" };
import { createPreferencesApi, openPreferences } from "./preferences.ts";
import { createSandboxesApi, createSandboxSettingsApi } from "./sandbox/api.ts";
import { openSandboxes } from "./sandbox/sandboxes.ts";
import { createSearchApi, openSearch } from "./search/search.ts";
import { createSessionsApi, querySessions } from "./sessions.ts";
import { createTerminalsApi, openTerminals } from "./terminals.ts";
import { createUpdatesApi, openUpdates } from "./updates.ts";
import { createWorkspacesApi } from "./workspaces.ts";

const LICENSES = collectLicenses();
const ICONS = new Map(Object.entries(collectIcons()));

/** The parts of the server that can come from somewhere else. Those that are missing are the usual ones. */
export interface ApiParts {
  sandboxes?: ReturnType<typeof openSandboxes>;
  /** These have to be for the same sandboxes. */
  forwards?: ReturnType<typeof openForwards>;
  terminals?: ReturnType<typeof openTerminals>;
  languageServers?: (
    sandboxes: ReturnType<typeof openSandboxes>,
    languages: ReturnType<typeof openFileLanguages>,
  ) => ReturnType<typeof openLanguageServers>;
  updates?: ReturnType<typeof openUpdates>;
}

export function createApi(
  db: Database,
  {
    sandboxes = openSandboxes(db),
    forwards = openForwards(db, sandboxes),
    terminals = openTerminals(db, sandboxes),
    languageServers: openServers = (sandboxes, languages) => openLanguageServers(db, sandboxes, languages),
    updates = openUpdates(db),
  }: ApiParts = {},
) {
  const dataSources = openDataSources(db, sandboxes);
  const languages = openFileLanguages(db);
  const languageServers = openServers(sandboxes, languages);
  const search = openSearch(db, sandboxes);
  const { documents, files, buffers, queries, findLosses } = openDocuments(
    db,
    forwards,
    terminals,
    dataSources,
    languages,
    sandboxes,
    languageServers,
  );
  const preferences = openPreferences(db);
  const clones = openClones(db);
  const sessions = querySessions(db, documents, preferences, clones);
  /** For each time that there can be other sessions. */
  const followSessions = async () => {
    await languageServers.prune();
    await clones.update();
    for (const id of sessions.takeAdded()) await forwards.addDeclared(id, await sandboxes.listForwards(id));
  };
  // For the commits from while the server did not run.
  void clones.update();
  const sandboxServices = {
    ...{ sandboxes, sessions, documents, findLosses, terminals, forwards },
    followSessions,
  };
  return (
    new Elysia({ prefix: "/api" })
      .onStop(terminals.closeAll)
      .onStop(async () => void (await forwards.stop()))
      .onStop(languageServers.stop)
      .onStop(dataSources.stop)
      .onStop(search.stop)
      .onStop(clones.stop)
      .onStop(sandboxes.stopAll)
      .get("/health", () => ({ status: "ok" as const }))
      .get("/licenses", () => LICENSES)
      .get("/icons/:name", ({ params, set, status }) => {
        const icon = ICONS.get(params.name);
        if (icon === undefined) return status(404, { error: "Not found" });
        set.headers["content-type"] = "image/svg+xml";
        set.headers["cache-control"] = "max-age=86400";
        return icon;
      })
      .use(createWorkspacesApi(db, sessions, terminals, forwards, sandboxes, clones, followSessions))
      .use(createSessionsApi(sessions, documents, findLosses, terminals, forwards, sandboxes, followSessions))
      .use(createSandboxSettingsApi(sandboxServices))
      .use(createSandboxesApi(sandboxServices))
      .use(createDocumentsApi(documents))
      .use(createFilesApi(files))
      .use(createSearchApi(search))
      .use(createFileLanguagesApi(languages))
      .use(createLanguageApi(languageServers, files, sandboxes))
      .use(createBuffersApi(buffers))
      .use(createQueriesApi(queries))
      .use(createTerminalsApi(terminals))
      .use(createForwardsApi(forwards))
      .use(createDataSourcesApi(dataSources))
      .use(
        createPreferencesApi(preferences, async () => {
          await sandboxes.updateToolchain();
          languageServers.restartRust();
        }),
      )
      .use(createAboutApi(db, documents, terminals))
      .use(createUpdatesApi(updates))
      // For the field where a directory is typed, or a file.
      .get("/directories", ({ query }) => suggestPaths(query.path, query.files), {
        query: t.Object({ path: t.String(), files: t.Optional(t.Boolean()) }),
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
