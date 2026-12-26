import { afterAll, beforeAll, expect, test } from "bun:test";
import { treaty } from "@elysiajs/eden";
import type { Api } from "./api.ts";
import { createApp } from "./app.ts";
import { openDatabase } from "./database.ts";

const app = createApp(openDatabase(":memory:"));

// Over real HTTP: Bun's native router picks the route here, which app.handle() would bypass.
let origin: string;

beforeAll(() => {
  app.listen(0);
  origin = `http://localhost:${app.server?.port}`;
});

afterAll(async () => {
  await app.stop(true);
});

test("health reports ok", async () => {
  const { data, status } = await treaty<Api>(origin).api.health.get();
  expect(status).toBe(200);
  expect(data).toEqual({ status: "ok" });
});

test("an icon is an image, and one that is not there a JSON 404", async () => {
  const response = await fetch(`${origin}/api/icons/default_file`);
  expect(response.headers.get("content-type")).toBe("image/svg+xml");
  expect(await response.text()).toStartWith("<svg");
  for (const name of ["nope", "constructor"]) {
    const missing = await fetch(`${origin}/api/icons/${name}`);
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
  const response = await fetch(`${origin}/api/nope`, { method });
  expect(response.status).toBe(404);
  expect(await response.json()).toEqual({ error: "Not found" });
});

test.each(["/", "/some-workspace"])("%s serves the web app", async (path) => {
  const response = await fetch(origin + path);
  expect(response.status).toBe(200);
  expect(await response.text()).toContain('<div id="root">');
});

test("any other path is a 404", async () => {
  const response = await fetch(`${origin}/some/deep/path`);
  expect(response.status).toBe(404);
});
