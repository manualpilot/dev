import type { Database } from "bun:sqlite";
import web from "@manualpilot/mp-dev-web/index.html";
import login from "@manualpilot/mp-dev-web/login.html";
import type { HTMLBundle, Server } from "bun";
import { Elysia } from "elysia";
import { type ApiParts, createApi } from "./api.ts";
import { createAuthApi, getAddress, openAuth } from "./auth.ts";
import { EDITOR_ROUTES } from "./editor-routes.ts";

/** In bytes. The text of a file can come and go as a whole, with all that was ever changed in it. */
const MAX_MESSAGE_SIZE = 64 * 1024 * 1024;
export const WEBSOCKET_LIMITS = { maxPayloadLength: MAX_MESSAGE_SIZE, backpressureLimit: MAX_MESSAGE_SIZE };

/**
 * The whole server: the API under /api, the web app at the root path and at that of each workspace, and the files that
 * its editor loads. Without a login, the API is closed, and a page to log in takes the place of the web app.
 */
export function createApp(db: Database, parts?: ApiParts) {
  const auth = openAuth(db);
  // Bun only makes the scripts and styles of a page available if that has a route, and a route cannot pick one of two
  // pages. So these have routes that nobody else knows, and the real ones answer with what is there.
  const hidden = `/${crypto.randomUUID()}`;
  const appPage = { path: `${hidden}/app`, bundle: web };
  const loginPage = { path: `${hidden}/login`, bundle: login };

  const servePage = async (request: Request, server: Server<unknown>) => {
    const user = auth.authenticate(request);
    if (!user && auth.isBanned(getAddress(request, server)))
      return new Response("Forbidden", { status: 403 });
    const headers = new Headers({
      "Content-Type": "text/html;charset=utf-8",
      "Cache-Control": "no-store",
      // A page from a sandbox, on a forwarded port, could have the user click on what is in a frame without knowing.
      "Content-Security-Policy": "frame-ancestors 'none'",
    });
    if (user?.cookie) headers.set("Set-Cookie", user.cookie);
    return new Response(await readPage(user ? appPage : loginPage, server), { headers });
  };

  return new Elysia({
    websocket: WEBSOCKET_LIMITS,
    serve: {
      // HMR only works without CSS modules: Bun's HMR bundler (still in 1.5.0) drops their imports, and
      // the page fails with "import_X_module is not defined". Use plain .css files.
      development: process.env.NODE_ENV !== "production" && {
        hmr: true,
        console: true,
        allowedHosts: getAllowedHosts(),
      },
      // Elysia's default lets a second server share the port silently; fail with EADDRINUSE instead.
      reusePort: false,
      // In seconds. This is the maximum, as a worktree of a large repository can take long to make.
      idleTimeout: 255,
      // A file that is uploaded can have any size. Without a login, nobody can send more than a password.
      maxRequestBodySize: Number.MAX_SAFE_INTEGER,
      // The web app finds out itself whether there is a workspace with the name in the path.
      routes: {
        "/": servePage,
        "/:workspace": servePage,
        [appPage.path]: appPage.bundle,
        [loginPage.path]: loginPage.bundle,
        ...EDITOR_ROUTES,
      },
    },
  })
    .use(createAuthApi(auth))
    .use(createApi(db, parts));
}

/**
 * The names, apart from localhost, at which browsers can reach the server in development, from ALLOWED_HOSTS. They are
 * separated by commas, and have no port. Bun refuses to serve the scripts and styles of a page at any other name.
 */
function getAllowedHosts() {
  const { ALLOWED_HOSTS } = process.env;
  return ALLOWED_HOSTS ? ALLOWED_HOSTS.split(",").map((host) => host.trim()) : undefined;
}

/** Reads the HTML of a page. In development, only the server itself can make it. */
async function readPage({ path, bundle }: { path: string; bundle: HTMLBundle }, server: Server<unknown>) {
  if (bundle.files) return Bun.file(bundle.index).text();
  // The certificate is not for the address that the server has for itself.
  return (await fetch(new URL(path, server.url), { tls: { rejectUnauthorized: false } })).text();
}
