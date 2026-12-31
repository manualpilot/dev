import type { Database } from "bun:sqlite";
import { afterEach, beforeEach, expect, test } from "bun:test";
import { mkdirSync, rmSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import { isDeepStrictEqual } from "node:util";
import { treaty } from "@elysiajs/eden";
import { HocuspocusProvider } from "@hocuspocus/provider";
import type { Api } from "./api.ts";
import { openDatabase } from "./database.ts";
import type { SessionStatus } from "./documents.ts";
import { collectLanguageNames } from "./editor-files.ts";
import { createOpenApp } from "./test-app.ts";
import { createTemporaryDirectory } from "./test-repository.ts";

/** That of session 1. Session 2 is in the same workspace, and session 3 is in another. */
let worktree: string;
let db: Database;
let app: ReturnType<typeof createOpenApp>;
let api: ReturnType<typeof treaty<Api>>["api"];
let providers: HocuspocusProvider[];

function start() {
  app = createOpenApp(db);
  app.listen(0);
  api = treaty<Api>(`http://localhost:${app.server?.port}`).api;
  providers = [];
}

async function stop() {
  for (const provider of providers) provider.destroy();
  await app.stop(true);
}

beforeEach(() => {
  worktree = createTemporaryDirectory();
  mkdirSync(join(worktree, "src"));
  for (const file of ["src/a", "src/b.txt"]) writeFileSync(join(worktree, file), "");
  db = openDatabase(":memory:");
  for (const name of ["one", "two"])
    db.run("INSERT INTO workspaces (name, directory, last_opened_at, sandbox) VALUES (?, '/', 0, 0)", [name]);
  for (const [workspace, directory] of [
    [1, worktree],
    [1, "/"],
    [2, worktree],
  ] as const)
    db.run("INSERT INTO sessions (workspace_id, name, worktree) VALUES (?, 'main', ?)", [
      workspace,
      directory,
    ]);
  start();
});

afterEach(async () => {
  await stop();
  rmSync(worktree, { recursive: true });
});

function pick(name: string, language: string | null) {
  return api["file-languages"].put({ name, language });
}

function move(from: string, to: string) {
  return api.files.move.post({ name: `session-1/${from}`, to: `session-1/${to}` });
}

/** Opens a session as a browser would. Returns what waits until it has these languages, by the paths of the files. */
async function open(name: string) {
  let languages: SessionStatus["languages"] | undefined;
  const provider = new HocuspocusProvider({
    url: `ws://localhost:${app.server?.port}/api/documents`,
    name,
    onStateless: ({ payload }) => {
      const status: Partial<SessionStatus> = JSON.parse(payload);
      languages = status.languages ?? languages;
    },
  });
  providers.push(provider);
  return async (expected: Record<string, string>) => {
    const end = Date.now() + 3000;
    const current = () =>
      languages && Object.fromEntries(languages.map((file) => [file.path, file.language]));
    while (!isDeepStrictEqual(current(), expected) && Date.now() < end) await Bun.sleep(5);
    expect(current()).toEqual(expected);
  };
}

test("every session of a workspace has the languages that were picked, now and after a restart", async () => {
  const [one, two, other] = [await open("session-1"), await open("session-2"), await open("session-3")];
  await one({});
  await pick("session-1/src/a", "json");
  await pick("session-2/not/there", "yaml");
  await one({ "src/a": "json", "not/there": "yaml" });
  await two({ "src/a": "json", "not/there": "yaml" });
  await pick("session-2/src/a", "toml");
  await pick("session-1/not/there", null);
  await one({ "src/a": "toml" });
  await two({ "src/a": "toml" });
  await other({});

  await stop();
  start();
  await (await open("session-2"))({ "src/a": "toml" });
  await (await open("session-3"))({});
});

test("a language is only for a file in the worktree of a session that there is", async () => {
  for (const name of ["session-9/a", "session-1", "session-1/../a", "session-1/.git/config", "layout"]) {
    expect((await pick(name, "json")).status).toBe(404);
  }
  expect((await pick("session-1/a", "")).status).toBe(422);
  await (await open("session-1"))({});
});

test("a language goes along when its file moves, and stays for the other sessions", async () => {
  const languages = await open("session-1");
  await pick("session-1/src/a", "json");
  await pick("session-1/src/b.txt", "yaml");
  await move("src", "lib");
  const before = { "src/a": "json", "src/b.txt": "yaml", "lib/a": "json", "lib/b.txt": "yaml" };
  await languages(before);
  await move("lib/b.txt", "c.txt");
  await languages({ ...before, "c.txt": "yaml" });
  // Another extension says what it is now.
  expect((await move("c.txt", "c.ts")).status).toBe(200);
  await pick("session-1/last", "json");
  await languages({ ...before, "c.txt": "yaml", last: "json" });
});

test("the languages go with their workspace", async () => {
  await pick("session-1/src/a", "json");
  db.run("DELETE FROM workspaces WHERE id = 1");
  expect(db.query("SELECT * FROM file_languages").all()).toEqual([]);
});

test("the languages have the names that they are written with", () => {
  expect(collectLanguageNames()).toMatchObject({ cpp: "C++", typescript: "TypeScript", make: "Makefile" });
});
