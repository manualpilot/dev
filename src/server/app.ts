import { Elysia } from "elysia";
import web from "../web/index.html";
import { api } from "./api.ts";

/** The whole server: the API under /api, and the web app at the root path. */
export const app = new Elysia({
  serve: {
    // HMR only works without CSS modules: Bun's HMR bundler (still in 1.4.5) drops their imports, and
    // the page fails with "import_X_module is not defined". Use plain .css files.
    development: process.env.NODE_ENV !== "production" && { hmr: true, console: true },
    // Elysia's default lets a second server share the port silently; fail with EADDRINUSE instead.
    reusePort: false,
    routes: { "/": web },
  },
}).use(api);
