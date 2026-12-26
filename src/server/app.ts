import type { Database } from "bun:sqlite";
import web from "@develop/web/index.html";
import { Elysia } from "elysia";
import { createApi } from "./api.ts";

/** The whole server: the API under /api, and the web app at the root path and at that of each workspace. */
export function createApp(db: Database) {
  return new Elysia({
    serve: {
      // HMR only works without CSS modules: Bun's HMR bundler (still in 1.4.5) drops their imports, and
      // the page fails with "import_X_module is not defined". Use plain .css files.
      development: process.env.NODE_ENV !== "production" && { hmr: true, console: true },
      // Elysia's default lets a second server share the port silently; fail with EADDRINUSE instead.
      reusePort: false,
      // In seconds. This is the maximum, as a worktree of a large repository can take long to make.
      idleTimeout: 255,
      // The web app finds out itself whether there is a workspace with the name in the path.
      routes: { "/": web, "/:workspace": web },
    },
  }).use(createApi(db));
}
