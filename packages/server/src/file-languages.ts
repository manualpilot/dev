import type { Database } from "bun:sqlite";
import { extname } from "node:path";
import { Elysia, t } from "elysia";
import { parseSessionName } from "./documents.ts";
import { isWorktreePath } from "./shared-file.ts";

/** The language that was picked for a file, in place of the one that goes with its name. */
export interface FileLanguage {
  /** From the worktree of any session of the workspace. */
  path: string;
  /** As the editor calls it. */
  language: string;
}

interface Watcher {
  workspaceId: number | undefined;
  onChange: (languages: readonly FileLanguage[]) => void;
}

/** Keeps the languages that were picked for the files of the workspaces. */
export function openFileLanguages(db: Database) {
  const list = db.query<FileLanguage, [{ workspaceId: number }]>(
    "SELECT path, language FROM file_languages WHERE workspace_id = $workspaceId ORDER BY path",
  );
  const findSession = db.query<{ workspaceId: number }, [{ sessionId: number }]>(
    "SELECT workspace_id AS workspaceId FROM sessions WHERE id = $sessionId",
  );
  const save = db.query<null, [{ workspaceId: number; path: string; language: string }]>(
    `INSERT INTO file_languages (workspace_id, path, language) VALUES ($workspaceId, $path, $language)
     ON CONFLICT (workspace_id, path) DO UPDATE SET language = excluded.language`,
  );
  const remove = db.query<null, [{ workspaceId: number; path: string }]>(
    "DELETE FROM file_languages WHERE workspace_id = $workspaceId AND path = $path",
  );

  const watchers = new Set<Watcher>();
  const findWorkspace = (sessionId: number) => findSession.get({ sessionId })?.workspaceId;
  const tellSessions = (workspaceId: number) => {
    const languages = list.all({ workspaceId });
    for (const watcher of watchers) if (watcher.workspaceId === workspaceId) watcher.onChange(languages);
  };

  return {
    /** Calls back with all languages that were picked in the workspace of a session each time that one changes. */
    watch: (sessionId: number, onChange: Watcher["onChange"]) => {
      const workspaceId = findWorkspace(sessionId);
      const watcher: Watcher = { workspaceId, onChange };
      watchers.add(watcher);
      return {
        current: () => (workspaceId === undefined ? [] : list.all({ workspaceId })),
        stop: () => void watchers.delete(watcher),
      };
    },
    /** Null is for the one that goes with the name of the file. Returns whether there is such a session. */
    set: (sessionId: number, path: string, language: string | null) => {
      const workspaceId = findWorkspace(sessionId);
      if (workspaceId === undefined) return false;
      if (language === null) remove.run({ workspaceId, path });
      else save.run({ workspaceId, path, language });
      tellSessions(workspaceId);
      return true;
    },
    /**
     * For when a file or directory has another path now. The files have the same languages there, but one with another
     * extension has the one that goes with that. The old paths keep theirs, as other sessions can have files there.
     */
    moveFiles: (sessionId: number, from: string, to: string) => {
      const workspaceId = findWorkspace(sessionId);
      if (workspaceId === undefined) return;
      const moved = list
        .all({ workspaceId })
        .filter(({ path }) => (path === from ? extname(from) === extname(to) : path.startsWith(`${from}/`)));
      for (const { path, language } of moved) {
        save.run({ workspaceId, path: to + path.slice(from.length), language });
      }
      if (moved.length > 0) tellSessions(workspaceId);
    },
  };
}

/**
 * The API for the languages of the files, under /file-languages. A file is given by the name of its document. Those that
 * have a session of the workspace open hear of every change.
 */
export function createFileLanguagesApi(languages: ReturnType<typeof openFileLanguages>) {
  return new Elysia({ prefix: "/file-languages" }).put(
    "/",
    ({ body, status }) => {
      const { id, path } = parseSessionName(body.name) ?? {};
      const isSet =
        id !== undefined &&
        path !== undefined &&
        isWorktreePath(path) &&
        languages.set(id, path, body.language);
      return isSet ? body : status(404, { error: "Not found" });
    },
    {
      body: t.Object({
        name: t.String(),
        language: t.Nullable(t.String({ minLength: 1, maxLength: 64 })),
      }),
    },
  );
}
