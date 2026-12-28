import type { Database } from "bun:sqlite";
import { Elysia } from "elysia";
import { createApi } from "./api.ts";
import { WEBSOCKET_LIMITS } from "./app.ts";
import type { openForwards } from "./forwards.ts";
import type { openTerminals } from "./terminals.ts";
import type { openUpdates } from "./updates.ts";

/** The API as in the whole server, but without a login, for the tests of what is behind that. */
export function createOpenApp(
  db: Database,
  forwards?: ReturnType<typeof openForwards>,
  updates?: ReturnType<typeof openUpdates>,
  terminals?: ReturnType<typeof openTerminals>,
) {
  return new Elysia({ websocket: WEBSOCKET_LIMITS }).use(createApi(db, forwards, updates, terminals));
}
