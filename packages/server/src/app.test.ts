import { afterAll, beforeAll, expect, test } from "bun:test";
import { rmSync, statSync } from "node:fs";
import { join } from "node:path";
import { treaty } from "@elysiajs/eden";
import type { Api } from "./api.ts";
import { createApp } from "./app.ts";
import { openAuth } from "./auth.ts";
import { openDatabase } from "./database.ts";
import { createTemporaryDirectory } from "./test-repository.ts";

const db = openDatabase(":memory:");
const app = createApp(db);

// Over real HTTP: Bun's native router picks the route here, which app.handle() would bypass.
let origin: string;
/** What a browser sends once it is logged in. */
let headers: { cookie: string };

beforeAll(async () => {
  const auth = openAuth(db);
  await auth.setPassword("secret");
  headers = { cookie: (await auth.login("127.0.0.1", "secret"))?.split(";")[0] ?? "" };
  app.listen(0);
  origin = `http://localhost:${app.server?.port}`;
});

afterAll(async () => {
  await app.stop(true);
});

test("health reports ok", async () => {
  const { data, status } = await treaty<Api>(origin, { headers }).api.health.get();
  expect(status).toBe(200);
  expect(data).toEqual({ status: "ok" });
});

test("a file of any size can be uploaded, but nobody can send much without a login", async () => {
  const worktree = createTemporaryDirectory();
  db.run("INSERT INTO workspaces (id, name, directory, last_opened_at, sandbox) VALUES (1, 'a', '/', 0, 0)");
  db.query("INSERT INTO sessions (workspace_id, name, worktree) VALUES (1, 'main', ?)").run(worktree);
  // Bun has a limit of 128 MiB otherwise.
  const body = new Uint8Array(130 * 1024 * 1024);
  const url = `${origin}/api/files/upload?name=session-1/a&size=${body.length}`;
  expect((await fetch(url, { method: "POST", headers, body })).status).toBe(200);
  expect(statSync(join(worktree, "a")).size).toBe(body.length);
  rmSync(worktree, { recursive: true });

  const logIn = (body: string | ReadableStream) => fetch(`${origin}/api/login`, { method: "POST", body });
  const long = `{"password":"${" ".repeat(10_000)}"}`;
  expect((await logIn(long)).status).toBe(400);
  expect((await logIn(new Response(long).body ?? "")).status).toBe(400);
  expect((await logIn("nope")).status).toBe(400);
  expect((await logIn(JSON.stringify({ password: "\0".repeat(1024) }))).status).toBe(401);
});

test("an icon is an image, and one that is not there a JSON 404", async () => {
  const response = await fetch(`${origin}/api/icons/default_file`, { headers });
  expect(response.headers.get("content-type")).toBe("image/svg+xml");
  expect(await response.text()).toStartWith("<svg");
  for (const name of ["nope", "constructor"]) {
    const missing = await fetch(`${origin}/api/icons/${name}`, { headers });
    expect(missing.status).toBe(404);
    expect(await missing.json()).toEqual({ error: "Not found" });
  }
});

test.each([
  ["/modern-monaco/editor-core.mjs", "text/javascript"],
  ["/modern-monaco/editor-worker.mjs", "text/javascript"],
  ["/modern-monaco/editor-worker-main.mjs", "text/javascript"],
  ["/modern-monaco/onig.wasm", "application/wasm"],
  ["/tm-grammars@1.31.15/grammars/typescript.json", "application/json"],
])("%s is for the editor, and is only sent again after a change", async (path, type) => {
  const response = await fetch(origin + path);
  expect(response.status).toBe(200);
  expect(response.headers.get("content-type")).toStartWith(type);
  expect(response.headers.get("cache-control")).toBe("no-cache");
  expect((await response.bytes()).length).toBeGreaterThan(100);
  const etag = response.headers.get("etag") ?? "";
  const again = await fetch(origin + path, { headers: { "If-None-Match": etag } });
  expect(again.status).toBe(304);
});

test.each(["GET", "POST", "DELETE"])("%s on an unknown API path returns a JSON 404", async (method) => {
  const response = await fetch(`${origin}/api/nope`, { method, headers });
  expect(response.status).toBe(404);
  expect(await response.json()).toEqual({ error: "Not found" });
});

test.each(["/", "/some-workspace"])("%s serves the web app", async (path) => {
  const response = await fetch(origin + path, { headers });
  expect(response.status).toBe(200);
  expect(await response.text()).toContain('<div id="root">');
});

test("any other path is a 404", async () => {
  const response = await fetch(`${origin}/some/deep/path`, { headers });
  expect(response.status).toBe(404);
});

test("no other page can have this one in a frame", async () => {
  const response = await fetch(origin, { headers });
  expect(response.headers.get("content-security-policy")).toBe("frame-ancestors 'none'");
});
