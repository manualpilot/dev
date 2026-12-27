import type { Database } from "bun:sqlite";
import { Elysia } from "elysia";
import { createApi } from "./api.ts";
import { WEBSOCKET_LIMITS } from "./app.ts";

/** The API as in the whole server, but without a login, for the tests of what is behind that. */
export function createOpenApp(db: Database) {
  return new Elysia({ websocket: WEBSOCKET_LIMITS }).use(createApi(db));
}
