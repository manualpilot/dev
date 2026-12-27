import type { Database } from "bun:sqlite";
import web from "@develop/web/index.html";
import { Elysia } from "elysia";
import { createApi } from "./api.ts";
import { EDITOR_ROUTES } from "./editor-routes.ts";

/** In bytes. The text of a file can come and go as a whole, with all that was ever changed in it. */
const MAX_MESSAGE_SIZE = 64 * 1024 * 1024;

/**
 * The whole server: the API under /api, the web app at the root path and at that of each workspace, and the files that
 * its editor loads.
 */
export function createApp(db: Database) {
  return new Elysia({
    websocket: { maxPayloadLength: MAX_MESSAGE_SIZE, backpressureLimit: MAX_MESSAGE_SIZE },
    serve: {
      // HMR only works without CSS modules: Bun's HMR bundler (still in 1.5.0) drops their imports, and
      // the page fails with "import_X_module is not defined". Use plain .css files.
      development: process.env.NODE_ENV !== "production" && { hmr: true, console: true },
      // Elysia's default lets a second server share the port silently; fail with EADDRINUSE instead.
      reusePort: false,
      // In seconds. This is the maximum, as a worktree of a large repository can take long to make.
      idleTimeout: 255,
      // The web app finds out itself whether there is a workspace with the name in the path.
      routes: { "/": web, "/:workspace": web, ...EDITOR_ROUTES },
    },
  }).use(createApi(db));
}
