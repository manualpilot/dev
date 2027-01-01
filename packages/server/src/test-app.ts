import type { Database } from "bun:sqlite";
import { Elysia } from "elysia";
import { type ApiParts, createApi } from "./api.ts";
import { WEBSOCKET_LIMITS } from "./app.ts";
import { openLanguageServers } from "./language-servers/language-servers.ts";

/**
 * The API as in the whole server, but without a login, for the tests of what is behind that. It also has no language
 * servers, as one would start for most files otherwise.
 */
export function createOpenApp(db: Database, parts?: ApiParts) {
  const languageServers: ApiParts["languageServers"] = (sandboxes, languages) => ({
    ...openLanguageServers(db, sandboxes, languages),
    openFile: () => undefined,
  });
  return new Elysia({ websocket: WEBSOCKET_LIMITS }).use(createApi(db, { languageServers, ...parts }));
}
