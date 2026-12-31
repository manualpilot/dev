import type { Database } from "bun:sqlite";
import { afterEach, beforeEach, expect, test } from "bun:test";
import { mkdirSync, rmSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import { treaty } from "@elysiajs/eden";
import type { Api } from "../api.ts";
import { openDatabase } from "../database.ts";
import { createOpenApp } from "../test-app.ts";
import { createTemporaryDirectory } from "../test-repository.ts";
import type { Search } from "./types.ts";

/** This takes about a second for each of the lines in the files, which is when a regular expression gives up. */
const ENDLESS = { pattern: "^(a+)+$", isRegex: true };

let directory: string;
let db: Database;
let app: ReturnType<typeof createOpenApp>;
let api: ReturnType<typeof treaty<Api>>["api"];

beforeEach(() => {
  directory = createTemporaryDirectory();
  db = openDatabase(":memory:");
  db.run("INSERT INTO workspaces (name, directory, last_opened_at, sandbox) VALUES ('one', '/', 0, 0)");
  for (const name of ["one", "two"]) {
    const worktree = join(directory, name);
    mkdirSync(worktree);
    writeFileSync(join(worktree, "a.txt"), `${name}\n${`${"a".repeat(100)}b\n`.repeat(200)}`);
    db.run("INSERT INTO sessions (workspace_id, name, worktree) VALUES (1, ?, ?)", [name, worktree]);
  }
  app = createOpenApp(db);
  app.listen(0);
  api = treaty<Api>(`http://localhost:${app.server?.port}`).api;
});

afterEach(async () => {
  if (app.server) await app.stop(true);
  rmSync(directory, { recursive: true });
});

function search(options: Partial<Search> & { session?: string }, signal?: AbortSignal) {
  const defaults = {
    pattern: "o",
    isRegex: false,
    isCaseSensitive: false,
    excluded: [],
    includesIgnored: false,
  };
  return api.search.post({ session: "session-1", ...defaults, ...options }, { fetch: { signal } });
}

/** The searches that run in the directory of the test. */
function countProcesses() {
  const { stdout } = Bun.spawnSync(["sh", "-c", "ls -l /proc/[0-9]*/cwd 2>/dev/null"]);
  const lines = stdout.toString().split("\n");
  return lines.filter((line) => line.includes(` -> ${directory}/`)).length;
}

async function until(check: () => boolean) {
  const end = Date.now() + 3000;
  while (!check()) {
    if (Date.now() > end) throw new Error("it did not happen in time");
    await Bun.sleep(5);
  }
}

test("every session has the files in its own worktree", async () => {
  expect((await search({})).data?.files[0]?.lines[0]?.text).toBe("one");
  expect((await search({ session: "session-2" })).data?.files[0]?.lines[0]?.text).toBe("two");
  for (const session of ["session-3", "session-1/a.txt", "layout"])
    expect((await search({ session })).status).toBe(404);
});

test("a pattern has to be there, and be a regular expression if it is for one", async () => {
  expect((await search({ pattern: "" })).status).toBe(422);
  expect((await search({ pattern: "(" })).status).toBe(200);
  const { status, error } = await search({ pattern: "(", isRegex: true });
  expect(status).toBe(400);
  expect(error?.value).toEqual({ error: "Invalid regular expression" });
});

test("a search does not keep the server from others, and ends when nobody waits for it", async () => {
  const waiting = new AbortController();
  const endless = search(ENDLESS, waiting.signal);
  await until(() => countProcesses() === 1);
  expect((await search({})).status).toBe(200);
  expect(countProcesses()).toBe(1);
  waiting.abort();
  await Promise.allSettled([endless]);
  await until(() => countProcesses() === 0);
});

test("a search ends with the server", async () => {
  const endless = search(ENDLESS);
  await until(() => countProcesses() === 1);
  await app.stop(true);
  await Promise.allSettled([endless]);
  await until(() => countProcesses() === 0);
});
