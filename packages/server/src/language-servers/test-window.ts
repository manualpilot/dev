import type { Database } from "bun:sqlite";
import { join } from "node:path";
import { treaty } from "@elysiajs/eden";
import { HocuspocusProvider } from "@hocuspocus/provider";
import {
  createAbsolutePositionFromRelativePosition,
  createRelativePositionFromTypeIndex,
  decodeRelativePosition,
  encodeRelativePosition,
  encodeStateVector,
} from "yjs";
import type { Api, ApiParts } from "../api.ts";
import type { SessionStatus } from "../documents.ts";
import { FILE_TEXT } from "../file-text.ts";
import type { FileMessage } from "../shared-file.ts";
import { createOpenApp } from "../test-app.ts";
import { openLanguageServers } from "./language-servers.ts";
import type { FileProblems, SharedEdit } from "./types.ts";

/** In milliseconds. Some servers read a whole project first. */
const TIMEOUT = 20_000;

export async function until<T>(check: () => T, what: () => string = () => String(check)) {
  const end = Date.now() + TIMEOUT;
  for (;;) {
    const result = check();
    if (result) return result;
    if (Date.now() > end) throw new Error(`This did not happen in time: ${what()}`);
    await Bun.sleep(10);
  }
}

/** For tests: the server with its language servers, which are unpacked in the directory, and windows for it. */
export function startLanguageServers(
  db: Database,
  directory: string,
  { idleDelay, parts }: { idleDelay?: number; parts?: ApiParts } = {},
) {
  const app = createOpenApp(db, {
    languageServers: (sandboxes, languages) =>
      openLanguageServers(db, sandboxes, languages, join(directory), idleDelay),
    ...parts,
  });
  app.listen(0);
  const api = treaty<Api>(`http://localhost:${app.server?.port}`, { parseDate: false }).api;
  const url = `ws://localhost:${app.server?.port}/api/documents`;
  const closing: (() => void)[] = [];

  const connect = (name: string, onMessage: (message: unknown) => void) => {
    const provider: HocuspocusProvider = new HocuspocusProvider({
      url,
      name,
      onStateless: ({ payload }) => onMessage(JSON.parse(payload)),
    });
    closing.push(() => provider.destroy());
    return provider;
  };

  return {
    app,
    api,
    /** Has the session open as a window would, and returns what that knows. */
    openSession: (name = "session-1") => {
      let status: Partial<SessionStatus> = {};
      const provider = connect(name, (message) => {
        status = { ...status, ...(message as Partial<SessionStatus>) };
      });
      return { provider, status: () => status };
    },
    /** Opens a file in the editor of a window. */
    openFile: async (path: string, session = "session-1") => {
      const name = `${session}/${path}`;
      let found: FileProblems | undefined;
      const provider = connect(name, (message) => {
        const content = message as FileMessage;
        if ("problems" in content) found = content;
      });
      await until(() => provider.isSynced);
      const doc = provider.document;
      const text = doc.getText(FILE_TEXT);

      const toShared = (offset: number) =>
        Buffer.from(encodeRelativePosition(createRelativePositionFromTypeIndex(text, offset))).toString(
          "base64",
        );
      const fromShared = (position: string) => {
        const relative = decodeRelativePosition(Buffer.from(position, "base64"));
        return createAbsolutePositionFromRelativePosition(relative, doc)?.index ?? -1;
      };
      const toOffset = (mark: string) => {
        const index = text.toString().indexOf(mark.replace("|", ""));
        if (index === -1) throw new Error(`There is no ${mark} in ${path}`);
        return index + Math.max(mark.indexOf("|"), 0);
      };
      const file = () => ({
        name,
        state: Buffer.from(encodeStateVector(doc)).toString("base64"),
      });
      return {
        provider,
        text,
        /** The file as a question has it. */
        file,
        /** The place in a part of the text that the mark "|" is at, or the start of it. */
        place: (mark: string) => ({ ...file(), position: toShared(toOffset(mark)) }),
        range: (part: string) => {
          const start = toOffset(part);
          return { start: toShared(start), end: toShared(start + part.length) };
        },
        /** Puts something in the place of the first part of the text that is like this. */
        replace: (part: string, by: string) => {
          const index = toOffset(part);
          doc.transact(() => {
            text.delete(index, part.length);
            text.insert(index, by);
          });
        },
        /** Makes the edits that an answer has, as the editor would. */
        apply: (edits: readonly SharedEdit[]) => {
          const places = edits.map(({ start, end, text }) => ({
            start: fromShared(start),
            end: fromShared(end),
            insert: text,
          }));
          doc.transact(() => {
            for (const { start, end, insert } of places.sort((a, b) => b.start - a.start)) {
              text.delete(start, end - start);
              text.insert(start, insert);
            }
          });
        },
        languageServer: () => found?.languageServer,
        /** What is wrong in the text, as the part of it that each problem is at, and its message. */
        problems: () =>
          found?.problems.map(({ start, end, message, severity }) => ({
            part: text.toString().slice(fromShared(start), fromShared(end)),
            message,
            severity,
          })) ?? [],
        rawProblems: () => found?.problems ?? [],
      };
    },
    stop: async () => {
      for (const close of closing.splice(0)) close();
      if (app.server) await app.stop(true);
    },
  };
}
