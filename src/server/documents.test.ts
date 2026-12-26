import type { Database } from "bun:sqlite";
import { afterEach, beforeEach, expect, test } from "bun:test";
import { HocuspocusProvider } from "@hocuspocus/provider";
import { createApp } from "./app.ts";
import { openDatabase } from "./database.ts";
import { openDocuments } from "./documents.ts";
import { querySessions } from "./sessions.ts";

let db: Database;
let app: ReturnType<typeof createApp>;
let providers: HocuspocusProvider[];

beforeEach(() => {
  db = openDatabase(":memory:");
  app = createApp(db);
  app.listen(0);
  providers = [];
});

afterEach(async () => {
  for (const provider of providers) provider.destroy();
  await app.stop(true);
});

function url() {
  return `ws://localhost:${app.server?.port}/api/documents`;
}

function connect(name = "layout") {
  const provider = new HocuspocusProvider({ url: url(), name });
  providers.push(provider);
  return provider;
}

/** Opens the document as another browser would, and returns the part of it that the tests use. */
async function open(name?: string) {
  const provider = connect(name);
  await until(() => provider.isSynced);
  return { provider, map: provider.document.getMap("test") };
}

async function until(check: () => boolean) {
  const end = Date.now() + 3000;
  while (!check()) {
    if (Date.now() > end) throw new Error("it did not happen in time");
    await Bun.sleep(5);
  }
}

function savedCount() {
  return db.query("SELECT * FROM documents").all().length;
}

test("a change in one browser gets to the others", async () => {
  const [one, two] = [await open(), await open()];
  one.map.set("a", 1);
  await until(() => two.map.get("a") === 1);
  two.map.set("a", 2);
  await until(() => one.map.get("a") === 2);
});

test("changes that two browsers make at the same time are merged", async () => {
  const [one, two] = [await open(), await open()];
  one.map.set("a", 1);
  two.map.set("b", 2);
  one.map.set("both", "one");
  two.map.set("both", "two");
  await until(() => [one, two].every(({ map }) => map.has("a") && map.has("b")));
  await until(() => one.map.get("both") === two.map.get("both"));
});

test("a document is saved while it is open, and is still there after a restart", async () => {
  const { map } = await open();
  expect(savedCount()).toBe(0);
  map.set("a", 1);
  await until(() => savedCount() === 1);

  await app.stop(true);
  for (const provider of providers) provider.destroy();
  app = createApp(db);
  app.listen(0);
  expect((await open()).map.toJSON()).toEqual({ a: 1 });
});

test("a document is saved when the last browser leaves", async () => {
  const { map, provider } = await open();
  map.set("a", 1);
  await until(() => !provider.hasUnsyncedChanges);
  provider.destroy();
  await until(() => savedCount() === 1);
  expect((await open()).map.toJSON()).toEqual({ a: 1 });
});

/** Adds a workspace with this many sessions. */
function addSessions(count: number) {
  db.run("INSERT INTO workspaces (id, name, directory, last_opened_at) VALUES (1, 'one', '/', 0)");
  const { add } = querySessions(db, openDocuments(db));
  for (let i = 0; i < count; i++) add("one");
}

function savedSessions() {
  return db.query("SELECT id FROM sessions WHERE state IS NOT NULL").values();
}

test("every session has a document of its own, which is still there after a restart", async () => {
  addSessions(2);
  const [one, two] = [await open("session-1"), await open("session-2")];
  one.map.set("a", 1);
  await until(() => savedSessions().length === 1);
  expect(savedSessions()).toEqual([[1]]);
  expect(two.map.toJSON()).toEqual({});
  expect((await open()).map.toJSON()).toEqual({});

  await app.stop(true);
  for (const provider of providers) provider.destroy();
  app = createApp(db);
  app.listen(0);
  expect((await open("session-1")).map.toJSON()).toEqual({ a: 1 });
  expect((await open("session-2")).map.toJSON()).toEqual({});
});

test("the document of a session that is deleted while it is open does not come back", async () => {
  addSessions(1);
  const { map, provider } = await open("session-1");
  db.run("DELETE FROM workspaces");
  map.set("a", 1);
  await until(() => !provider.hasUnsyncedChanges);
  // Longer than it takes to save a change.
  await Bun.sleep(400);
  expect(db.query("SELECT * FROM sessions").all()).toEqual([]);
  expect(savedCount()).toBe(0);
});

test.each(["nope", "session-2", "session-01", "session-", "session-1x"])(
  "there is no document %j",
  async (name) => {
    addSessions(1);
    const provider = connect(name);
    let failed = false;
    provider.on("authenticationFailed", () => {
      failed = true;
    });
    await until(() => failed);
    expect(provider.isSynced).toBe(false);
    expect(savedCount()).toBe(0);
  },
);

test("only pages of the server itself can connect", async () => {
  const connects = (origin: string) =>
    new Promise<boolean>((resolve) => {
      // Only Bun has this option, so the type for browsers does not.
      const socket = new WebSocket(url(), { headers: { origin } } as never);
      socket.onopen = () => {
        socket.close();
        resolve(true);
      };
      socket.onerror = () => resolve(false);
    });
  expect(await connects(`http://localhost:${app.server?.port}`)).toBe(true);
  expect(await connects("http://example.com")).toBe(false);
  expect(await connects("null")).toBe(false);
});
