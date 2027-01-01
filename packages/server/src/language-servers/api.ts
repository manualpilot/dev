import { Elysia, t } from "elysia";
import { type openDocuments, toSessionId } from "../documents.ts";
import type { openSandboxes } from "../sandbox/sandboxes.ts";
import type { openLanguageServers } from "./language-servers.ts";
import { openQuestions, QuestionError } from "./questions.ts";

const POSITION = t.Object({ line: t.Integer({ minimum: 0 }), character: t.Integer({ minimum: 0 }) });
const OPEN_FILE = t.Object({ name: t.String(), state: t.String() });
const FILE = t.Union([OPEN_FILE, t.Object({ session: t.String(), external: t.String() })]);
const PLACE = t.Union([
  t.Object({ name: t.String(), state: t.String(), position: t.String() }),
  t.Object({ session: t.String(), external: t.String(), position: POSITION }),
]);
const SHARED_RANGE = t.Object({ start: t.String(), end: t.String() });
const PLACE_KIND = t.Union([
  t.Literal("definition"),
  t.Literal("typeDefinition"),
  t.Literal("implementation"),
  t.Literal("references"),
]);
const SERVER = t.Union([
  t.Literal("typescript-7"),
  t.Literal("typescript-6"),
  t.Literal("typescript-5"),
  t.Literal("ty"),
  t.Literal("rust-analyzer"),
]);

/**
 * The API for what the language servers know, under /language. A question ends when the window that asked it does not wait
 * anymore. The answer is null if no server can tell.
 */
export function createLanguageApi(
  servers: ReturnType<typeof openLanguageServers>,
  files: ReturnType<typeof openDocuments>["files"],
  sandboxes: ReturnType<typeof openSandboxes>,
) {
  const questions = openQuestions(servers, files, sandboxes);
  /** An object, as a null by itself would be an answer without a body. */
  const answer = async <T>(signal: AbortSignal, task: () => Promise<T>) => {
    try {
      return { answer: await task() };
    } catch (error) {
      if (error instanceof QuestionError) throw error;
      // The server can have stopped meanwhile, or it does not know more than this.
      if (!signal.aborted) console.error(error);
      return { answer: null };
    }
  };

  return (
    new Elysia({ prefix: "/language" })
      .error({ QuestionError })
      .onError(({ error, status }) => {
        if (error instanceof QuestionError) return status(409, { error: error.message });
      })
      .post(
        "/hover",
        ({ body, request: { signal } }) => answer(signal, () => questions.hover(body, signal)),
        {
          body: PLACE,
        },
      )
      .post(
        "/places",
        ({ body: { place, kind }, request: { signal } }) =>
          answer(signal, () => questions.findPlaces(place, kind, signal)),
        { body: t.Object({ place: PLACE, kind: PLACE_KIND }) },
      )
      .post(
        "/completions",
        ({ body: { place, trigger }, request: { signal } }) =>
          answer(signal, () => questions.complete(place, trigger, signal)),
        { body: t.Object({ place: PLACE, trigger: t.Optional(t.String()) }) },
      )
      .post(
        "/completion",
        ({ body: { list, index }, request: { signal } }) =>
          answer(signal, () => questions.describeCompletion(list, index, signal)),
        { body: t.Object({ list: t.String(), index: t.Integer({ minimum: 0 }) }) },
      )
      .post(
        "/signatures",
        ({ body, request: { signal } }) => answer(signal, () => questions.findSignatures(body, signal)),
        { body: PLACE },
      )
      .post(
        "/symbols",
        ({ body, request: { signal } }) => answer(signal, () => questions.listSymbols(body, signal)),
        { body: FILE },
      )
      .post(
        "/actions",
        ({ body: { file, range, only }, request: { signal } }) =>
          answer(signal, () => questions.listActions(file, range, only, signal)),
        { body: t.Object({ file: OPEN_FILE, range: SHARED_RANGE, only: t.Optional(t.String()) }) },
      )
      .post(
        "/action",
        ({ body: { list, index }, request: { signal } }) =>
          answer(signal, () => questions.runAction(list, index, signal)),
        { body: t.Object({ list: t.String(), index: t.Integer({ minimum: 0 }) }) },
      )
      .post(
        "/format",
        ({ body: { file, range, tabSize, insertSpaces }, request: { signal } }) =>
          answer(signal, () => questions.format(file, range, { tabSize, insertSpaces }, signal)),
        {
          body: t.Object({
            file: OPEN_FILE,
            range: t.Optional(SHARED_RANGE),
            tabSize: t.Integer({ minimum: 1 }),
            insertSpaces: t.Boolean(),
          }),
        },
      )
      .post(
        "/name",
        ({ body, request: { signal } }) => answer(signal, () => questions.findName(body, signal)),
        { body: PLACE },
      )
      .post(
        "/rename",
        ({ body: { place, newName }, request: { signal } }) =>
          answer(signal, () => questions.rename(place, newName, signal)),
        { body: t.Object({ place: PLACE, newName: t.String({ minLength: 1 }) }) },
      )
      // For what only shows a file, such as one outside of the worktree.
      .post(
        "/text",
        async ({ body: { session, file }, status }) => {
          const text = await questions.readText(session, file).catch(() => undefined);
          return text === undefined
            ? status(404, { error: "The server could not read this file" })
            : { text };
        },
        {
          body: t.Object({
            session: t.String(),
            file: t.Union([t.Object({ path: t.String() }), t.Object({ external: t.String() })]),
          }),
        },
      )
      // Starts one of the servers of a session again, such as after the user has installed what was missing.
      .post(
        "/restart",
        async ({ body: { session, server }, status }) => {
          const id = toSessionId(session);
          const isFound = id !== undefined && (await servers.restart(id, server));
          return isFound ? { server } : status(404, { error: "Not found" });
        },
        { body: t.Object({ session: t.String(), server: SERVER }) },
      )
  );
}
